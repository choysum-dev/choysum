// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getCurrentReq, getIdentity, getOrInitReqServiceState } from '@/core/service/api/context';
import { isInstallModeContext } from '@/core/service/api/authz';
import { newAuthError, AuthErrCode, GrpcCode } from '../../error';
import { _t } from '../../i18n';
import { maybeId, withPermissionGraphBypass, getCompanyScopeFromRequestContext } from './_authz_shared';
import Role from '../role';
import UserRole from '../user_role';
import type User from './user';

function reqRecord(): Record<string, unknown> | undefined {
  const req = getCurrentReq() as Record<string, unknown> | undefined;
  return req && typeof req === 'object' ? req : undefined;
}

const DEFER_HOME_GRANT_CHECK = 'auth.deferHomeCompanyGrantCheck';

function deferState(): Record<string, unknown> | undefined {
  const req = getCurrentReq();
  return req ? (getOrInitReqServiceState(req) as Record<string, unknown>) : undefined;
}

/** True while a parent User/Role write is applying grant rows. */
export function isHomeCompanyGrantCheckDeferred(): boolean {
  const state = deferState();
  return Number(state?.[DEFER_HOME_GRANT_CHECK] || 0) > 0;
}

/**
 * Skip per-row home-company checks while a parent write applies the grant collection.
 */
export async function withDeferredHomeCompanyGrantCheck<T>(fn: () => Promise<T>): Promise<T> {
  const state = deferState();
  const prev = Number(state?.[DEFER_HOME_GRANT_CHECK] || 0);
  if (state) state[DEFER_HOME_GRANT_CHECK] = prev + 1;
  try {
    return await fn();
  } finally {
    if (state) {
      if (prev > 0) state[DEFER_HOME_GRANT_CHECK] = prev;
      else delete state[DEFER_HOME_GRANT_CHECK];
    }
  }
}

/** Validate the final grant set for each affected user. */
export async function assertHomeCompanyStillGrantedForUsers(userIds: string[]): Promise<void> {
  const ids = Array.from(new Set((userIds || []).map(id => String(id || '').trim()).filter(Boolean)));
  for (const id of ids) {
    await assertHomeCompanyStillGranted(id);
  }
}

/**
 * Fixture / install / permission-graph writes skip interactive grant ACL.
 */
export function isTrustedGrantMutation(): boolean {
  if (isInstallModeContext()) return true;
  const req = reqRecord();
  const companyMode = String(req?.companyMode || '').trim();
  if (companyMode === 'skip') return true;
  const recordRuleMode = String(req?.recordRuleMode || '').trim();
  if (recordRuleMode === 'allowlist' || recordRuleMode === 'skip') return true;
  const userId = String((getIdentity() as { userId?: string } | undefined)?.userId || '').trim();
  return !userId;
}

function grantWriteDenied(message: string): never {
  throw newAuthError({
    code: AuthErrCode.VALIDATION_FAILED,
    message,
  }).withGrpcCode(GrpcCode.PermissionDenied);
}

/**
 * True when the operator holds a live global grant of auth.admin.
 */
export async function operatorIsPlatformAdmin(operatorId?: string): Promise<boolean> {
  const uid = String(operatorId || (getIdentity() as { userId?: string } | undefined)?.userId || '').trim();
  if (!uid) return false;
  return await withPermissionGraphBypass(async () => {
    const roles = await Role.Search(['Code', '=', 'auth.admin'], { fields: ['Id'], limit: 1 });
    const roleId = String(roles?.[0]?.Id || '').trim();
    if (!roleId) return false;
    const rows = await UserRole.Search(
      {
        And: [
          ['UserId', '=', uid],
          ['RoleId', '=', roleId],
          ['GrantAllCompanies', '=', true],
        ],
      },
      { fields: ['Id'], limit: 1 }
    );
    return Array.isArray(rows) && rows.length > 0;
  });
}

/**
 * Company grant writes require the current company; global grants require platform admin.
 */
export async function assertCanMutateGrant(input: {
  grantAllCompanies: boolean;
  grantCompanyId: string;
}): Promise<void> {
  if (isTrustedGrantMutation()) return;
  const grantAll = !!input.grantAllCompanies;
  const companyId = String(input.grantCompanyId || '').trim();
  if (grantAll) {
    if (!(await operatorIsPlatformAdmin())) {
      grantWriteDenied(_t('Only a platform administrator can change global role grants', { scope: 'service/models/user/_grant_acl' }));
    }
    return;
  }
  if (await operatorIsPlatformAdmin()) return;
  const { activeCompanyId } = getCompanyScopeFromRequestContext();
  if (!companyId || !activeCompanyId || companyId !== activeCompanyId) {
    grantWriteDenied(_t('Company administrators can only change grants for the current company', { scope: 'service/models/user/_grant_acl' }));
  }
}

