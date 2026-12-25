// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext } from '@/core/service/api/context';
import { clientTransportPasswordHash, verifyPassword } from './_authz_shared';
import {
  buildUnusablePasswordHash,
  hashWirePassword,
  normalizeWirePassword,
  prepareUserCreateWriteValues,
  prepareUserUpdateWriteValues,
  shouldTrustInboundPasswordHash,
} from './_password_write';

test('normalizeWirePassword: rejects empty and short plaintext', () => {
  expect(() => normalizeWirePassword('')).toThrow();
  expect(() => normalizeWirePassword('12345')).toThrow();
  expect(() => normalizeWirePassword('1234567', 8)).toThrow();
  expect(normalizeWirePassword('12345678', 8)).toBe('12345678');
});

test('normalizeWirePassword: accepts plaintext and valid $CH$ hash', () => {
  expect(normalizeWirePassword('secret1')).toBe('secret1');
  const ch = clientTransportPasswordHash('secret1', 'ada');
  expect(normalizeWirePassword(ch)).toBe(ch);
});

test('normalizeWirePassword: rejects malformed $CH$', () => {
  expect(() => normalizeWirePassword('$CH$abc')).toThrow();
});

test('hashWirePassword: $CH$ and plaintext+username verify', () => {
  const transport = clientTransportPasswordHash('secret1', 'ada');
  const fromTransport = hashWirePassword(transport);
  expect(verifyPassword(transport, fromTransport)).toBe(true);

  const fromPlain = hashWirePassword('secret1', 'ada');
  expect(verifyPassword(transport, fromPlain)).toBe(true);
});

test('buildUnusablePasswordHash: does not verify common passwords', () => {
  const hash = buildUnusablePasswordHash();
  expect(typeof hash).toBe('string');
  expect(hash.length).toBeGreaterThan(10);
  expect(verifyPassword('admin', hash)).toBe(false);
  expect(verifyPassword(clientTransportPasswordHash('admin', 'admin'), hash)).toBe(false);
  expect(verifyPassword(clientTransportPasswordHash('password', 'user'), hash)).toBe(false);
});

test('prepareUserCreateWriteValues: placeholder when no password outside install', () => {
  const got = prepareUserCreateWriteValues({ Username: 'ccc' });
  expect(got.values.Password).toBeUndefined();
  expect(got.values.PasswordHash).toBeUndefined();
  expect(got.values.HasUsablePassword).toBe(false);
  expect(typeof got.passwordHashToWrite).toBe('string');
  expect(got.passwordHashToWrite!.length).toBeGreaterThan(10);
  expect(verifyPassword(clientTransportPasswordHash('anything', 'ccc'), got.passwordHashToWrite!)).toBe(false);
});

test('prepareUserCreateWriteValues: server trusted hash used for Register without trusting client hash', async () => {
  const serverHash = '$2a$10$registration.server.hash';
  const { withTrustedPasswordHashForCreate } = await import('./_password_write_trust_context');
  const got = await withTrustedPasswordHashForCreate(serverHash, async () =>
    prepareUserCreateWriteValues({ Username: 'ada', PasswordHash: 'client-supplied' }),
  );
  expect(got.passwordHashToWrite).toBe(serverHash);
  expect(got.values.PasswordHash).toBeUndefined();
  expect(got.values.HasUsablePassword).toBe(true);
});

test('prepareUserCreateWriteValues: strips untrusted PasswordHash', () => {
  const got = prepareUserCreateWriteValues({
    Username: 'ccc',
    PasswordHash: 'attacker-supplied',
  });
  expect(got.values.PasswordHash).toBeUndefined();
  expect(got.passwordHashToWrite).not.toBe('attacker-supplied');
});

test('shouldTrustInboundPasswordHash: fieldRuleMode skip does not trust inbound hash', () => {
  const prevRoot = (globalThis as any).$choysum;
  const root: any = prevRoot ?? {};
  if (!root.request) root.request = {};
  if (!root.request.context) root.request.context = {};
  const jsCtx = root.request.context;
  const prevReq = jsCtx.req;
  jsCtx.req = { fieldRuleMode: 'skip', fieldRuleBypassDepth: 2 };
  (globalThis as any).$choysum = root;
  try {
    expect(shouldTrustInboundPasswordHash()).toBe(false);
    const got = prepareUserCreateWriteValues({
      Username: 'ccc',
      PasswordHash: 'attacker-supplied',
    });
    expect(got.values.PasswordHash).toBeUndefined();
    expect(got.passwordHashToWrite).not.toBe('attacker-supplied');
  } finally {
    jsCtx.req = prevReq;
    if (prevRoot === undefined) delete (globalThis as any).$choysum;
    else (globalThis as any).$choysum = prevRoot;
  }
});

