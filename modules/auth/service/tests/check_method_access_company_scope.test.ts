// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext as withModelContext } from '@/core/service/api/context';
import { getTestRepository } from '@/core/service/testing';
import User from '@/auth/service/models/user/user';
import Role from '@/auth/service/models/role';
import UserRole from '@/auth/service/models/user_role';
import RoleMethodAccess from '@/auth/service/models/role_method_access';
import RoleUiResource from '@/auth/service/models/role_ui_resource';
import { evaluateUiDerivedMethodDecision } from '@/auth/service/models/user/_method_access';
import { metaApplicationId, metaModelId } from './_meta_ids';
import { dropBootstrapUserGrant } from './_request_context_fixtures';
import {
  META_FIXTURE_RECORD_RULE_ALLOW,
  META_FIXTURE_RECORD_RULE_ALLOW_UI_MUTATE,
} from './_meta_fixture_allow';
import { createServiceByModel } from '@/core/service/rpc';
import type MetaServiceModel from '@/meta/service/models/service';
import type MetaUiResourceModel from '@/meta/service/models/ui_resource';
const MetaService = createServiceByModel<typeof MetaServiceModel>('meta.MetaService');
import { seedCatalogUiResource } from './_catalog_fixture_write';
const MetaUiResource = createServiceByModel<typeof MetaUiResourceModel>('meta.MetaUiResource');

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
      // auth
      'auth.User:read',
      'auth.User:write',
      'auth.User:create',
      'auth.User:delete',
      'User:read',
      'User:write',
      'User:create',
      'User:delete',

      'auth.Role:read',
      'auth.Role:write',
      'auth.Role:create',
      'auth.Role:delete',
      'Role:read',
      'Role:write',
      'Role:create',
      'Role:delete',

      'auth.UserRole:read',
      'auth.UserRole:write',
      'auth.UserRole:create',
      'auth.UserRole:delete',
      'UserRole:read',
      'UserRole:write',
      'UserRole:create',
      'UserRole:delete',

      'auth.RoleMethodAccess:read',
      'auth.RoleMethodAccess:write',
      'auth.RoleMethodAccess:create',
      'auth.RoleMethodAccess:delete',
      'RoleMethodAccess:read',
      'RoleMethodAccess:write',
      'RoleMethodAccess:create',
      'RoleMethodAccess:delete',

      'auth.RoleUiResource:read',
      'auth.RoleUiResource:write',
      'auth.RoleUiResource:create',
      'auth.RoleUiResource:delete',
      'RoleUiResource:read',
      'RoleUiResource:write',
      'RoleUiResource:create',
      'RoleUiResource:delete',

      ...META_FIXTURE_RECORD_RULE_ALLOW,
      ...META_FIXTURE_RECORD_RULE_ALLOW_UI_MUTATE,
    ],
  });
}

function disableAllowlist(): void {
  setReq({ recordRuleMode: '', recordRuleAllow: [] });
}

async function resolveModelId(app: string, name: string): Promise<string> {
  const id = await metaModelId(app, name);
  if (!id) throw new Error(`meta model not found: ${app}.${name}`);
  return id;
}

async function resolveService(modelId: string, serviceName: string): Promise<{ id: string; name: string }> {
  // Meta IR service names are not guaranteed to be case-stable (and can differ across build paths).
  // Follow the established pattern from permission_state.test.ts: fetch by ModelId then match by name.
  const rows = await MetaService.Search(
    {
      And: [['ModelId', '=', modelId]],
    } as any,
    { fields: ['Id', 'Name'], limit: 5000 } as any
  );

  const target = String(serviceName || '')
    .trim()
    .toLowerCase();
  const hit = (rows || []).find(
    (r: any) =>
      String((r as any).Name || '')
        .trim()
        .toLowerCase() === target
  ) as any;

  const id = String(hit?.Id || '').trim();
  const name = String(hit?.Name || '').trim();
  if (!id || !name) throw new Error(`meta service not found: ${modelId}.${serviceName}`);
  return { id, name };
}

async function resolveApplicationId(appName: string): Promise<string> {
  const id = await metaApplicationId(appName);
  if (!id) throw new Error(`meta application not found: ${appName}`);
  return id;
}

async function createUiResource(input: {
  resourceId: string;
  type: 'ROUTE' | 'MENU' | 'ACTION';
  requires?: string[];
  MetaApplicationId?: string | null;
}): Promise<string> {
  const created = await seedCatalogUiResource({
    Name: input.resourceId,
    Type: input.type,
    Requires: input.requires ?? [],
    MetaApplicationId: input.MetaApplicationId ?? null,
    Module: 'auth',
  });
  const id = String((created as any)?.Id || '').trim();
  if (!id) throw new Error(`meta ui resource not found: ${input.resourceId}`);
  return id;
}