/**
 * Company administrators may edit a user profile only when the target home company is current.
 * The signed-in user can always write their own profile.
 */
export async function assertCanWriteUsers(userIds: string[]): Promise<void> {
  if (isTrustedGrantMutation()) return;
  const operatorId = String((getIdentity() as { userId?: string } | undefined)?.userId || '').trim();
  if (!operatorId) return;
  if (await operatorIsPlatformAdmin(operatorId)) return;
  const { activeCompanyId } = getCompanyScopeFromRequestContext();
  const ids = Array.from(new Set((userIds || []).map(id => String(id || '').trim()).filter(Boolean)));
  if (ids.length === 0) return;
  await withPermissionGraphBypass(async () => {
    const UserModel = (await import('./user')).default as typeof User;
    for (const id of ids) {
      if (id === operatorId) continue;
      const row = await UserModel.Browse(id, ['Id', 'CompanyId'] as any);
      const home = maybeId((row as { CompanyId?: unknown } | null)?.CompanyId);
      if (!activeCompanyId || home !== activeCompanyId) {
        grantWriteDenied(
          _t('Company administrators can only edit users whose primary company is the current company', {
            scope: 'service/models/user/_grant_acl',
          })
        );
      }
    }
  });
}

/**
 * Interactive users must keep a company grant for their primary company.
 * Trusted fixture writes may still drop every grant.
 */
export async function assertHomeCompanyStillGranted(userId: string): Promise<void> {
  const uid = String(userId || '').trim();
  if (!uid) return;
  // Capture trust before the permission-graph bypass, which sets companyMode=skip.
  const trusted = isTrustedGrantMutation();
  await withPermissionGraphBypass(async () => {
    const UserModel = (await import('./user')).default as typeof User;
    const user = await UserModel.Browse(uid, ['Id', 'Username', 'CompanyId', 'CompanyIds'] as any);
    if (!user) return;
    const { userMayOmitCompany } = await import('./_system_user');
    if (await userMayOmitCompany(user as { Id?: string; Username?: string })) return;
    const home = maybeId((user as any).CompanyId);
    if (!home) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Interactive users must have a primary company', { scope: 'service/models/user/_grant_acl' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    const companyIds = Array.isArray((user as any).CompanyIds) ? ((user as any).CompanyIds as unknown[]).map(maybeId).filter(Boolean) : [];
    if (companyIds.length === 0) {
      if (trusted) return;
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Interactive users must keep a company grant for the primary company', {
          scope: 'service/models/user/_grant_acl',
        }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    if (!companyIds.includes(home)) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Primary company must be included in the user company grants', { scope: 'service/models/user/_grant_acl' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
  });
}

/**
 * Visibility condition for interactive User reads.
 */
export async function userVisibilityCondition(): Promise<unknown[] | null> {
  if (isTrustedGrantMutation()) return null;
  const uid = String((getIdentity() as { userId?: string } | undefined)?.userId || '').trim();
  if (!uid) return null;
  if (await operatorIsPlatformAdmin(uid)) return null;
  const { activeCompanyId } = getCompanyScopeFromRequestContext();
  if (!activeCompanyId) {
    return ['Id', '=', uid];
  }
  const memberIds = await withPermissionGraphBypass(async () => {
    const rows = await UserRole.Search(
      {
        And: [
          ['GrantAllCompanies', '=', false],
          ['GrantCompanyId', '=', activeCompanyId],
        ],
      },
      { fields: ['UserId'], limit: 5000 }
    );
    return Array.from(
      new Set((rows || []).map((row: { UserId?: unknown }) => maybeId(row?.UserId) || '').filter(Boolean))
    );
  });
  return {
    Or: [
      ['Id', '=', uid],
      ...(memberIds.length ? [['Id', 'in', memberIds]] : []),
    ],
  } as any;
}

export function andCondition(base: unknown, extra: unknown): unknown {
  if (extra == null) return base;
  if (base == null || (Array.isArray(base) && base.length === 0)) return extra;
  return { And: [base, extra] };
}