test('prepareUserCreateWriteValues: install_mode leaves Password/PasswordHash for normalize', async () => {
  await withContext({ install_mode: true } as any, async () => {
    expect(shouldTrustInboundPasswordHash()).toBe(true);
    // install path returns values for normalizeInstallUserCreateValues (no passwordHashToWrite).
    const got = prepareUserCreateWriteValues({
      Username: 'admin',
      Password: 'admin',
      PasswordHash: 'seed-hash',
    });
    expect(got.passwordHashToWrite).toBeUndefined();
    expect((got.values as { PasswordHash?: string }).PasswordHash).toBe('seed-hash');
    expect((got.values as { Password?: string }).Password).toBe('admin');
  });
});

test('prepareUserCreateWriteValues: Password side-channel hashes', () => {
  const transport = clientTransportPasswordHash('secret1', 'ccc');
  const got = prepareUserCreateWriteValues({
    Username: 'ccc',
    Password: transport,
    PasswordHash: 'ignored',
  });
  expect(got.values.Password).toBeUndefined();
  expect(got.values.HasUsablePassword).toBe(true);
  expect(verifyPassword(transport, got.passwordHashToWrite!)).toBe(true);
});

test('prepareUserUpdateWriteValues: Password only when the write is trusted', async () => {
  const transport = clientTransportPasswordHash('secret1', 'ccc');
  const { withTrustPasswordWrite } = await import('./_password_write_trust_context');
  const got = await withTrustPasswordWrite(async () =>
    prepareUserUpdateWriteValues({
      Password: transport,
      FirstName: 'Ada',
    }),
  );
  expect(got.values.Password).toBeUndefined();
  expect(got.values.FirstName).toBe('Ada');
  expect(got.values.HasUsablePassword).toBe(true);
  expect(verifyPassword(transport, got.passwordHashToWrite!)).toBe(true);
});

test('prepareUserUpdateWriteValues: plaintext password uses username hint for Login hash', async () => {
  const transport = clientTransportPasswordHash('secret1', 'ada');
  const { withTrustPasswordWrite } = await import('./_password_write_trust_context');
  const got = await withTrustPasswordWrite(async () =>
    prepareUserUpdateWriteValues({ Password: 'secret1' }, 'ada'),
  );
  expect(verifyPassword(transport, got.passwordHashToWrite!)).toBe(true);
});

test('prepareUserUpdateWriteValues: rejects Password and PasswordHash outside trust', () => {
  expect(() =>
    prepareUserUpdateWriteValues({
      PasswordHash: 'nope',
      FirstName: 'Ada',
    }),
  ).toThrow(/Use ChangePassword or SetPassword/);
  expect(() => prepareUserUpdateWriteValues({ Password: 'secret1' })).toThrow(/Use ChangePassword or SetPassword/);
});

test('prepareUserUpdateWriteValues: strips inbound HasUsablePassword without a password write', () => {
  const got = prepareUserUpdateWriteValues({
    HasUsablePassword: true,
    FirstName: 'Ada',
  });
  expect(got.values.HasUsablePassword).toBeUndefined();
  expect(got.values.FirstName).toBe('Ada');
  expect(got.passwordHashToWrite).toBeUndefined();
});

test('prepareUserUpdateWriteValues: rejects PasswordHash even when HasUsablePassword is set', () => {
  expect(() =>
    prepareUserUpdateWriteValues({
      PasswordHash: 'attacker-hash',
      HasUsablePassword: true,
    }),
  ).toThrow(/Use ChangePassword or SetPassword/);
});

test('prepareUserUpdateWriteValues: trusted PasswordHash write forces HasUsablePassword true', async () => {
  await withContext({ install_mode: true } as any, async () => {
    const got = prepareUserUpdateWriteValues({
      PasswordHash: 'seed-hash',
      HasUsablePassword: true,
      FirstName: 'Ada',
    });
    expect(got.values.PasswordHash).toBe('seed-hash');
    expect(got.values.HasUsablePassword).toBe(true);
    expect(got.values.FirstName).toBe('Ada');
  });
});

test('prepareUserUpdateWriteValues: trusted PasswordHash ignores inbound HasUsablePassword false', async () => {
  await withContext({ install_mode: true } as any, async () => {
    const got = prepareUserUpdateWriteValues({
      PasswordHash: 'seed-hash',
      HasUsablePassword: false,
    });
    expect(got.values.PasswordHash).toBe('seed-hash');
    expect(got.values.HasUsablePassword).toBe(true);
  });
});
