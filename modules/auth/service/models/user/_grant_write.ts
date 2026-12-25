// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Apply User.Grants / Role.UserGrants collection writes through UserRole
 * so grant ACL, uniqueness, and cache invalidation stay on the association model.
 */

import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { maybeId } from './_authz_shared';
import UserRole from '../user_role';
import { newAuthError, AuthErrCode, GrpcCode } from '../../error';
import { _t } from '../../i18n';

type GrantRow = Record<string, unknown>;

export type GrantWrite = {
  present: boolean;
  operations: unknown;
};

const GRANT_FIELDS = ['Id', 'UserId', 'RoleId', 'GrantCompanyId', 'GrantAllCompanies'] as const;

function asRow(value: unknown): GrantRow | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as GrantRow;
}

function rowId(row: GrantRow | null | undefined): string {
  return maybeId(row?.Id) || '';
}

function isGrantAll(value: unknown): boolean {
  return value === true;
}

/** Pull a grant collection off a parent write payload. */
export function takeGrantWrite(values: Record<string, unknown> | null | undefined, key: string): GrantWrite {
  if (!values || !Object.prototype.hasOwnProperty.call(values, key)) {
    return { present: false, operations: undefined };
  }
  const operations = values[key];
  delete values[key];
  return { present: true, operations };
}

/** True when Browse/return fields request the grant collection. */
export function wantsGrantField(fields: unknown, key: string): boolean {
  if (fields == null) return true;
  if (typeof fields === 'string') return fields === key;
  if (Array.isArray(fields)) {
    return fields.some(item => item === key || (item && typeof item === 'object' && Object.prototype.hasOwnProperty.call(item, key)));
  }
  if (typeof fields === 'object') return Object.prototype.hasOwnProperty.call(fields, key);
  return false;
}

function grantPayload(row: GrantRow, force: { UserId?: string; RoleId?: string }): Record<string, unknown> {
  const grantAll = isGrantAll(row.GrantAllCompanies);
  const userId = force.UserId || maybeId(row.UserId) || '';
  const roleId = force.RoleId || maybeId(row.RoleId) || '';
  const companyId = maybeId(row.GrantCompanyId) || '';
  return {
    UserId: userId,
    RoleId: roleId,
    GrantAllCompanies: grantAll,
    GrantCompanyId: grantAll ? null : companyId,
  };
}

function grantChanged(existing: GrantRow, next: Record<string, unknown>): boolean {
  return (
    maybeId(existing.UserId) !== maybeId(next.UserId) ||
    maybeId(existing.RoleId) !== maybeId(next.RoleId) ||
    isGrantAll(existing.GrantAllCompanies) !== isGrantAll(next.GrantAllCompanies) ||
    (maybeId(existing.GrantCompanyId) || '') !== (maybeId(next.GrantCompanyId) || '')
  );
}

async function loadGrants(condition: unknown): Promise<GrantRow[]> {
  return await withPermissionGraphBypass(async () => {
    const rows = await UserRole.Search(condition as any, { fields: [...GRANT_FIELDS], limit: 5000 } as any);
    return (rows || []) as GrantRow[];
  });
}

