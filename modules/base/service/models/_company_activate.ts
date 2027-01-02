// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getActiveCompanyId } from '@/core/service/api/context';
import { condition } from '@/core/service/api/query';
import { createServiceByModel, getServiceFactory } from '@/core/service/rpc';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { raiseDomainError } from '@/core/service/error';
import { BaseErrCode } from '../error';
import { _t } from '../i18n';
import type Company from './company';

/** Company row loaded for Activate/Deactivate batching and tree order. */
export type CompanyActiveRow = {
  Id: string;
  Code: string;
  IsActive: boolean;
  ParentId: string | null;
};

async function companyModel() {
  const { default: Company } = await import('./company');
  return Company;
}

/** Trim, drop blanks, and keep the first occurrence of each company Id. */
export function normalizeCompanyIds(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const id = String(item || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Load Activate/Deactivate rows in request order; missing ids fail the batch. */
export async function loadCompanyActiveRows(ids: string[]): Promise<CompanyActiveRow[]> {
  const Company = await companyModel();
  const found = await Company.Search(['Id', 'in', ids] as any, {
    fields: ['Id', 'Code', 'IsActive', 'ParentId'],
    limit: ids.length,
  } as any);
  const byId = new Map<string, CompanyActiveRow>();
  for (const row of found || []) {
    const id = String((row as { Id?: unknown }).Id || '').trim();
    if (!id) continue;
    byId.set(id, {
      Id: id,
      Code: String((row as { Code?: unknown }).Code || ''),
      IsActive: (row as { IsActive?: unknown }).IsActive !== false,
      ParentId: normalizeRefId((row as { ParentId?: unknown }).ParentId) || null,
    });
  }
  const ordered: CompanyActiveRow[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) {
      raiseDomainError('base', BaseErrCode.NOT_FOUND, _t('Company not found', { scope: 'service/models/company' }));
    }
    ordered.push(row!);
  }
  return ordered;
}

async function parentIdOf(id: string, parentById: Map<string, string | null>): Promise<string | null> {
  if (parentById.has(id)) return parentById.get(id) || null;
  const Company = await companyModel();
  const rows = await Company.Search(['Id', '=', id] as any, { fields: ['ParentId'], limit: 1 } as any);
  const parentId = normalizeRefId((rows?.[0] as { ParentId?: unknown } | undefined)?.ParentId) || null;
  parentById.set(id, parentId);
  return parentId;
}

async function companyTreeDepth(id: string, parentById: Map<string, string | null>): Promise<number> {
  let depth = 0;
  let current = id;
  const seen = new Set<string>();
  while (current) {
    if (seen.has(current)) break;
    seen.add(current);
    const parentId = await parentIdOf(current, parentById);
    if (!parentId) break;
    depth += 1;
    current = parentId;
  }
  return depth;
}

/** Order ids so Activate walks parents first and Deactivate walks branches first. */
export async function sortCompanyIdsByTreeDepth(
  rows: CompanyActiveRow[],
  direction: 'asc' | 'desc',
): Promise<string[]> {
  const parentById = new Map(rows.map(row => [row.Id, row.ParentId]));
  const ranked: Array<{ id: string; depth: number }> = [];
  for (const row of rows) {
    ranked.push({ id: row.Id, depth: await companyTreeDepth(row.Id, parentById) });
  }
  ranked.sort((a, b) => (direction === 'asc' ? a.depth - b.depth : b.depth - a.depth));
  return ranked.map(item => item.id);
}

/**
 * Refuse activating a branch unless every inactive ancestor is already active
 * or included in the same Activate batch.
 */
export async function assertCompaniesCanActivate(rows: CompanyActiveRow[]): Promise<void> {
  const idSet = new Set(rows.map(row => row.Id));
  const parentById = new Map(rows.map(row => [row.Id, row.ParentId]));
  for (const row of rows) {
    let parentId = row.ParentId;
    const seen = new Set<string>();
    while (parentId) {
      if (seen.has(parentId)) break;
      seen.add(parentId);
      if (idSet.has(parentId)) {
        parentId = await parentIdOf(parentId, parentById);
        continue;
      }
      await assertCompanyParentActiveOnActivate(parentId);
      break;
    }
  }
}

/**
 * Per-row refcounted gate for Activate/Deactivate → UpdateById.
 * Keyed by Company Id so a concurrent Activate on A cannot authorize UpdateById(IsActive) on B.
 */
const companyIsActiveInternalIds = new Map<string, number>();

/** True when Activate/Deactivate currently authorize an IsActive write on this company. */
export function isCompanyIsActiveInternalWrite(id: string | null | undefined): boolean {
  const key = String(id || '').trim();
  return !!key && (companyIsActiveInternalIds.get(key) || 0) > 0;
}

/** Run `fn` while IsActive writes on `id` are allowed. */
export async function withCompanyIsActiveInternalWrite<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const key = String(id || '').trim();
  if (!key) return await fn();
  companyIsActiveInternalIds.set(key, (companyIsActiveInternalIds.get(key) || 0) + 1);
  try {
    return await fn();
  } finally {
    const next = (companyIsActiveInternalIds.get(key) || 1) - 1;
    if (next > 0) companyIsActiveInternalIds.set(key, next);
    else companyIsActiveInternalIds.delete(key);
  }
}