async function createUser(companyId: string): Promise<string> {
  const created = await User.Create(
    {
      Username: uid('u'),
      PasswordHash: 'test',
      FirstName: 'T',
      LastName: 'U',
      CompanyId: companyId,
      CompanyIds: [companyId],
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  return created.Id;
}

async function createRole(codePrefix: string): Promise<{ id: string; code: string }> {
  const code = uid(codePrefix);
  const created = await Role.Create(
    {
      Name: uid('role'),
      Code: code,
      Description: 'test',
      IsActive: true,
      IsBuiltIn: false,
    } as any,
    ['Id'] as any
  );
  return { id: created.Id, code };
}

test('P3-2: CheckMethodAccess respects company-scoped roles', async () => {
  resetRequestContext();
  const c1 = { Id: uid('C1') };
  const c2 = { Id: uid('C2') };

  setupAllowlistForFixtures();
  const out = await withModelContext(
    { activeCompanyId: c1.Id, enabledCompanyIds: [c1.Id, c2.Id] } as any,
    async () => {
      const userId = await createUser(c1.Id);
      setIdentity(userId);

      const r = await createRole('ROLE_ACL');

      // grant role scoped to c2 only
      await UserRole.Create(
        {
          UserId: { Id: userId } as any,
          RoleId: { Id: r.id } as any,
          GrantCompanyId: c2.Id,
        } as any,
        ['Id'] as any
      );

      const roleModelId = await resolveModelId('auth', 'Role');
      const browse = await resolveService(roleModelId, 'browse');

      await RoleMethodAccess.Create(
        {
          RoleId: { Id: r.id } as any,
          MetaServiceId: browse.id,
          MetaModelId: null,
          MetaApplicationId: null,
          Allow: true,
        } as any,
        ['Id'] as any
      );

      disableAllowlist();
      const fullMethod = `/auth.Role/${browse.name}`;
      const allowC1 = await User.CheckMethodAccess({ CompanyId: c1.Id, ServiceFullName: fullMethod });
      const allowC2 = await User.CheckMethodAccess({ CompanyId: c2.Id, ServiceFullName: fullMethod });
      const allowEmpty = await User.CheckMethodAccess({ CompanyId: '', ServiceFullName: fullMethod });

      return { allowC1, allowC2, allowEmpty };
    },
    { merge: false }
  );

  // role is scoped to c2 => only c2 should pass
  expect(out.allowC1?.allowed).toBe(false);
  expect(out.allowC2?.allowed).toBe(true);
  expect(typeof out.allowC2?.reason).toBe('string');
  expect(Array.isArray(out.allowC2?.hitRuleIds)).toBe(true);
  // empty companyId must fail-closed
  expect(out.allowEmpty?.allowed).toBe(false);
  expect(out.allowEmpty?.reason).toBe('missing_company_id');
});

test('P3-2: CheckMethodAccess global role applies to any company', async () => {
  resetRequestContext();
  const c1 = { Id: uid('C1') };
  const c2 = { Id: uid('C2') };

  setupAllowlistForFixtures();
  const out = await withModelContext(
    { activeCompanyId: c1.Id, enabledCompanyIds: [c1.Id, c2.Id] } as any,
    async () => {
      const userId = await createUser(c1.Id);
      setIdentity(userId);

      const r = await createRole('ROLE_ACL_G');

      // Admit c2 first; global roles only apply in companies already in CompanyIds.
      await UserRole.Create(
        {
          UserId: { Id: userId } as any,
          RoleId: { Id: r.id } as any,
          GrantAllCompanies: false,
          GrantCompanyId: c2.Id,
        } as any,
        ['Id'] as any
      );
      await UserRole.Create(
        {
          UserId: { Id: userId } as any,
          RoleId: { Id: r.id } as any,
          GrantAllCompanies: true,
        } as any,
        ['Id'] as any
      );

      const roleModelId = await resolveModelId('auth', 'Role');
      const browse = await resolveService(roleModelId, 'browse');

      await RoleMethodAccess.Create(
        {
          RoleId: { Id: r.id } as any,
          MetaServiceId: browse.id,
          MetaModelId: null,
          MetaApplicationId: null,
          Allow: true,
        } as any,
        ['Id'] as any
      );

      disableAllowlist();
      const fullMethod = `/auth.Role/${browse.name}`;
      const allowC1 = await User.CheckMethodAccess({ CompanyId: c1.Id, ServiceFullName: fullMethod });
      const allowC2 = await User.CheckMethodAccess({ CompanyId: c2.Id, ServiceFullName: fullMethod });
      return { allowC1, allowC2 };
    },
    { merge: false }
  );

  expect(out.allowC1?.allowed).toBe(true);
  expect(out.allowC2?.allowed).toBe(true);
});

test('P3-2: CheckMethodAccess application wildcard allow applies to any method within app', async () => {
  resetRequestContext();
  const c1 = { Id: uid('C1') };

  setupAllowlistForFixtures();
  const out = await withModelContext(
    { activeCompanyId: c1.Id, enabledCompanyIds: [c1.Id] } as any,
    async () => {
      const userId = await createUser(c1.Id);
      setIdentity(userId);

      const r = await createRole('ROLE_ACL_APP');

      await UserRole.Create(
        {
          UserId: { Id: userId } as any,
          RoleId: { Id: r.id } as any,
          GrantAllCompanies: true,
        } as any,
        ['Id'] as any
      );

      const authAppId = await resolveApplicationId('auth');

      await RoleMethodAccess.Create(
        {
          RoleId: { Id: r.id } as any,
          MetaServiceId: null,
          MetaModelId: null,
          MetaApplicationId: authAppId,
          Allow: true,
        } as any,
        ['Id'] as any
      );

      const userModelId = await resolveModelId('auth', 'User');
      const browse = await resolveService(userModelId, 'browse');

      disableAllowlist();
      const fullMethod = `/auth.User/${browse.name}`;
      const ok = await User.CheckMethodAccess({ CompanyId: c1.Id, ServiceFullName: fullMethod });
      return { ok };
    },
    { merge: false }
  );

  expect(out.ok?.allowed).toBe(true);
});

test('P3-2: CheckMethodAccess deny wins across scopes (app allow + service deny)', async () => {
  resetRequestContext();
  const c1 = { Id: uid('C1') };

  setupAllowlistForFixtures();
  const out = await withModelContext(
    { activeCompanyId: c1.Id, enabledCompanyIds: [c1.Id] } as any,
    async () => {
      const userId = await createUser(c1.Id);
      setIdentity(userId);

      const r = await createRole('ROLE_ACL_DW');
      await UserRole.Create({ UserId: { Id: userId } as any, RoleId: { Id: r.id } as any, GrantAllCompanies: true } as any, ['Id'] as any);

      const authAppId = await resolveApplicationId('auth');
      await RoleMethodAccess.Create(
        { RoleId: { Id: r.id } as any, MetaServiceId: null, MetaModelId: null, MetaApplicationId: authAppId, Allow: true } as any,
        ['Id'] as any
      );

      const userModelId = await resolveModelId('auth', 'User');
      const browse = await resolveService(userModelId, 'browse');
      const logout = await resolveService(userModelId, 'logout');

      // more specific deny overrides broader allow
      await RoleMethodAccess.Create(
        { RoleId: { Id: r.id } as any, MetaServiceId: logout.id, MetaModelId: null, MetaApplicationId: null, Allow: false } as any,
        ['Id'] as any
      );

      disableAllowlist();
      const allowBrowse = await User.CheckMethodAccess({ CompanyId: c1.Id, ServiceFullName: `/auth.User/${browse.name}` });
      const allowLogout = await User.CheckMethodAccess({ CompanyId: c1.Id, ServiceFullName: `/auth.User/${logout.name}` });
      return { allowBrowse, allowLogout };
    },
    { merge: false }
  );

  expect(out.allowBrowse?.allowed).toBe(true);
  expect(out.allowLogout?.allowed).toBe(false);
});

test('P3-2: CheckMethodAccess global wildcard allow grants access across apps', async () => {
  resetRequestContext();
  const c1 = { Id: uid('C1') };

  setupAllowlistForFixtures();
  const out = await withModelContext(
    { activeCompanyId: c1.Id, enabledCompanyIds: [c1.Id] } as any,
    async () => {
      const userId = await createUser(c1.Id);
      setIdentity(userId);

      const r = await createRole('ROLE_ACL_GLOBAL');
      await UserRole.Create({ UserId: { Id: userId } as any, RoleId: { Id: r.id } as any, GrantAllCompanies: true } as any, ['Id'] as any);

      await RoleMethodAccess.Create(
        { RoleId: { Id: r.id } as any, MetaServiceId: null, MetaModelId: null, MetaApplicationId: null, Allow: true } as any,
        ['Id'] as any
      );

      const modelId = await resolveModelId('meta', 'MetaModel');
      const browse = await resolveService(modelId, 'browse');

      disableAllowlist();
      const ok = await User.CheckMethodAccess({ CompanyId: c1.Id, ServiceFullName: `/meta.MetaModel/${browse.name}` });
      return { ok };
    },
    { merge: false }
  );

  expect(out.ok?.allowed).toBe(true);
});

test('P3-2: CheckMethodAccess ui deny overrides ui allow on same runtime method', async () => {
  resetRequestContext();
  const c1 = { Id: uid('C1') };

  setupAllowlistForFixtures();
  const out = await withModelContext(
    { activeCompanyId: c1.Id, enabledCompanyIds: [c1.Id] } as any,
    async () => {
      const userId = await createUser(c1.Id);
      await dropBootstrapUserGrant(userId);
      setIdentity(userId);

      const r = await createRole('ROLE_UI_DENY');
      await UserRole.Create({ UserId: { Id: userId } as any, RoleId: { Id: r.id } as any, GrantCompanyId: c1.Id } as any, ['Id'] as any);
      await UserRole.Create({ UserId: { Id: userId } as any, RoleId: { Id: r.id } as any, GrantAllCompanies: true } as any, ['Id'] as any);

      const authAppId = await resolveApplicationId('auth');
      const deniedResourceId = await createUiResource({
        resourceId: uid('auth.route.ui_deny'),
        type: 'ROUTE',
        requires: ['rpc:/auth.User/Browse'],
        MetaApplicationId: authAppId,
      });

      await RoleUiResource.Create({ RoleId: { Id: r.id } as any, MetaApplicationId: authAppId, MetaUiResourceId: null, Allow: true } as any, ['Id'] as any);
      await RoleUiResource.Create({ RoleId: { Id: r.id } as any, MetaApplicationId: null, MetaUiResourceId: deniedResourceId, Allow: false } as any, ['Id'] as any);

      const userModelId = await resolveModelId('auth', 'User');
      const browse = await resolveService(userModelId, 'browse');

      disableAllowlist();
      const ok = await User.CheckMethodAccess({ CompanyId: c1.Id, ServiceFullName: `/auth.User/${browse.name}` });
      return { ok };
    },
    { merge: false }
  );

  expect(out.ok?.allowed).toBe(false);
});

test('P3-2: evaluateUiDerivedMethodDecision marks denied when allow and deny both match', async () => {
  resetRequestContext();
  const originalRoleUiSearch = (RoleUiResource as any).Search;
  const originalIrUiSearch = (MetaUiResource as any).Search;

  (RoleUiResource as any).Search = async () => [
    { RoleId: 'ROLE-1', MetaApplicationId: 'APP-1', MetaUiResourceId: null, Allow: true },
    { RoleId: 'ROLE-1', MetaApplicationId: null, MetaUiResourceId: 'RES-DENY', Allow: false },
  ];

  (MetaUiResource as any).Search = async () => [
    {
      Id: 'RES-DENY',
      Name: 'res-deny',
      MetaApplicationId: 'APP-1',
      Requires: ['rpc:/auth.User/browse'],
    },
  ];

  try {
    const out = await evaluateUiDerivedMethodDecision(['ROLE-1'], 'auth.User', 'browse');
    expect(out.allowed).toBe(false);
    expect(out.denied).toBe(true);
    expect(out.reason).toBe('method_access_ui_deny');
    expect(out.hitRuleIds).toEqual(['RES-DENY']);
  } finally {
    (RoleUiResource as any).Search = originalRoleUiSearch;
    (MetaUiResource as any).Search = originalIrUiSearch;
  }
});

test('P3-2: CheckMethodAccess manual allow remains authoritative over ui deny', async () => {
  resetRequestContext();
  const c1 = { Id: uid('C1') };

  setupAllowlistForFixtures();
  const out = await withModelContext(
    { activeCompanyId: c1.Id, enabledCompanyIds: [c1.Id] } as any,
    async () => {
      const userId = await createUser(c1.Id);
      setIdentity(userId);

      const r = await createRole('ROLE_UI_DENY_M');
      await UserRole.Create({ UserId: { Id: userId } as any, RoleId: { Id: r.id } as any, GrantAllCompanies: true } as any, ['Id'] as any);

      const userModelId = await resolveModelId('auth', 'User');
      const browse = await resolveService(userModelId, 'browse');
      const authAppId = await resolveApplicationId('auth');
      const deniedResourceId = await createUiResource({
        resourceId: uid('auth.route.ui_deny_manual'),
        type: 'ROUTE',
        requires: ['rpc:/auth.User/*'],
        MetaApplicationId: authAppId,
      });

      await RoleMethodAccess.Create(
        { RoleId: { Id: r.id } as any, MetaServiceId: browse.id, MetaModelId: null, MetaApplicationId: null, Allow: true } as any,
        ['Id'] as any
      );
      await RoleUiResource.Create({ RoleId: { Id: r.id } as any, MetaApplicationId: null, MetaUiResourceId: deniedResourceId, Allow: false } as any, ['Id'] as any);

      disableAllowlist();
      const ok = await User.CheckMethodAccess({ CompanyId: c1.Id, ServiceFullName: `/auth.User/${browse.name}` });
      return { ok };
    },
    { merge: false }
  );

  expect(out.ok?.allowed).toBe(true);
});

test('RoleMethodAccess db check: deleted rows bypass scope xor', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();

  const companyId_1 = uid('C');
  await withModelContext({ activeCompanyId: companyId_1, enabledCompanyIds: [companyId_1] } as any, async () => {
    const role = await createRole('ROLE_METHOD_DELETED_CHECK');
    const userModelId = await resolveModelId('auth', 'User');
    const browse = await resolveService(userModelId, 'browse');

    const row = await RoleMethodAccess.Create(
      {
        RoleId: { Id: role.id } as any,
        MetaServiceId: browse.id,
        MetaModelId: null,
        MetaApplicationId: null,
        Allow: true,
      } as any,
      ['Id'] as any
    );

    const id = String((row as any)?.Id || '').trim();
    expect(id.length > 0).toBe(true);

    await RoleMethodAccess.DeleteById(id);

    const repo = getTestRepository(RoleMethodAccess as any).withDeleted();
    const updated = await repo.update(
      {
        MetaServiceId: browse.id,
        MetaModelId: userModelId,
        MetaApplicationId: null,
      } as any,
      ['Id', '=', id] as any
    );

    expect((updated || []).length).toBe(1);

    const rows = await RoleMethodAccess.Search(
      ['Id', '=', id] as any,
      {
        fields: ['Id', 'DeletedAt', 'MetaServiceId', 'MetaModelId', 'MetaApplicationId'] as any,
        withDeleted: true,
      } as any
    );

    expect(rows.length).toBe(1);
    expect(String((rows[0] as any)?.MetaServiceId || '').trim()).toBe(browse.id);
    expect(String((rows[0] as any)?.MetaModelId || '').trim()).toBe(userModelId);
    expect(String((rows[0] as any)?.MetaApplicationId || '').trim()).toBe('');
    expect((rows[0] as any)?.DeletedAt != null).toBe(true);
  });
});

test('RoleMethodAccess: permission-only update must not rewrite scoped fields to global', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();

  const companyId_2 = uid('C');
  await withModelContext({ activeCompanyId: companyId_2, enabledCompanyIds: [companyId_2] } as any, async () => {
    const role = await createRole('ROLE_METHOD_SCOPE_SAFE');
    const userModelId = await resolveModelId('auth', 'User');
    const browse = await resolveService(userModelId, 'browse');

    const created = await RoleMethodAccess.Create(
      {
        RoleId: { Id: role.id } as any,
        MetaServiceId: browse.id,
        MetaModelId: null,
        MetaApplicationId: null,
        Allow: true,
      } as any,
      ['Id'] as any
    );

    const id = String((created as any)?.Id || '').trim();
    expect(id.length > 0).toBe(true);

    await RoleMethodAccess.UpdateById(
      id,
      {
        Allow: false,
      } as any,
      ['Id'] as any
    );

    const rows = await RoleMethodAccess.Search(
      ['Id', '=', id] as any,
      { fields: ['Id', 'MetaServiceId', 'MetaModelId', 'MetaApplicationId', 'Allow'], limit: 1 } as any
    );

    expect(rows.length).toBe(1);
    // Scope must stay scoped to the service, not become global.
    expect(String((rows[0] as any)?.MetaServiceId || '').trim()).toBe(browse.id);
    expect(String((rows[0] as any)?.MetaModelId || '').trim()).toBe('');
    expect(String((rows[0] as any)?.MetaApplicationId || '').trim()).toBe('');
    // Allow must reflect the update.
    expect((rows[0] as any)?.Allow).toBe(false);
  });
});

