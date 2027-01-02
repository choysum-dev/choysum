// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext as withModelContext } from '@/core/service/api/context';
import User from '@/auth/service/models/user/user';
import Role from '@/auth/service/models/role';
import UserRole from '@/auth/service/models/user_role';
import RoleMethodAccess from '@/auth/service/models/role_method_access';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { createServiceByModel } from '@/core/service/rpc';
import type CompanyModel from '@/base/service/models/company';
import type MetaServiceModel from '@/meta/service/models/service';
import { metaModelId } from './_meta_ids';
import { dropBootstrapUserGrant } from './_request_context_fixtures';
import { META_FIXTURE_RECORD_RULE_ALLOW } from './_meta_fixture_allow';

const Company = createServiceByModel<typeof CompanyModel>('base.Company');
const MetaService = createServiceByModel<typeof MetaServiceModel>('meta.MetaService');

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
      'auth.Role:create',
      'auth.UserRole:read',
      'auth.UserRole:create',
      'auth.UserRole:delete',
      'auth.RoleMethodAccess:read',
      'auth.RoleMethodAccess:create',
      ...META_FIXTURE_RECORD_RULE_ALLOW,
    ],
  });
}

function disableAllowlist(): void {
  setReq({ recordRuleMode: '', recordRuleAllow: [] });
}

async function resolveBrowseMethod(): Promise<string> {
  const modelId = await metaModelId('auth', 'Role');
  const rows = await MetaService.Search({ And: [['ModelId', '=', modelId]] } as any, {
    fields: ['Id', 'Name'],
    limit: 5000,
  } as any);
  const hit = (rows || []).find((r: any) => String(r?.Name || '').trim().toLowerCase() === 'browse');
  const name = String(hit?.Name || '').trim();
  if (!name) throw new Error('auth.Role browse service missing');
  return `/auth.Role/${name}`;
}

async function companyPair(): Promise<{ mainId: string; childId: string; thirdId: string }> {
  return await withPermissionGraphBypass(async () => {
    const companies = await Company.Search(['IsActive', '=', true] as any, {
      fields: ['Id', 'Code', 'CurrencyId'],
      limit: 50,
    } as any);
    const main = (companies || []).find((c: any) => String(c.Code) === 'MAIN') || companies?.[0];
    const mainId = String(main?.Id || '').trim();
    if (!mainId) throw new Error('MAIN company missing');
    const others = (companies || []).filter((c: any) => String(c.Id) !== mainId);
    const ensure = async (existing: any, suffix: string) => {
      if (existing?.Id) return String(existing.Id);
      const created = await Company.Create(
        {
          Name: uid(`Co${suffix}`),
          Code: uid(suffix).slice(0, 8),
          Timezone: 'UTC',
          CurrencyId: String((main as any).CurrencyId?.Id || (main as any).CurrencyId || ''),
          IsActive: true,
        } as any,
        ['Id'] as any
      );
      return String(created.Id);
    };
    return {
      mainId,
      childId: await ensure(others[0], 'B'),
      thirdId: await ensure(others[1], 'C'),
    };
  });
}

