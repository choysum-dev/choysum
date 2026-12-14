// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { newAuthError, AuthErrCode, GrpcCode } from '../../error';
import { _t } from '../../i18n';

/**
 * Username/Email/Phone stay unique across soft-deleted rows (full UNIQUE indexes).
 * Pre-check with withDeleted so Create/Update fail with a clear auth error instead of
 * a raw DB "Failed to execute query".
 */

export type UserIdentityValues = {
  Username?: unknown;
  Email?: unknown;
  Phone?: unknown;
};

export type UserIdentityHit = { Id?: string | null };

export type UserIdentitySearch = (
  condition: unknown,
  options?: { fields?: string[]; withDeleted?: boolean; limit?: number }
) => Promise<UserIdentityHit[]>;

function trimOptional(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isExcluded(id: unknown, excludeIds: Set<string>): boolean {
  const key = String(id || '').trim();
  return Boolean(key) && excludeIds.has(key);
}

async function hasConflictingRow(
  search: UserIdentitySearch,
  field: 'Username' | 'Email' | 'Phone',
  value: string,
  excludeIds: Set<string>
): Promise<boolean> {
  const rows = await search([field, '=', value], {
    fields: ['Id'],
    withDeleted: true,
    limit: 8,
  });
  return (rows || []).some(row => !isExcluded(row.Id, excludeIds));
}

export function usernameTakenError(username: string) {
  return newAuthError({
    code: AuthErrCode.USERNAME_TAKEN,
    message: _t('Username is already in use', { scope: 'service/models/user/_identity_unique' }),
  })
    .withGrpcCode(GrpcCode.AlreadyExists)
    .withMetadata({ username, Field: 'Username' });
}

export function emailTakenError(email: string) {
  return newAuthError({
    code: AuthErrCode.EMAIL_TAKEN,
    message: _t('Email is already registered', { scope: 'service/models/user/_identity_unique' }),
  })
    .withGrpcCode(GrpcCode.AlreadyExists)
    .withMetadata({ email, Field: 'Email' });
}

export function phoneTakenError(phone: string) {
  return newAuthError({
    code: AuthErrCode.PHONE_TAKEN,
    message: _t('Phone is already in use', { scope: 'service/models/user/_identity_unique' }),
  })
    .withGrpcCode(GrpcCode.AlreadyExists)
    .withMetadata({ phone, Field: 'Phone' });
}

/** True when a DB error looks like a uniqueness violation (any dialect). */
export function isUniqueConstraintError(err: unknown): boolean {
  const message =
    err && typeof err === 'object' && 'message' in err
      ? String((err as { message: unknown }).message)
      : String(err);
  return /unique constraint|unique index|duplicate key|UNIQUE constraint failed|duplicate entry/i.test(
    message
  );
}

/**
 * Generic identity collision when the failing column cannot be inferred from SQL.
 * Prefer {@link ensureUserIdentityUnique} before write so Field metadata is set.
 */
export function identityTakenError() {
  return newAuthError({
    code: AuthErrCode.VALIDATION_FAILED,
    message: _t('Username, email, or phone is already in use', {
      scope: 'service/models/user/_identity_unique',
    }),
  }).withGrpcCode(GrpcCode.AlreadyExists);
}

/**
 * Enforce Username/Email/Phone uniqueness including soft-deleted rows.
 * `excludeIds` skips the row(s) being updated.
 */
export async function ensureUserIdentityUnique(
  values: UserIdentityValues,
  search: UserIdentitySearch,
  options?: { excludeIds?: Iterable<string> }
): Promise<void> {
  const excludeIds = new Set(
    Array.from(options?.excludeIds || [], id => String(id || '').trim()).filter(Boolean)
  );

  const username = trimOptional(values.Username);
  if (username && (await hasConflictingRow(search, 'Username', username, excludeIds))) {
    throw usernameTakenError(username);
  }

  const email = trimOptional(values.Email);
  if (email && (await hasConflictingRow(search, 'Email', email, excludeIds))) {
    throw emailTakenError(email);
  }

  const phone = trimOptional(values.Phone);
  if (phone && (await hasConflictingRow(search, 'Phone', phone, excludeIds))) {
    throw phoneTakenError(phone);
  }
}
