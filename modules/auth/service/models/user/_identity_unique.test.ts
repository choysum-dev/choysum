// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { AuthErrCode } from '../../error';
import {
  ensureUserIdentityUnique,
  identityTakenError,
  isUniqueConstraintError,
  type UserIdentitySearch,
} from './_identity_unique';

async function expectAuthCode(fn: () => Promise<unknown>, code: string): Promise<void> {
  try {
    await fn();
    throw new Error(`expected ${code}`);
  } catch (err) {
    expect((err as { code?: string }).code).toBe(code);
  }
}

test('ensureUserIdentityUnique: allows free username/email/phone', async () => {
  const search: UserIdentitySearch = async () => [];
  await ensureUserIdentityUnique(
    { Username: 'bbbb', Email: 'bbbb@example.com', Phone: '13800000000' },
    search
  );
});

test('ensureUserIdentityUnique: username conflict includes soft-deleted rows', async () => {
  const search: UserIdentitySearch = async (condition, options) => {
    expect(condition).toEqual(['Username', '=', 'bbbb']);
    expect(options?.withDeleted).toBe(true);
    return [{ Id: 'deadbeefdeadbeefdead' }];
  };
  await expectAuthCode(() => ensureUserIdentityUnique({ Username: 'bbbb' }, search), AuthErrCode.USERNAME_TAKEN);
});

test('ensureUserIdentityUnique: excludeIds skips the row being updated', async () => {
  const id = 'dcfltt7hsa613fsslig0';
  const search: UserIdentitySearch = async () => [{ Id: id }];
  await ensureUserIdentityUnique({ Username: 'bbbb' }, search, { excludeIds: [id] });
});

test('ensureUserIdentityUnique: email and phone codes', async () => {
  const emailSearch: UserIdentitySearch = async condition => {
    if (Array.isArray(condition) && condition[0] === 'Email') return [{ Id: 'e1' }];
    return [];
  };
  await expectAuthCode(
    () => ensureUserIdentityUnique({ Username: 'ok', Email: 'a@b.c' }, emailSearch),
    AuthErrCode.EMAIL_TAKEN
  );

  const phoneSearch: UserIdentitySearch = async condition => {
    if (Array.isArray(condition) && condition[0] === 'Phone') return [{ Id: 'p1' }];
    return [];
  };
  await expectAuthCode(
    () => ensureUserIdentityUnique({ Username: 'ok', Phone: '13800000000' }, phoneSearch),
    AuthErrCode.PHONE_TAKEN
  );
});

test('isUniqueConstraintError / identityTakenError', () => {
  expect(isUniqueConstraintError(new Error('duplicate key value violates unique constraint'))).toBe(
    true
  );
  expect(isUniqueConstraintError(new Error('Failed to execute query'))).toBe(false);
  expect(identityTakenError().code).toBe(AuthErrCode.VALIDATION_FAILED);
});