test('RoleMethodAccess coverage: CreateMany and condition Update hit assertExclusiveScope', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();

  const companyId_3 = uid('C');
  await withModelContext({ activeCompanyId: companyId_3, enabledCompanyIds: [companyId_3] } as any, async () => {
    const role = await createRole('ROLE_METHOD_SCOPE_COV');
    const userModelId = await resolveModelId('auth', 'User');
    const browse = await resolveService(userModelId, 'browse');

    const none = await RoleMethodAccess.CreateMany(null as any, ['Id'] as any);
    expect(Array.isArray(none)).toBe(true);
    expect(none.length).toBe(0);

    const many = await RoleMethodAccess.CreateMany(
      [
        {
          RoleId: { Id: role.id } as any,
          MetaServiceId: browse.id,
          MetaModelId: null,
          MetaApplicationId: null,
          Allow: true,
        } as any,
      ],
      ['Id', 'Allow'] as any
    );
    expect(many.length).toBe(1);
    const id = String((many[0] as any)?.Id || '').trim();
    expect(id.length > 0).toBe(true);

    await RoleMethodAccess.Update(['Id', '=', id] as any, { Allow: false } as any, ['Id'] as any);

    const rows = await RoleMethodAccess.Search(
      ['Id', '=', id] as any,
      { fields: ['Id', 'MetaServiceId', 'MetaModelId', 'MetaApplicationId', 'Allow'], limit: 1 } as any
    );
    expect(rows.length).toBe(1);
    expect(String((rows[0] as any)?.MetaServiceId || '').trim()).toBe(browse.id);
    expect((rows[0] as any)?.Allow).toBe(false);
  });
});