async function createUser(companyId: string): Promise<string> {
  const created = await User.Create(
    {
      Username: uid('u'),
      PasswordHash: 'test',
      FirstName: 'T',
      LastName: 'U',
      CompanyId: companyId,
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  return String(created.Id);
}

async function createRole(codePrefix: string): Promise<string> {
  const created = await Role.Create(
    {
      Name: uid('role'),
      Code: uid(codePrefix),
      Description: 'grant',
      IsActive: true,
      IsBuiltIn: false,
    } as any,
    ['Id'] as any
  );
  return String(created.Id);
}

test('CheckMethodAccess uses only the current company roles', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  const { mainId, childId, thirdId } = await companyPair();
  const method = await resolveBrowseMethod();

  const out = await withModelContext(
    { activeCompanyId: mainId, enabledCompanyIds: [mainId, childId, thirdId] } as any,
    async () => {
      const userId = await createUser(mainId);
      await dropBootstrapUserGrant(userId);
      const roleA = await createRole('ROLE_A');
      const roleB = await createRole('ROLE_B');
      await UserRole.Create(
        { UserId: { Id: userId }, RoleId: { Id: roleA }, GrantCompanyId: mainId } as any,
        ['Id'] as any
      );
      await UserRole.Create(
        { UserId: { Id: userId }, RoleId: { Id: roleB }, GrantCompanyId: childId } as any,
        ['Id'] as any
      );
      await UserRole.Create(
        { UserId: { Id: userId }, RoleId: { Id: roleA }, GrantCompanyId: thirdId } as any,
        ['Id'] as any
      );
      await UserRole.Create(
        { UserId: { Id: userId }, RoleId: { Id: roleB }, GrantCompanyId: thirdId } as any,
        ['Id'] as any
      );
      const roleModelId = await metaModelId('auth', 'Role');
      const services = await MetaService.Search({ And: [['ModelId', '=', roleModelId]] } as any, {
        fields: ['Id', 'Name'],
        limit: 5000,
      } as any);
      const browseSvc = (services || []).find((r: any) => String(r?.Name || '').trim().toLowerCase() === 'browse');
      if (!browseSvc?.Id) throw new Error('auth.Role browse service missing');
      await RoleMethodAccess.Create(
        {
          RoleId: { Id: roleA },
          MetaServiceId: String(browseSvc.Id),
          MetaModelId: null,
          MetaApplicationId: null,
          Allow: true,
        } as any,
        ['Id'] as any
      );

      setIdentity(userId);
      disableAllowlist();
      const allowA = await User.CheckMethodAccess({ CompanyId: mainId, ServiceFullName: method });
      const denyB = await User.CheckMethodAccess({ CompanyId: childId, ServiceFullName: method });
      const allowC = await User.CheckMethodAccess({ CompanyId: thirdId, ServiceFullName: method });
      return { allowA, denyB, allowC };
    },
    { merge: false }
  );

  expect(out.allowA?.allowed).toBe(true);
  expect(out.denyB?.allowed).toBe(false);
  expect(out.allowC?.allowed).toBe(true);
});

test('GrantAllCompanies applies only in companies already admitted by company grants', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  const { mainId, childId } = await companyPair();
  const method = await resolveBrowseMethod();

  const out = await withModelContext(
    { activeCompanyId: mainId, enabledCompanyIds: [mainId, childId] } as any,
    async () => {
      const userId = await createUser(mainId);
      await dropBootstrapUserGrant(userId);
      const roleId = await createRole('ROLE_G');
      await UserRole.Create(
        { UserId: { Id: userId }, RoleId: { Id: roleId }, GrantCompanyId: mainId } as any,
        ['Id'] as any
      );
      await UserRole.Create(
        { UserId: { Id: userId }, RoleId: { Id: roleId }, GrantAllCompanies: true } as any,
        ['Id'] as any
      );
      const roleModelId = await metaModelId('auth', 'Role');
      const services = await MetaService.Search({ And: [['ModelId', '=', roleModelId]] } as any, {
        fields: ['Id', 'Name'],
        limit: 5000,
      } as any);
      const browseSvc = (services || []).find((r: any) => String(r?.Name || '').trim().toLowerCase() === 'browse');
      if (!browseSvc?.Id) throw new Error('auth.Role browse service missing');
      await RoleMethodAccess.Create(
        {
          RoleId: { Id: roleId },
          MetaServiceId: String(browseSvc.Id),
          MetaModelId: null,
          MetaApplicationId: null,
          Allow: true,
        } as any,
        ['Id'] as any
      );

      setIdentity(userId);
      disableAllowlist();
      const allowMain = await User.CheckMethodAccess({ CompanyId: mainId, ServiceFullName: method });
      const denyChild = await User.CheckMethodAccess({ CompanyId: childId, ServiceFullName: method });

      await withPermissionGraphBypass(async () => {
        await UserRole.Create(
          { UserId: { Id: userId }, RoleId: { Id: roleId }, GrantCompanyId: childId } as any,
          ['Id'] as any
        );
      });
      const allowChild = await User.CheckMethodAccess({ CompanyId: childId, ServiceFullName: method });
      return { allowMain, denyChild, allowChild };
    },
    { merge: false }
  );

  expect(out.allowMain?.allowed).toBe(true);
  expect(out.denyChild?.allowed).toBe(false);
  expect(out.allowChild?.allowed).toBe(true);
});

