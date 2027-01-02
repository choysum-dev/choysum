// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getUserId } from '@/core/service/api/context';
import { newAuthError, GrpcCode, AuthErrCode } from '../../error';
import { _t } from '../../i18n';
import { assertUsersNotSystem } from './_system_user';
import type User from './user';

/** User row loaded for Activate/Deactivate. */
export type UserActiveRow = {
  Id: string;
  Username: string;
  IsActive: boolean;
};

async function userModel() {
  const { default: User } = await import('./user');
  return User;
}

/** Load Activate/Deactivate rows in request order; missing ids fail the batch. */
export async function loadUserActiveRows(ids: string[]): Promise<UserActiveRow[]> {
  const User = await userModel();
  const found = await User.Search(['Id', 'in', ids] as any, {
    fields: ['Id', 'Username', 'IsActive'],
    includeSystemUsers: true,
    limit: ids.length,
  } as any);
  const byId = new Map<string, UserActiveRow>();
  for (const row of found || []) {
    const id = String((row as { Id?: unknown }).Id || '').trim();
    if (!id) continue;
    byId.set(id, {
      Id: id,
      Username: String((row as { Username?: unknown }).Username || ''),
      IsActive: (row as { IsActive?: unknown }).IsActive !== false,
    });
  }
  const ordered: UserActiveRow[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) {
      throw newAuthError({
        code: AuthErrCode.USER_NOT_FOUND,
        message: _t('User not found', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.NotFound);
    }
    ordered.push(row!);
  }
  return ordered;
}

/** System users cannot be activated or deactivated interactively. */
export async function assertUsersCanChangeActive(UserModel: typeof User, ids: string[]): Promise<void> {
  await assertUsersNotSystem(UserModel, ids);
}

/** Refuse deactivating the current session user. */
export function assertUsersCanDeactivate(ids: string[]): void {
  const sessionUserId = String(getUserId() || '').trim();
  if (sessionUserId && ids.includes(sessionUserId)) {
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('Cannot deactivate the current user', { scope: 'service/models/user' }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }
}