test('RoleMethodAccess: Create/Update coerce Source=ui to manual (UI-Option-A)', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();

  const companyId_4 = uid('C');
  await withModelContext({ activeCompanyId: companyId_4, enabledCompanyIds: [companyId_4] } as any, async () => {
    const role = await createRole('ROLE_METHOD_SOURCE_MANUAL');
    const userModelId = await resolveModelId('auth', 'User');
    const browse = await resolveService(userModelId, 'browse');

    const created = await RoleMethodAccess.Create(
      {
        RoleId: { Id: role.id } as any,
        MetaServiceId: browse.id,
        MetaModelId: null,
        MetaApplicationId: null,
        Allow: true,
        Source: 'ui',
      } as any,
      ['Id', 'Source'] as any
    );
    expect(String((created as any)?.Source || '').trim()).toBe('manual');

    const id = String((created as any)?.Id || '').trim();
    await RoleMethodAccess.UpdateById(id, { Source: 'ui' } as any, ['Id', 'Source'] as any);
    const rows = await RoleMethodAccess.Search(['Id', '=', id] as any, { fields: ['Id', 'Source'], limit: 1 } as any);
    expect(rows.length).toBe(1);
    expect(String((rows[0] as any)?.Source || '').trim()).toBe('manual');
  });
});

