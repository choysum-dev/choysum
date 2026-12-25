// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext } from '@/core/service/api/context';
import { AuthErrCode, GrpcCode } from '../../error';
import User from './user';
import { clientTransportPasswordHash, hashPassword, verifyPassword } from './_authz_shared';
import {
  ensureCreatedUserIdOrThrow,
  normalizeInstallUserCreateValues,
  validateAndHashRegistrationInput,
  validateLoginCandidateOrThrow,
} from './_lifecycle_auth';

function loginStub(overrides: {
  Id: string;
  Username: string;
  PasswordHash: string;
  IsActive: boolean;
}): User {
  const stub = Object.assign(Object.create(User.prototype), {
    Timezone: null,
    LanguageId: null,
    CompanyId: '',
    CompanyIds: [],
    UpdatedAt: new Date(0),
    ...overrides,
    async load() {
      return stub as User;
    },
  });
  return stub as User;
}

test('validateAndHashRegistrationInput: throws when username is missing', () => {
  expect(() => validateAndHashRegistrationInput({ Username: '' }, 'pw')).toThrow();
});

test('validateAndHashRegistrationInput: throws when password is missing', () => {
  expect(() => validateAndHashRegistrationInput({ Username: 'u' }, '')).toThrow();
});

test('validateAndHashRegistrationInput: throws when userData is nullish', () => {
  expect(() => validateAndHashRegistrationInput(undefined as never, 'pw')).toThrow();
});

test('validateAndHashRegistrationInput: returns hashed password on success', () => {
  const result = validateAndHashRegistrationInput({ Username: 'user1' }, 'secret');
  expect(result).toBeTruthy();
  expect(typeof result).toBe('string');
});

test('validateAndHashRegistrationInput: rejects short username or plaintext password', () => {
  expect(() => validateAndHashRegistrationInput({ Username: 'ab' }, 'secret')).toThrow();
  expect(() => validateAndHashRegistrationInput({ Username: 'user1' }, '12345')).toThrow();
});

test('normalizeInstallUserCreateValues: leaves Password outside install_mode', () => {
  const input = { Username: 'admin', Password: 'admin' };
  const got = normalizeInstallUserCreateValues(input);
  expect(got).toEqual(input);
  expect((got as { PasswordHash?: string }).PasswordHash).toBeUndefined();
});

test('normalizeInstallUserCreateValues: hashes Password under install_mode for web Login', async () => {
  await withContext({ install_mode: true } as any, async () => {
    const got = normalizeInstallUserCreateValues({
      Username: 'admin',
      Password: 'admin',
      Email: 'admin@local',
    }) as { Username: string; Password?: string; PasswordHash?: string; Email: string };
    expect(got.Password).toBeUndefined();
    expect(typeof got.PasswordHash).toBe('string');
    expect(got.PasswordHash).toBeTruthy();
    const transport = clientTransportPasswordHash('admin', 'admin');
    expect(transport).toBe(
      '$CH$8da193366e1554c08b2870c50f737b9587c3372b656151c4a96028af26f51334'
    );
    expect(verifyPassword(transport, got.PasswordHash as string)).toBe(true);
    expect(got.Email).toBe('admin@local');
  });
});

test('normalizeInstallUserCreateValues: prefers existing PasswordHash and strips Password', async () => {
  await withContext({ install_mode: true } as any, async () => {
    const existing = hashPassword('keep-me');
    const got = normalizeInstallUserCreateValues({
      Username: 'admin',
      Password: 'admin',
      PasswordHash: existing,
    }) as { Password?: string; PasswordHash?: string };
    expect(got.Password).toBeUndefined();
    expect(got.PasswordHash).toBe(existing);
  });
});

test('validateLoginCandidateOrThrow: throws USER_NOT_FOUND when user is undefined', async () => {
  try {
    await validateLoginCandidateOrThrow(undefined, 'u', 'pw');
    expect.unreachable();
  } catch (e: unknown) {
    const err = e as { code?: string; grpcCode?: unknown };
    expect(err.code).toBe(AuthErrCode.USER_NOT_FOUND);
    expect(String(err.grpcCode)).toBe(String(GrpcCode.NotFound));
  }
});

test('validateLoginCandidateOrThrow: throws INVALID_PASSWORD for wrong password', async () => {
  const passwordHash = hashPassword('correct');
  const activeUser = loginStub({
    Id: 'U1',
    Username: 'user1',
    PasswordHash: passwordHash,
    IsActive: true,
  });
  try {
    await validateLoginCandidateOrThrow(activeUser, 'user1', 'wrong');
    expect.unreachable();
  } catch (e: unknown) {
    const err = e as { code?: string; metadata?: { username?: string } };
    expect(err.code).toBe(AuthErrCode.INVALID_PASSWORD);
    expect(err.metadata?.username).toBe('user1');
  }
});

test('validateLoginCandidateOrThrow: throws ACCOUNT_DISABLED for inactive user', async () => {
  const passwordHash = hashPassword('correct');
  const inactiveUser = loginStub({
    Id: 'U1',
    Username: 'user1',
    PasswordHash: passwordHash,
    IsActive: false,
  });
  try {
    await validateLoginCandidateOrThrow(inactiveUser, 'user1', 'correct');
    expect.unreachable();
  } catch (e: unknown) {
    const err = e as { code?: string; metadata?: { userId?: string } };
    expect(err.code).toBe(AuthErrCode.ACCOUNT_DISABLED);
    expect(err.metadata?.userId).toBe('U1');
  }
});

test('validateLoginCandidateOrThrow: returns user on successful validation', async () => {
  const passwordHash = hashPassword('correct');
  const activeUser = loginStub({
    Id: 'U1',
    Username: 'user1',
    PasswordHash: passwordHash,
    IsActive: true,
  });
  const result = await validateLoginCandidateOrThrow(activeUser, 'user1', 'correct');
  expect(result).toBe(activeUser);
});

test('ensureCreatedUserIdOrThrow: returns trimmed string id', () => {
  expect(ensureCreatedUserIdOrThrow('  U1  ')).toBe('U1');
  expect(ensureCreatedUserIdOrThrow(123)).toBe('123');
});

test('ensureCreatedUserIdOrThrow: throws for missing id', () => {
  expect(() => ensureCreatedUserIdOrThrow(null)).toThrow();
  expect(() => ensureCreatedUserIdOrThrow('')).toThrow();
  expect(() => ensureCreatedUserIdOrThrow(undefined)).toThrow();
});
