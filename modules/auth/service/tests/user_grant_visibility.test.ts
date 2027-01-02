// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext as withModelContext } from '@/core/service/api/context';
import User from '@/auth/service/models/user/user';
import Role from '@/auth/service/models/role';
import UserRole from '@/auth/service/models/user_role';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { createServiceByModel } from '@/core/service/rpc';
import type CompanyModel from '@/base/service/models/company';
import { META_FIXTURE_RECORD_RULE_ALLOW } from './_meta_fixture_allow';
import { dropBootstrapUserGrant } from './_request_context_fixtures';

const Company = createServiceByModel<typeof CompanyModel>('base.Company');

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
  jsCtx.req = { depth: 0, fieldRuleMode: 'skip' };
  jsCtx.identity = {};
  delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
  delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
}

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const u = typeof xid === 'string' && xid.trim() ? xid.trim() : String(Date.now());
  return `${prefix}_${u}`;
}

function setIdentity(userId?: string): void {
  const jsCtx = ensureRequestContext();
  if (!jsCtx.identity) jsCtx.identity = {};
  if (userId) jsCtx.identity.userId = userId;
  else delete jsCtx.identity.userId;
}

function setReq(patch: Record<string, any>): void {
  const jsCtx = ensureRequestContext();
  if (!jsCtx.req) jsCtx.req = {};
  Object.assign(jsCtx.req, patch);
}

function setupAllowlistForFixtures(): void {
  setReq({
    depth: 0,
    recordRuleMode: 'allowlist',
    recordRuleAllow: [
      'auth.User:read',
      'auth.User:write',
      'auth.User:create',
      'auth.Role:read',
      'auth.UserRole:read',
      'auth.UserRole:create',
      'auth.UserRole:write',
      'auth.UserRole:delete',
      ...META_FIXTURE_RECORD_RULE_ALLOW,
    ],
  });
}

function disableAllowlist(): void {
  setReq({ recordRuleMode: '', recordRuleAllow: [] });
}

async function expectThrows(fn: () => Promise<unknown>): Promise<void> {
  let threw = false;
  try {
    await fn();
  } catch {
    threw = true;
  }
  expect(threw).toBe(true);
}

async function companyPair(): Promise<{ mainId: string; childId: string }> {
  return await withPermissionGraphBypass(async () => {
    const companies = await Company.Search(['IsActive', '=', true] as any, {
      fields: ['Id', 'Code', 'CurrencyId'],
      limit: 50,
    } as any);
    const main = (companies || []).find((c: any) => String(c.Code) === 'MAIN') || companies?.[0];
    const mainId = String(main?.Id || '').trim();
    const other = (companies || []).find((c: any) => String(c.Id) !== mainId);
    if (other?.Id) return { mainId, childId: String(other.Id) };
    const created = await Company.Create(
      {
        Name: uid('VisCo'),
        Code: uid('VS').slice(0, 8),
        Timezone: 'UTC',
        CurrencyId: String((main as any).CurrencyId?.Id || (main as any).CurrencyId || ''),
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    return { mainId, childId: String(created.Id) };
  });
}

async function createUser(companyId: string): Promise<string> {
  const created = await User.Create(
    {
      Username: uid('vis'),
      PasswordHash: 'test',
      FirstName: 'V',
      LastName: 'U',
      CompanyId: companyId,
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  return String(created.Id);
}

async function grantCompany(userId: string, roleId: string, companyId: string): Promise<void> {
  await UserRole.Create(
    {
      UserId: { Id: userId },
      RoleId: { Id: roleId },
      GrantAllCompanies: false,
      GrantCompanyId: companyId,
    } as any,
    ['Id'] as any
  );
}

test('user can still read and write their own profile when only a child company is enabled', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  const { mainId, childId } = await companyPair();

  await withModelContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId, childId] } as any, async () => {
    const userId = await createUser(mainId);
    const userRole = await Role.Search(['Code', '=', 'auth.user'] as any, { fields: ['Id'], limit: 1 } as any);
    await grantCompany(userId, String((userRole as any)?.[0]?.Id || ''), childId);

    setIdentity(userId);
    disableAllowlist();
    await withModelContext({ activeCompanyId: childId, enabledCompanyIds: [childId] } as any, async () => {
      const self = await User.Browse(userId, ['Id', 'Username', 'FirstName'] as any);
      expect(String((self as any)?.Id || '')).toBe(userId);
      await User.UpdateById(userId, { FirstName: 'Self' } as any, ['Id'] as any);
      const after = await User.Browse(userId, ['FirstName'] as any);
      expect(String((after as any)?.FirstName || '')).toBe('Self');
    });
  });
});