test('P3-2: same-role global Method deny yields to app allow', async () => {
  resetRequestContext();
  const c1 = { Id: uid('C1') };

  setupAllowlistForFixtures();
  const out = await withModelContext(
    { activeCompanyId: c1.Id, enabledCompanyIds: [c1.Id] } as any,
    async () => {
      const userId = await createUser(c1.Id);
      setIdentity(userId);
      const r = await createRole('ROLE_ACL_GLOBAL_DENY_APP_ALLOW');
      await UserRole.Create({ UserId: { Id: userId } as any, RoleId: { Id: r.id } as any, GrantAllCompanies: true } as any, ['Id'] as any);

      await RoleMethodAccess.Create(
        { RoleId: { Id: r.id } as any, MetaServiceId: null, MetaModelId: null, MetaApplicationId: null, Allow: false } as any,
        ['Id'] as any
      );
      const authAppId = await resolveApplicationId('auth');
      await RoleMethodAccess.Create(
        { RoleId: { Id: r.id } as any, MetaServiceId: null, MetaModelId: null, MetaApplicationId: authAppId, Allow: true } as any,
        ['Id'] as any
      );

      const userModelId = await resolveModelId('auth', 'User');
      const browse = await resolveService(userModelId, 'browse');
      disableAllowlist();
      return await User.CheckMethodAccess({ CompanyId: c1.Id, ServiceFullName: `/auth.User/${browse.name}` });
    },
    { merge: false }
  );

  expect(out?.allowed).toBe(true);
  expect(out?.reason).toBe('method_access_allow');
});

