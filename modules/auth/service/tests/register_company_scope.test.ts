// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext as withModelContext } from '@/core/service/api/context';
import User from '@/auth/service/models/user/user';
import Role from '@/auth/service/models/role';
import UserRole from '@/auth/service/models/user_role';
import { createServiceByModel } from '@/core/service/rpc';
import type Company from '@/base/service/models/company';
import { META_FIXTURE_RECORD_RULE_ALLOW } from './_meta_fixture_allow';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { pool, type AppSettingModelCtor } from '@/core/service';

const CompanyService = createServiceByModel<typeof Company>('base.Company');

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');

function ensureRequestContext(): any {
  const root: any = (globalThis as any).$choysum ?? {};
  if (!root.request) root.request = {};
  if (!root.request.context) root.request.context = {};

  const jsCtx = root.request.context;
  if (!jsCtx.ctx) jsCtx.ctx = {};
  if (!jsCtx.req) jsCtx.req = {};
  if (!jsCtx.identity) jsCtx.identity = {};

  (globalThis as any).$choysum = root;
  return jsCtx;
}

function resetRequestContext(): void {
  const jsCtx = ensureRequestContext();
  jsCtx.ctx = {};
  jsCtx.req = {
    depth: 0,
    fieldRuleMode: 'skip',
  };
  jsCtx.identity = {};

  delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
  delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
}

function setReq(patch: Record<string, any>): void {
  const jsCtx = ensureRequestContext();
  if (!jsCtx.req) jsCtx.req = {};
  Object.assign(jsCtx.req, patch);
}

function setupAllowlistForRegister(): void {
  setReq({
    depth: 0,
    recordRuleMode: 'allowlist',
    recordRuleAllow: [
      'auth.User:read',
      'auth.User:write',
      'auth.User:create',
      'User:read',
      'User:write',
      'User:create',

      'auth.Role:read',
      'Role:read',

      'auth.UserRole:read',
      'auth.UserRole:create',
      'UserRole:read',
      'UserRole:create',

      'auth.RoleMethodAccess:read',
      'auth.RoleMethodAccess:create',
      'RoleMethodAccess:read',
      'RoleMethodAccess:create',

      ...META_FIXTURE_RECORD_RULE_ALLOW,

      'base.Company:read',
      'Company:read',
    ],
  });
}

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const value = typeof xid === 'string' && xid.trim() ? xid.trim() : String(Date.now());
  return `${prefix}_${value}`;
}

test('Register: anonymous signup assigns base.user inside main company scope', async () => {
  resetRequestContext();
  setupAllowlistForRegister();

  const username = uid('register_user');
  const email = `${uid('register_mail')}@example.com`;

  const registered = await withModelContext(
    {} as any,
    async () => {
      return await User.Register({
        User: {
          Username: username,
          Email: email,
          FirstName: 'Register',
          LastName: 'User',
        } as any,
        Password: 'password-123',
      });
    },
    { merge: false }
  );
  const userId = String(registered.UserId || '').trim();
  expect(userId === '').toBe(false);

  const mainCompanyId = await withModelContext(
    {} as any,
    async () => {
      const rows = await CompanyService.Search(['Code', '=', 'MAIN'] as any, { fields: ['Id'], limit: 1 } as any);
      return String((rows as any)?.[0]?.Id || '').trim();
    },
    { merge: false }
  );
  expect(mainCompanyId === '').toBe(false);

  const baseUserRoleId = await withModelContext(
    {} as any,
    async () => {
      const rows = await Role.Search(['Code', '=', 'base.user'] as any, { fields: ['Id'], limit: 1 } as any);
      return String((rows as any)?.[0]?.Id || '').trim();
    },
    { merge: false }
  );
  expect(baseUserRoleId === '').toBe(false);

  const snapshot = await withModelContext(
    { activeCompanyId: mainCompanyId, enabledCompanyIds: [mainCompanyId] } as any,
    async () => {
      const user = await User.Browse(userId, ['Id', 'CompanyId', 'CompanyIds', 'ActiveCompanyId', 'EnabledCompanyIds'] as any);
      const userRoles = await UserRole.Search(
        {
          And: [
            ['UserId', '=', userId],
            ['RoleId', '=', baseUserRoleId],
            ['GrantCompanyId', '=', mainCompanyId],
          ],
        } as any,
        { fields: ['Id'], limit: 1 } as any
      );
      return { user, userRoles };
    },
    { merge: false }
  );

  expect((snapshot.user as any).CompanyId).toBe(mainCompanyId);
  expect(Array.isArray((snapshot.user as any).CompanyIds)).toBe(true);
  expect(((snapshot.user as any).CompanyIds || []).includes(mainCompanyId)).toBe(true);
  expect((snapshot.user as any).ActiveCompanyId).toBe(mainCompanyId);
  expect((snapshot.user as any).EnabledCompanyIds).toEqual([mainCompanyId]);
  expect(snapshot.userRoles.length).toBe(1);
});

test('Register: rejects non-object payloads and non-object User', async () => {
  resetRequestContext();

  async function expectValidationFailed(fn: () => Promise<unknown>): Promise<void> {
    let caught: any;
    try {
      await fn();
      throw new Error('expected Register to throw');
    } catch (err) {
      caught = err;
    }
    expect(String(caught?.code || '')).toBe('VALIDATION_FAILED');
  }

  await expectValidationFailed(() => User.Register(null as any));
  await expectValidationFailed(() => User.Register('nope' as any));
  await expectValidationFailed(() => User.Register([] as any));
  await expectValidationFailed(() => User.Register({ User: 'bad', Password: 'x' } as any));
  await expectValidationFailed(() => User.Register({ User: ['bad'], Password: 'x' } as any));
  await expectValidationFailed(() => User.Register({ User: null, Password: 'x' } as any));
  await expectValidationFailed(() => User.Register({ User: { Username: 'x' }, Password: 123 as any }));
  await expectValidationFailed(() => User.Register({ User: { Username: 'x' } } as any));
  await expectValidationFailed(() => User.Register({ User: { Username: 'x' }, Password: '' } as any));
});