test('company-scoped auth.admin cannot act as administrator in an ungranted company', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  const { mainId, childId } = await companyPair();

  const out = await withModelContext(
    { activeCompanyId: mainId, enabledCompanyIds: [mainId, childId] } as any,
    async () => {
      const userId = await createUser(mainId);
      await dropBootstrapUserGrant(userId);
      const adminRoles = await Role.Search(['Code', '=', 'auth.admin'] as any, { fields: ['Id'], limit: 1 } as any);
      const adminRoleId = String((adminRoles as any)?.[0]?.Id || '').trim();
      await UserRole.Create(
        { UserId: { Id: userId }, RoleId: { Id: adminRoleId }, GrantCompanyId: mainId } as any,
        ['Id'] as any
      );
      await UserRole.Create(
        { UserId: { Id: userId }, RoleId: { Id: adminRoleId }, GrantCompanyId: childId } as any,
        ['Id'] as any
      );
      // Keep child admitted, then drop the child admin grant so child is admitted without admin.
      const childGrants = await UserRole.Search(
        {
          And: [
            ['UserId', '=', userId],
            ['RoleId', '=', adminRoleId],
            ['GrantCompanyId', '=', childId],
          ],
        } as any,
        { fields: ['Id'], limit: 5 } as any
      );
      const userRole = await Role.Search(['Code', '=', 'auth.user'] as any, { fields: ['Id'], limit: 1 } as any);
      await UserRole.Create(
        {
          UserId: { Id: userId },
          RoleId: { Id: String((userRole as any)?.[0]?.Id || '') },
          GrantCompanyId: childId,
        } as any,
        ['Id'] as any
      );
      await UserRole.Delete(['Id', '=', String((childGrants as any)?.[0]?.Id || '')] as any);

      setIdentity(userId);
      disableAllowlist();
      const allowMain = await User.CheckMethodAccess({
        CompanyId: mainId,
        ServiceFullName: '/auth.User/Search',
      });
      const childAdmin = await User.CheckMethodAccess({
        CompanyId: childId,
        ServiceFullName: '/auth.Role/Create',
      });
      return { allowMain, childAdmin };
    },
    { merge: false }
  );

  expect(out.allowMain?.allowed).toBe(true);
  expect(out.childAdmin?.allowed).toBe(false);
});

test('interactive admin request does not carry sudo; permission-graph bypass still reads grants', async () => {
  resetRequestContext();
  const { mainId } = await companyPair();
  const admin = await withPermissionGraphBypass(async () =>
    User.Search(['Username', '=', 'admin'] as any, { fields: ['Id'], limit: 1 } as any)
  );
  const adminId = String((admin as any)?.[0]?.Id || '').trim();
  setIdentity(adminId);
  const jsCtx = ensureRequestContext();
  expect(Boolean((jsCtx.ctx as any)?.sudo)).toBe(false);
  expect(String((jsCtx.req as any)?.companyMode || '')).not.toBe('skip');

  await withModelContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId] } as any, async () => {
    const visible = await UserRole.Search(['UserId', '=', adminId] as any, { fields: ['Id'], limit: 20 } as any);
    expect((visible || []).length > 0).toBe(true);
  });

  await withModelContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId] } as any, async () => {
    await User.sudo(async () => {
      const req = ensureRequestContext().req || {};
      expect(String(req.companyMode || '')).not.toBe('skip');
    });
  });

  const grants = await withPermissionGraphBypass(async () =>
    UserRole.Search(['UserId', '=', adminId] as any, { fields: ['Id', 'GrantAllCompanies'], limit: 20 } as any)
  );
  expect((grants || []).some((row: any) => row.GrantAllCompanies === true)).toBe(true);
});