test('P3-2: stacked roles union Method allow over another role deny', async () => {
  resetRequestContext();
  const c1 = { Id: uid('C1') };

  setupAllowlistForFixtures();
  const out = await withModelContext(
    { activeCompanyId: c1.Id, enabledCompanyIds: [c1.Id] } as any,
    async () => {
      const userId = await createUser(c1.Id);
      setIdentity(userId);
      const allowRole = await createRole('ROLE_ACL_STACK_ALLOW');
      const denyRole = await createRole('ROLE_ACL_STACK_DENY');
      await UserRole.Create(
        { UserId: { Id: userId } as any, RoleId: { Id: allowRole.id } as any, GrantAllCompanies: true } as any,
        ['Id'] as any
      );
      await UserRole.Create(
        { UserId: { Id: userId } as any, RoleId: { Id: denyRole.id } as any, GrantAllCompanies: true } as any,
        ['Id'] as any
      );

      const userModelId = await resolveModelId('auth', 'User');
      const browse = await resolveService(userModelId, 'browse');
      await RoleMethodAccess.Create(
        { RoleId: { Id: allowRole.id } as any, MetaServiceId: browse.id, MetaModelId: null, MetaApplicationId: null, Allow: true } as any,
        ['Id'] as any
      );
      await RoleMethodAccess.Create(
        { RoleId: { Id: denyRole.id } as any, MetaServiceId: browse.id, MetaModelId: null, MetaApplicationId: null, Allow: false } as any,
        ['Id'] as any
      );

      disableAllowlist();
      return await User.CheckMethodAccess({ CompanyId: c1.Id, ServiceFullName: `/auth.User/${browse.name}` });
    },
    { merge: false }
  );

  expect(out?.allowed).toBe(true);
  expect(out?.reason).toBe('method_access_allow');
});