test('Register: strips server-managed fields from User payload', async () => {
  resetRequestContext();
  setupAllowlistForRegister();

  const username = uid('register_strip');
  const email = `${uid('register_strip_mail')}@example.com`;

  const registered = await withModelContext(
    {} as any,
    async () => {
      return await User.Register({
        User: {
          Username: `  ${username}  `,
          Email: `  ${email}  `,
          FirstName: '  Strip  ',
          LastName: '  Test  ',
          // Over-posted server-managed columns must be ignored.
          CompanyId: 'cmp_spoof___________',
          CompanyIds: ['cmp_spoof___________'],
          ActiveCompanyId: 'cmp_spoof___________',
          Id: 'usr_spoof_____________',
          PasswordHash: 'over-posted-hash',
          // Non-string allowlisted keys must also be dropped.
          LanguageId: { spoof: true },
        } as any,
        Password: 'password-123',
      });
    },
    { merge: false }
  );
  const userId = String(registered.UserId || '').trim();
  expect(userId === '').toBe(false);
  expect(userId).not.toBe('usr_spoof_____________');

  const mainCompanyId = await withModelContext(
    {} as any,
    async () => {
      const rows = await CompanyService.Search(['Code', '=', 'MAIN'] as any, { fields: ['Id'], limit: 1 } as any);
      return String((rows as any)?.[0]?.Id || '').trim();
    },
    { merge: false }
  );

  const user = await withModelContext(
    { activeCompanyId: mainCompanyId, enabledCompanyIds: [mainCompanyId] } as any,
    async () =>
      User.Browse(userId, ['Id', 'Username', 'Email', 'CompanyId', 'CompanyIds', 'ActiveCompanyId', 'EnabledCompanyIds', 'PasswordHash', 'LanguageId', 'FirstName', 'LastName'] as any),
    { merge: false }
  );
  expect((user as any).CompanyId).toBe(mainCompanyId);
  expect(String((user as any).Username || '')).toBe(username);
  expect(String((user as any).Email || '')).toBe(email);
  expect((user as any).FirstName).toBe('Strip');
  expect((user as any).LastName).toBe('Test');
  expect((user as any).ActiveCompanyId).toBe(mainCompanyId);
  expect((user as any).EnabledCompanyIds).toEqual([mainCompanyId]);
  const companyIds = Array.isArray((user as any).CompanyIds) ? (user as any).CompanyIds.map(String) : [];
  expect(companyIds.includes('cmp_spoof___________')).toBe(false);
  expect(String((user as any).PasswordHash || '')).not.toBe('over-posted-hash');
  expect(String((user as any).PasswordHash || '') === '').toBe(false);
  expect((user as any).LanguageId).not.toEqual({ spoof: true });
});

test('Register: rejects when self-registration is disabled', async () => {
  resetRequestContext();
  setupAllowlistForRegister();
  await withModelContext(
    {} as any,
    async () => {
      await withPermissionGraphBypass(async () => {
        await pool<AppSettingModelCtor>('auth', 'AppSetting').Set('allow_self_registration', '0');
      });
    },
    { merge: false }
  );

  let caught: any;
  try {
    await User.Register({
      User: { Username: uid('register_off'), Email: `${uid('register_off_mail')}@example.com` },
      Password: 'password-123',
    } as any);
  } catch (err) {
    caught = err;
  }
  expect(String(caught?.code || '')).toBe('REGISTRATION_DISABLED');

  await withModelContext(
    {} as any,
    async () => {
      await withPermissionGraphBypass(async () => {
        await pool<AppSettingModelCtor>('auth', 'AppSetting').Set('allow_self_registration', null);
      });
    },
    { merge: false }
  );
});

test('Register: rejects a username shorter than username.min_length', async () => {
  resetRequestContext();
  setupAllowlistForRegister();

  let caught: any;
  try {
    await User.Register({
      User: { Username: 'ab', Email: `${uid('register_short')}@example.com` },
      Password: 'password-123',
    } as any);
  } catch (err) {
    caught = err;
  }
  expect(String(caught?.code || '')).toBe('VALIDATION_FAILED');
});

test('Register: rejects a plaintext password shorter than password.min_length', async () => {
  resetRequestContext();
  setupAllowlistForRegister();

  let caught: any;
  try {
    await User.Register({
      User: { Username: uid('register_short_pw'), Email: `${uid('register_short_pw_mail')}@example.com` },
      Password: '12345',
    } as any);
  } catch (err) {
    caught = err;
  }
  expect(String(caught?.code || '')).toBe('VALIDATION_FAILED');
});

test('Register: ignores prototype-inherited allowlisted fields', async () => {
  resetRequestContext();
  setupAllowlistForRegister();

  const inherited = Object.create({
    Username: uid('register_proto'),
    Email: `${uid('register_proto_mail')}@example.com`,
  });

  let caught: any;
  try {
    await User.Register({ User: inherited, Password: 'password-123' } as any);
  } catch (err) {
    caught = err;
  }
  expect(String(caught?.code || '')).toBe('VALIDATION_FAILED');
});