test('company administrator sees members granted in the current company and cannot edit a foreign home user', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  const { mainId, childId } = await companyPair();

  const ids = await withModelContext(
    { activeCompanyId: mainId, enabledCompanyIds: [mainId, childId] } as any,
    async () => {
      const adminRoles = await Role.Search(['Code', '=', 'auth.admin'] as any, { fields: ['Id'], limit: 1 } as any);
      const adminRoleId = String((adminRoles as any)?.[0]?.Id || '').trim();
      const operatorId = await createUser(mainId);
      await dropBootstrapUserGrant(operatorId);
      await grantCompany(operatorId, adminRoleId, mainId);

      const localId = await createUser(mainId);
      const foreignId = await createUser(childId);
      const userRole = await Role.Search(['Code', '=', 'auth.user'] as any, { fields: ['Id'], limit: 1 } as any);
      const userRoleId = String((userRole as any)?.[0]?.Id || '').trim();
      await grantCompany(foreignId, userRoleId, mainId);

      setIdentity(operatorId);
      disableAllowlist();
      const visible = await User.Search(['Id', 'in', [localId, foreignId]] as any, {
        fields: ['Id'],
        limit: 10,
      } as any);
      const visibleIds = (visible || []).map((row: any) => String(row.Id));
      expect(visibleIds.includes(localId)).toBe(true);
      expect(visibleIds.includes(foreignId)).toBe(true);

      await User.UpdateById(localId, { FirstName: 'Local' } as any, ['Id'] as any);
      await expectThrows(() => User.UpdateById(foreignId, { FirstName: 'Foreign' } as any, ['Id'] as any));
      return { operatorId, localId, foreignId, adminRoleId };
    },
    { merge: false }
  );

  expect(ids.operatorId.length > 0).toBe(true);
});

test('company administrator cannot write global grants; platform administrator can', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  const { mainId } = await companyPair();

  await withModelContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId] } as any, async () => {
    const adminRoles = await Role.Search(['Code', '=', 'auth.admin'] as any, { fields: ['Id'], limit: 1 } as any);
    const adminRoleId = String((adminRoles as any)?.[0]?.Id || '').trim();
    const userRole = await Role.Search(['Code', '=', 'auth.user'] as any, { fields: ['Id'], limit: 1 } as any);
    const userRoleId = String((userRole as any)?.[0]?.Id || '').trim();

    const companyAdminId = await createUser(mainId);
    await dropBootstrapUserGrant(companyAdminId);
    await grantCompany(companyAdminId, adminRoleId, mainId);

    const targetId = await createUser(mainId);
    setIdentity(companyAdminId);
    disableAllowlist();
    await expectThrows(() =>
      UserRole.Create(
        { UserId: { Id: targetId }, RoleId: { Id: userRoleId }, GrantAllCompanies: true } as any,
        ['Id'] as any
      )
    );

    const platform = await withPermissionGraphBypass(async () =>
      User.Search(['Username', '=', 'admin'] as any, { fields: ['Id'], limit: 1 } as any)
    );
    setIdentity(String((platform as any)?.[0]?.Id || ''));
    const created = await UserRole.Create(
      { UserId: { Id: targetId }, RoleId: { Id: userRoleId }, GrantAllCompanies: true } as any,
      ['Id'] as any
    );
    expect(String(created?.Id || '').length > 0).toBe(true);

    const grants = await UserRole.Search(['UserId', '=', targetId] as any, {
      fields: ['Id', 'GrantCompanyId', 'GrantAllCompanies'],
      limit: 20,
    } as any);
    expect((grants || []).length >= 2).toBe(true);
  });
});
