// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { isInstallModeContext } from '@/core/service/api/authz';
import { newAuthError, GrpcCode, AuthErrCode } from '../../error';
import { _t } from '../../i18n';
import type User from './user';

/** Reserved username for the seeded technical principal. */
export const SYSTEM_USER_USERNAME = 'choybot';

type UserSearchOptions = {
  includeSystemUsers?: boolean;
  [key: string]: unknown;
};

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

/** Interactive Search/Count/NameSearch hide technical system users. */
export function excludeSystemUserCondition(condition: unknown): unknown {
  const hide = ['IsSystem', '!=', true];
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

export async function assertUsersNotSystem(UserModel: typeof User, ids: string[]): Promise<void> {
  if (systemUserWriteAllowed()) return;
  const normalized = ids.map(id => String(id || '').trim()).filter(Boolean);
  if (!normalized.length) return;
  const rows = await UserModel.BrowseMany(normalized, ['Id', 'IsSystem'] as any);
  for (const row of rows || []) {
    if (row && (row as { IsSystem?: boolean }).IsSystem === true) {
      systemUserMutationError();
    }
  }
}

export function assertNotSystemUserRow(user: { IsSystem?: boolean } | null | undefined): void {
  if (systemUserWriteAllowed()) return;
  if (user && user.IsSystem === true) {
    systemUserMutationError();
  }
}

export function assertCreateNotSystemUser(values: Record<string, unknown>): void {
  if (systemUserWriteAllowed()) return;
  if (values.IsSystem === true) {
    systemUserMutationError();
  }
  const username = typeof values.Username === 'string' ? values.Username.trim() : '';
  if (username === SYSTEM_USER_USERNAME) {
    systemUserMutationError();
  }
}