test('P3-2: mixed pack deny + UI allow still denies without a Method allow', async () => {
  resetRequestContext();
  const c1 = { Id: uid('C1') };

  setupAllowlistForFixtures();
  const out = await withModelContext(
    { activeCompanyId: c1.Id, enabledCompanyIds: [c1.Id] } as any,
    async () => {
      const userId = await createUser(c1.Id);
      await dropBootstrapUserGrant(userId);
      setIdentity(userId);
      const denyRole = await createRole('ROLE_ACL_MIX_DENY');
      const uiRole = await createRole('ROLE_ACL_MIX_UI');
      await UserRole.Create(
        { UserId: { Id: userId } as any, RoleId: { Id: denyRole.id } as any, GrantCompanyId: c1.Id } as any,
        ['Id'] as any
      );
      await UserRole.Create(
        { UserId: { Id: userId } as any, RoleId: { Id: denyRole.id } as any, GrantAllCompanies: true } as any,
        ['Id'] as any
      );
      await UserRole.Create(
        { UserId: { Id: userId } as any, RoleId: { Id: uiRole.id } as any, GrantAllCompanies: true } as any,
        ['Id'] as any
      );

      const userModelId = await resolveModelId('auth', 'User');
      const browse = await resolveService(userModelId, 'browse');
      await RoleMethodAccess.Create(
        { RoleId: { Id: denyRole.id } as any, MetaServiceId: browse.id, MetaModelId: null, MetaApplicationId: null, Allow: false } as any,
        ['Id'] as any
      );
      const resourceId = await createUiResource({
        resourceId: uid('auth.route.mix_ui_allow'),
        type: 'ROUTE',
        requires: [`rpc:/auth.User/${browse.name}`],
      });
      await RoleUiResource.Create(
        { RoleId: { Id: uiRole.id } as any, MetaApplicationId: null, MetaUiResourceId: resourceId, Allow: true } as any,
        ['Id'] as any
      );

      disableAllowlist();
      return await User.CheckMethodAccess({ CompanyId: c1.Id, ServiceFullName: `/auth.User/${browse.name}` });
    },
    { merge: false }
  );

  expect(out?.allowed).toBe(false);
  expect(out?.reason).toBe('method_access_deny');
});

test('P3-2: same-role global UI deny yields to resource UI allow', async () => {
  resetRequestContext();
  const c1 = { Id: uid('C1') };

  setupAllowlistForFixtures();
  const out = await withModelContext(
    { activeCompanyId: c1.Id, enabledCompanyIds: [c1.Id] } as any,
    async () => {
      const userId = await createUser(c1.Id);
      await dropBootstrapUserGrant(userId);
      setIdentity(userId);
      const r = await createRole('ROLE_UI_GLOBAL_DENY_RES');
      await UserRole.Create({ UserId: { Id: userId } as any, RoleId: { Id: r.id } as any, GrantCompanyId: c1.Id } as any, ['Id'] as any);
      await UserRole.Create({ UserId: { Id: userId } as any, RoleId: { Id: r.id } as any, GrantAllCompanies: true } as any, ['Id'] as any);

      const userModelId = await resolveModelId('auth', 'User');
      const browse = await resolveService(userModelId, 'browse');
      const resourceId = await createUiResource({
        resourceId: uid('auth.route.ui_global_deny_res_allow'),
        type: 'ROUTE',
        requires: [`rpc:/auth.User/${browse.name}`],
      });
      await RoleUiResource.Create(
        { RoleId: { Id: r.id } as any, MetaApplicationId: null, MetaUiResourceId: null, Allow: false } as any,
        ['Id'] as any
      );
      await RoleUiResource.Create(
        { RoleId: { Id: r.id } as any, MetaApplicationId: null, MetaUiResourceId: resourceId, Allow: true } as any,
        ['Id'] as any
      );

      disableAllowlist();
      return await User.CheckMethodAccess({ CompanyId: c1.Id, ServiceFullName: `/auth.User/${browse.name}` });
    },
    { merge: false }
  );

  expect(out?.allowed).toBe(false);
  expect(out?.reason).toBe('method_access_no_manual_rule');
});

