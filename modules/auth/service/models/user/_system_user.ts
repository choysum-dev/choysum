// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { isInstallModeContext } from '@/core/service/api/authz';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { getCurrentReq, getOrInitReqServiceState, memoizeInReqState } from '@/core/service/api/context';
import { createServiceByModel } from '@/core/service/rpc';
import type MetaModelDataModel from '@/meta/service/models/model_data';
import { newAuthError, GrpcCode, AuthErrCode } from '../../error';
import { _t } from '../../i18n';
import type User from './user';

const MetaModelData = createServiceByModel<typeof MetaModelDataModel>('meta.MetaModelData');

/** xml_id of the seeded technical principal. */
export const SYSTEM_USER_XML_ID = 'auth.user_choybot';

/** Reserved username for the seeded technical principal. */
export const SYSTEM_USER_USERNAME = 'choybot';

const TECHNICAL_USER_CACHE_KEY = 'auth.technicalUserId';

type UserSearchOptions = {
  includeSystemUsers?: boolean;
  [key: string]: unknown;
};

type TechnicalUserLookup = {
  id: string;
  resolved: boolean;
};

function reqState(): Record<string, unknown> | undefined {
  const req = getCurrentReq();
  return req ? (getOrInitReqServiceState(req) as Record<string, unknown>) : undefined;
}

/**
 * Resolve auth.user_choybot. `resolved=false` means the xml_id lookup failed.
 */
export async function lookupTechnicalUser(): Promise<TechnicalUserLookup> {
  return await memoizeInReqState(reqState(), TECHNICAL_USER_CACHE_KEY, async () => {
    try {
      // xml_id lookup is identity infrastructure; Login allowlist and deny-default ACL must not hide it.
      const id = String((await withPermissionGraphBypass(async () => MetaModelData.Ref(SYSTEM_USER_XML_ID))) || '').trim();
      if (!id) return { id: '', resolved: false };
      return { id, resolved: true };
    } catch {
      return { id: '', resolved: false };
    }
  });
}

/** Cached choybot Id, or empty when unresolved. */
export async function resolveTechnicalUserId(): Promise<string> {
  const lookup = await lookupTechnicalUser();
  return lookup.resolved ? lookup.id : '';
}

export async function isTechnicalUserId(userId: string | null | undefined): Promise<boolean> {
  const id = String(userId || '').trim();
  if (!id) return false;
  const lookup = await lookupTechnicalUser();
  if (lookup.resolved) return lookup.id === id;
  return false;
}

/**
 * Whether interactive Search/Count/NameSearch should hide system users.
 * Identity uniqueness and Login pass includeSystemUsers so collisions and
 * ACCOUNT_DISABLED still see the row.
 */
export function shouldHideSystemUsers(options?: UserSearchOptions | null): boolean {
  if (isInstallModeContext()) return false;
  if (options?.includeSystemUsers === true) return false;
  return true;
}

/** Drop the includeSystemUsers flag before forwarding options to the ORM. */
export function searchOptionsWithoutSystemFlag<T>(options?: T): T {
  if (!options || typeof options !== 'object') return options as T;
  const next = { ...(options as Record<string, unknown>) };
  delete next.includeSystemUsers;
  return next as T;
}

/** Interactive Search/Count/NameSearch hide the technical principal. */
export async function excludeSystemUserCondition(condition: unknown): Promise<unknown> {
  const lookup = await lookupTechnicalUser();
  const hide = lookup.resolved
    ? ['Id', '!=', lookup.id]
    : ['Username', '!=', SYSTEM_USER_USERNAME];
  if (condition == null || condition === false) {
    return hide;
  }
  if (Array.isArray(condition) && condition.length === 0) {
    return hide;
  }
  return { And: [condition, hide] };
}

export function systemUserMutationError(): never {
  throw newAuthError({
    code: AuthErrCode.VALIDATION_FAILED,
    message: _t('System user cannot be modified', { scope: 'service/models/user/_system_user' }),
  }).withGrpcCode(GrpcCode.PermissionDenied);
}

export function systemUserWriteAllowed(): boolean {
  return isInstallModeContext();
}

async function rowIsTechnicalPrincipal(row: { Id?: string; Username?: string } | null | undefined): Promise<boolean> {
  if (!row) return false;
  const lookup = await lookupTechnicalUser();
  const id = String(row.Id || '').trim();
  if (lookup.resolved) return !!id && lookup.id === id;
  // Fail closed: unresolved xml_id still protects the reserved technical username.
  return String(row.Username || '').trim() === SYSTEM_USER_USERNAME;
}

export async function assertUsersNotSystem(UserModel: typeof User, ids: string[]): Promise<void> {
  if (systemUserWriteAllowed()) return;
  const normalized = ids.map(id => String(id || '').trim()).filter(Boolean);
  if (!normalized.length) return;
  const lookup = await lookupTechnicalUser();
  if (!lookup.resolved) {
    const rows = await UserModel.BrowseMany(normalized, ['Id', 'Username'] as any);
    for (const row of rows || []) {
      if (await rowIsTechnicalPrincipal(row as { Id?: string; Username?: string })) {
        systemUserMutationError();
      }
    }
    return;
  }
  if (normalized.includes(lookup.id)) {
    systemUserMutationError();
  }
}

export async function assertNotSystemUserRow(
  user: { Id?: string; Username?: string } | null | undefined
): Promise<void> {
  if (systemUserWriteAllowed()) return;
  if (await rowIsTechnicalPrincipal(user)) {
    systemUserMutationError();
  }
}

export function assertCreateNotSystemUser(values: Record<string, unknown>): void {
  if (systemUserWriteAllowed()) return;
  const username = typeof values.Username === 'string' ? values.Username.trim() : '';
  if (username === SYSTEM_USER_USERNAME) {
    systemUserMutationError();
  }
}

/** True when this row may omit a primary company (technical principal or unresolved reserved name). */
export async function userMayOmitCompany(row: {
  Id?: unknown;
  Username?: unknown;
}): Promise<boolean> {
  const lookup = await lookupTechnicalUser();
  const id = String(row.Id || '').trim();
  if (lookup.resolved && id && lookup.id === id) return true;
  return String(row.Username || '').trim() === SYSTEM_USER_USERNAME;
}