/** Refuse activating a branch whose parent company is inactive. */
export async function assertCompanyParentActiveOnActivate(parentIdRaw: unknown): Promise<void> {
  const parentId = normalizeRefId(parentIdRaw);
  if (!parentId) return;
  const Company = await companyModel();
  const parent = await Company.Browse(parentId, ['Id', 'IsActive'] as any);
  if (parent && (parent as { IsActive?: boolean }).IsActive === false) {
    raiseDomainError(
      'base',
      BaseErrCode.INVALID_ARGUMENT,
      _t('Cannot activate a company whose parent is inactive', { scope: 'service/models/company' }),
    );
  }
}

/**
 * Refuse deactivating the last active company, the session working company,
 * a parent that still has active branches, or a company still used as a user's
 * home or active company. Cross-app user checks skip when auth is not loaded.
 */
export async function assertCompanyCanDeactivate(companyId: string): Promise<void> {
  const id = String(companyId || '').trim();
  if (!id) return;

  const Company = await companyModel();
  const others = await Company.Search(
    condition<Company>({
      And: [
        ['IsActive', '=', true],
        ['Id', '!=', id],
      ],
    }),
    { fields: ['Id'], limit: 1 },
  );
  if (!others?.length) {
    raiseDomainError(
      'base',
      BaseErrCode.INVALID_ARGUMENT,
      _t('At least one company must stay active', { scope: 'service/models/company' }),
    );
  }

  const sessionCompanyId = String(getActiveCompanyId() || '').trim();
  if (sessionCompanyId && sessionCompanyId === id) {
    raiseDomainError(
      'base',
      BaseErrCode.INVALID_ARGUMENT,
      _t('Cannot deactivate the current working company', { scope: 'service/models/company' }),
    );
  }

  const activeChildren = await Company.Search(
    condition<Company>({
      And: [
        ['ParentId', '=', id],
        ['IsActive', '=', true],
      ],
    }),
    { fields: ['Id'], limit: 1 },
  );
  if (activeChildren?.length) {
    raiseDomainError(
      'base',
      BaseErrCode.INVALID_ARGUMENT,
      _t('Deactivate active branches before deactivating this company', { scope: 'service/models/company' }),
    );
  }

  if (!getServiceFactory('auth.User')) return;

  const User = createServiceByModel<any>('auth.User');
  const homeUsers = await User.Count(
    condition({
      And: [
        ['CompanyId', '=', id],
        ['IsActive', '=', true],
      ],
    }) as any,
  );
  if (homeUsers > 0) {
    raiseDomainError(
      'base',
      BaseErrCode.INVALID_ARGUMENT,
      _t('Cannot deactivate a company that is the home company of a user', { scope: 'service/models/company' }),
    );
  }

  const activeUsers = await User.Count(
    condition({
      And: [
        ['ActiveCompanyId', '=', id],
        ['IsActive', '=', true],
      ],
    }) as any,
  );
  if (activeUsers > 0) {
    raiseDomainError(
      'base',
      BaseErrCode.INVALID_ARGUMENT,
      _t('Cannot deactivate a company that is the active company of a user', { scope: 'service/models/company' }),
    );
  }
}

/**
 * Pre-check a Deactivate batch: at least one company stays active after the
 * whole set, the working company is not in the set, and active branches are
 * either already inactive or included in the same batch.
 */
export async function assertCompaniesCanDeactivate(ids: string[]): Promise<void> {
  const idSet = new Set(ids);
  if (!idSet.size) return;

  const Company = await companyModel();
  const activeRows = await Company.Search(['IsActive', '=', true] as any, {
    fields: ['Id'],
    limit: 10000,
  } as any);
  const remaining = (activeRows || []).filter(row => !idSet.has(String((row as { Id?: unknown }).Id || '').trim()));
  if (!remaining.length) {
    raiseDomainError(
      'base',
      BaseErrCode.INVALID_ARGUMENT,
      _t('At least one company must stay active', { scope: 'service/models/company' }),
    );
  }

  const sessionCompanyId = String(getActiveCompanyId() || '').trim();
  if (sessionCompanyId && idSet.has(sessionCompanyId)) {
    raiseDomainError(
      'base',
      BaseErrCode.INVALID_ARGUMENT,
      _t('Cannot deactivate the current working company', { scope: 'service/models/company' }),
    );
  }

  const activeChildren = await Company.Search(
    condition<Company>({
      And: [
        ['ParentId', 'in', ids],
        ['IsActive', '=', true],
      ],
    }),
    { fields: ['Id', 'ParentId'], limit: 10000 },
  );
  for (const child of activeChildren || []) {
    const childId = String((child as { Id?: unknown }).Id || '').trim();
    if (childId && !idSet.has(childId)) {
      raiseDomainError(
        'base',
        BaseErrCode.INVALID_ARGUMENT,
        _t('Deactivate active branches before deactivating this company', { scope: 'service/models/company' }),
      );
    }
  }

  if (!getServiceFactory('auth.User')) return;

  const User = createServiceByModel<any>('auth.User');
  const homeUsers = await User.Count(
    condition({
      And: [
        ['CompanyId', 'in', ids],
        ['IsActive', '=', true],
      ],
    }) as any,
  );
  if (homeUsers > 0) {
    raiseDomainError(
      'base',
      BaseErrCode.INVALID_ARGUMENT,
      _t('Cannot deactivate a company that is the home company of a user', { scope: 'service/models/company' }),
    );
  }

  const activeUsers = await User.Count(
    condition({
      And: [
        ['ActiveCompanyId', 'in', ids],
        ['IsActive', '=', true],
      ],
    }) as any,
  );
  if (activeUsers > 0) {
    raiseDomainError(
      'base',
      BaseErrCode.INVALID_ARGUMENT,
      _t('Cannot deactivate a company that is the active company of a user', { scope: 'service/models/company' }),
    );
  }
}