test('P3-2: same-role global UI deny + resource allow still allows when a sibling resource requires the method', async () => {
  resetRequestContext();
  const c1 = { Id: uid('C1') };

  setupAllowlistForFixtures();
  const out = await withModelContext(
    { activeCompanyId: c1.Id, enabledCompanyIds: [c1.Id] } as any,
    async () => {
      const userId = await createUser(c1.Id);
      await dropBootstrapUserGrant(userId);
      setIdentity(userId);
      const r = await createRole('ROLE_UI_GLOBAL_DENY_SIBLING');
      await UserRole.Create({ UserId: { Id: userId } as any, RoleId: { Id: r.id } as any, GrantCompanyId: c1.Id } as any, ['Id'] as any);
      await UserRole.Create({ UserId: { Id: userId } as any, RoleId: { Id: r.id } as any, GrantAllCompanies: true } as any, ['Id'] as any);

      const userModelId = await resolveModelId('auth', 'User');
      const browse = await resolveService(userModelId, 'browse');
      const requireKey = `rpc:/auth.User/${browse.name}`;
      const allowedResourceId = await createUiResource({
        resourceId: uid('auth.route.ui_global_deny_allowed'),
        type: 'ROUTE',
        requires: [requireKey],
      });
      await createUiResource({
        resourceId: uid('auth.route.ui_global_deny_sibling'),
        type: 'ROUTE',
        requires: [requireKey],
      });
      await RoleUiResource.Create(
        { RoleId: { Id: r.id } as any, MetaApplicationId: null, MetaUiResourceId: null, Allow: false } as any,
        ['Id'] as any
      );
      await RoleUiResource.Create(
        { RoleId: { Id: r.id } as any, MetaApplicationId: null, MetaUiResourceId: allowedResourceId, Allow: true } as any,
        ['Id'] as any
      );

      disableAllowlist();
      return await User.CheckMethodAccess({ CompanyId: c1.Id, ServiceFullName: `/auth.User/${browse.name}` });
    },
    { merge: false }
  );

  expect(out?.allowed).toBe(false);
  expect(out?.reason).toBe('method_access_no_manual_rule');
});

test('P3-2: company-scoped allow does not leak to another company', async () => {
  resetRequestContext();
  const c1 = { Id: uid('C1') };
  const c2 = { Id: uid('C2') };

  setupAllowlistForFixtures();
  const out = await withModelContext(
    { activeCompanyId: c1.Id, enabledCompanyIds: [c1.Id, c2.Id] } as any,
    async () => {
      const userId = await createUser(c1.Id);
      setIdentity(userId);
      const r = await createRole('ROLE_ACL_C1_ONLY');
      await UserRole.Create(
        { UserId: { Id: userId } as any, RoleId: { Id: r.id } as any, GrantCompanyId: c1.Id } as any,
        ['Id'] as any
      );
      const userModelId = await resolveModelId('auth', 'User');
      const browse = await resolveService(userModelId, 'browse');
      await RoleMethodAccess.Create(
        { RoleId: { Id: r.id } as any, MetaServiceId: browse.id, MetaModelId: null, MetaApplicationId: null, Allow: true } as any,
        ['Id'] as any
      );
      disableAllowlist();
      const allowC1 = await User.CheckMethodAccess({ CompanyId: c1.Id, ServiceFullName: `/auth.User/${browse.name}` });
      const denyC2 = await User.CheckMethodAccess({ CompanyId: c2.Id, ServiceFullName: `/auth.User/${browse.name}` });
      return { allowC1, denyC2 };
    },
    { merge: false }
  );

  expect(out.allowC1?.allowed).toBe(true);
  expect(out.denyC2?.allowed).toBe(false);
});

test('RoleMethodAccess: _coerceSourceManual no-ops on nullish values', () => {
  // Private helper is reachable for coverage; must not throw TypeError on null/undefined.
  expect(() => (RoleMethodAccess as any)._coerceSourceManual(null, 'create')).not.toThrow();
  expect(() => (RoleMethodAccess as any)._coerceSourceManual(undefined, 'update')).not.toThrow();
});