async function deleteGrant(id: string): Promise<void> {
  const deleted = await UserRole.Delete(['Id', '=', id] as any);
  if (!deleted) {
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('Role grant could not be removed', { scope: 'service/models/user/_grant_write' }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }
}

async function createGrant(row: GrantRow, force: { UserId?: string; RoleId?: string }): Promise<string> {
  const created = await UserRole.Create(grantPayload(row, force) as any, ['Id', 'UserId'] as any);
  return maybeId((created as { UserId?: unknown } | null)?.UserId) || force.UserId || maybeId(row.UserId) || '';
}

async function updateGrant(id: string, row: GrantRow, force: { UserId?: string; RoleId?: string }): Promise<void> {
  const payload = grantPayload(row, force);
  await UserRole.UpdateById(id, payload as any, ['Id'] as any);
}

function asReplaceRows(operations: unknown): GrantRow[] | null {
  if (Array.isArray(operations)) return operations.map(asRow).filter((row): row is GrantRow => !!row);
  const patch = asRow(operations);
  if (patch && Array.isArray(patch.replace)) {
    return patch.replace.map(asRow).filter((row): row is GrantRow => !!row);
  }
  return null;
}

async function applyReplace(
  existing: GrantRow[],
  incoming: GrantRow[],
  force: { UserId?: string; RoleId?: string },
): Promise<string[]> {
  const existingById = new Map(existing.map(row => [rowId(row), row]).filter(([id]) => !!id) as Array<[string, GrantRow]>);
  const keep = new Set<string>();
  const affected = new Set<string>();
  for (const row of existing) {
    const userId = maybeId(row.UserId);
    if (userId) affected.add(userId);
  }

  for (const row of incoming) {
    const id = rowId(row);
    if (id && existingById.has(id)) {
      keep.add(id);
      const next = grantPayload(row, force);
      if (grantChanged(existingById.get(id)!, next)) {
        await updateGrant(id, row, force);
      }
      const userId = maybeId(next.UserId);
      if (userId) affected.add(userId);
      continue;
    }
    const userId = await createGrant(row, force);
    if (userId) affected.add(userId);
  }

  for (const [id, row] of existingById) {
    if (keep.has(id)) continue;
    await deleteGrant(id);
    const userId = maybeId(row.UserId);
    if (userId) affected.add(userId);
  }
  return [...affected];
}

async function applyPatch(
  existing: GrantRow[],
  operations: GrantRow,
  force: { UserId?: string; RoleId?: string },
): Promise<string[]> {
  const existingById = new Map(existing.map(row => [rowId(row), row]).filter(([id]) => !!id) as Array<[string, GrantRow]>);
  const affected = new Set<string>();
  for (const row of existing) {
    const userId = maybeId(row.UserId);
    if (userId) affected.add(userId);
  }

  const deletes = Array.isArray(operations.delete) ? operations.delete : [];
  for (const item of deletes) {
    const id = typeof item === 'string' ? item.trim() : rowId(asRow(item));
    if (!id) continue;
    const current = existingById.get(id);
    await deleteGrant(id);
    const userId = maybeId(current?.UserId);
    if (userId) affected.add(userId);
  }

  const updates = Array.isArray(operations.update) ? operations.update : [];
  for (const item of updates) {
    const row = asRow(item);
    const id = rowId(row);
    if (!row || !id) continue;
    await updateGrant(id, row, force);
    const userId = force.UserId || maybeId(row.UserId) || maybeId(existingById.get(id)?.UserId);
    if (userId) affected.add(userId);
  }

  const creates = Array.isArray(operations.create) ? operations.create : [];
  for (const item of creates) {
    const row = asRow(item);
    if (!row) continue;
    const userId = await createGrant(row, force);
    if (userId) affected.add(userId);
  }
  return [...affected];
}

async function applyGrantWrite(
  existing: GrantRow[],
  operations: unknown,
  force: { UserId?: string; RoleId?: string },
): Promise<string[]> {
  if (operations == null) {
    return await applyReplace(existing, [], force);
  }
  const replaceRows = asReplaceRows(operations);
  if (replaceRows) return await applyReplace(existing, replaceRows, force);
  const patch = asRow(operations);
  if (!patch) {
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('Role grants must be a list or a create/update/delete patch', {
        scope: 'service/models/user/_grant_write',
      }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }
  return await applyPatch(existing, patch, force);
}

/** Re-throw the grant/validation error hidden by a savepoint wrapper. */
export function rethrowGrantWriteError(err: unknown): never {
  const wrapped = err as { cause?: unknown; message?: string } | undefined;
  if (wrapped?.cause) throw wrapped.cause;
  throw err;
}

/** Apply a User.Grants write for one user. Returns affected user ids. */
export async function applyUserGrants(userId: string, operations: unknown): Promise<string[]> {
  const uid = String(userId || '').trim();
  if (!uid) return [];
  const existing = await loadGrants(['UserId', '=', uid]);
  const affected = await applyGrantWrite(existing, operations, { UserId: uid });
  return Array.from(new Set([uid, ...affected].filter(Boolean)));
}

/** Apply a Role.UserGrants write for one role. Returns affected user ids. */
export async function applyRoleGrants(roleId: string, operations: unknown): Promise<string[]> {
  const rid = String(roleId || '').trim();
  if (!rid) return [];
  const existing = await loadGrants(['RoleId', '=', rid]);
  return await applyGrantWrite(existing, operations, { RoleId: rid });
}
