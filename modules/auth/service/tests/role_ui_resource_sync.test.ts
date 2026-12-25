// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext as withModelContext } from '@/core/service/api/context';
import { getTestRepository } from '@/core/service/testing';
import Role from '@/auth/service/models/role';
import RoleMethodAccess from '@/auth/service/models/role_method_access';
import RoleUiResource from '@/auth/service/models/role_ui_resource';
import { createServiceByModel } from '@/core/service/rpc';
import type MetaServiceModel from '@/meta/service/models/service';
import type MetaUiResourceModel from '@/meta/service/models/ui_resource';
import { metaApplicationId, metaModelId } from './_meta_ids';
import {
  META_FIXTURE_RECORD_RULE_ALLOW,
  META_FIXTURE_RECORD_RULE_ALLOW_UI_MUTATE,
} from './_meta_fixture_allow';

const MetaService = createServiceByModel<typeof MetaServiceModel>('meta.MetaService');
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
      'auth.Role:read',
      'auth.Role:write',
      'auth.Role:create',
      'auth.Role:delete',
      'Role:read',
      'Role:write',
      'Role:create',
      'Role:delete',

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

async function resolveApplicationId(applicationName: string): Promise<string> {
  const id = await metaApplicationId(applicationName);
  if (!id) throw new Error(`meta application not found: ${applicationName}`);
  return id;
}

async function resolveModelId(appName: string, modelName: string): Promise<string> {
  const id = await metaModelId(appName, modelName);
  if (!id) throw new Error(`meta model not found: ${appName}.${modelName}`);
  return id;
}

async function resolveService(modelId: string, serviceName: string): Promise<{ id: string; name: string }> {
  const rows = await MetaService.Search(
    {
      And: [['ModelId', '=', modelId]],
    } as any,
    { fields: ['Id', 'Name'], limit: 5000 }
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

async function createRole(code: string): Promise<{ id: string }> {
  const row = await Role.Create(
    {
      Name: `Role ${code} ${uid('n')}`,
      Code: code,
      Description: 'role ui sync fixture',
      IsActive: true,
      IsBuiltIn: false,
    } as any,
    ['Id'] as any
  );
  const id = String((row as any)?.Id || '').trim();
  if (!id) throw new Error('role create failed');
  return { id };
}

async function listRoleUiGrants(roleId: string): Promise<Array<{ MetaApplicationId: string; MetaUiResourceId: string; Allow: boolean }>> {
  const rows = await RoleUiResource.Search(
    {
      And: [['RoleId', '=', roleId]],
    } as any,
    { fields: ['MetaApplicationId', 'MetaUiResourceId', 'Allow'], limit: 100 } as any
  );

  return (rows || []).map((row: any) => ({
    MetaApplicationId: String(row?.MetaApplicationId || '').trim(),
    MetaUiResourceId: String(row?.MetaUiResourceId || '').trim(),
    Allow: row?.Allow !== false,
  }));
}

async function createUiResource(input: {
  resourceId: string;
  type: 'ROUTE' | 'MENU' | 'ACTION';
  requires?: string[];
  irApplicationId?: string | null;
}): Promise<string> {
  const row = await MetaUiResource.Create(
    {
      Name: input.resourceId,
      Type: input.type,
      Requires: input.requires ?? [],
      MetaApplicationId: input.irApplicationId ?? null,
      Module: 'auth',
    } as any,
    ['Id'] as any
  );

  const id = String((row as any)?.Id || '').trim();
  if (!id) throw new Error(`MetaUiResource create failed: ${input.resourceId}`);
  return id;
}

test('RoleUiResource delete grant: keeps manual ACL untouched', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();

  const companyId_1 = uid('C');
  await withModelContext({ activeCompanyId: companyId_1, enabledCompanyIds: [companyId_1] } as any, async () => {
    const role = await createRole(`ROLE_UI_SYNC_${uid('R')}`);

    const modelId = await resolveModelId('auth', 'User');
    const browseService = await resolveService(modelId, 'browse');

    const uiResourceId = await createUiResource({
      resourceId: `auth.route.user_delete_sync_${uid('X')}`,
      type: 'ROUTE',
      requires: ['rpc:/auth.User/*'],
    });

    const grant = await RoleUiResource.Create(
      {
        RoleId: { Id: role.id } as any,
        MetaApplicationId: null,
        MetaUiResourceId: uiResourceId,
      } as any,
      ['Id'] as any
    );

    await RoleMethodAccess.Create(
      {
        RoleId: { Id: role.id } as any,
        MetaServiceId: browseService.id,
        MetaModelId: null,
        MetaApplicationId: null,
        Allow: true,
        Source: 'manual',
      } as any,
      ['Id'] as any
    );

    await RoleUiResource.DeleteById(String((grant as any)?.Id || '').trim());

    const manualRows = await RoleMethodAccess.Search(
      {
        And: [
          ['RoleId', '=', role.id],
          ['Source', '=', 'manual'],
        ],
      } as any,
      { fields: ['MetaServiceId'], limit: 100 } as any
    );

    expect((manualRows || []).length > 0).toBe(true);
    expect(String((manualRows as any)[0]?.MetaServiceId || '').trim()).toBe(browseService.id);
  });
});

test('RoleUiResource create: resource scope grant persists with mode', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();

  const companyId_2 = uid('C');
  await withModelContext({ activeCompanyId: companyId_2, enabledCompanyIds: [companyId_2] } as any, async () => {
    const role = await createRole(`ROLE_UI_RESOURCE_SCOPE_${uid('R')}`);
    const resourceId = await createUiResource({
      resourceId: `auth.route.resource_scope_${uid('X')}`,
      type: 'ROUTE',
      requires: [],
    });

    await RoleUiResource.Create(
      {
        RoleId: { Id: role.id } as any,
        MetaApplicationId: null,
        MetaUiResourceId: resourceId,
        Allow: false,
      } as any,
      ['Id'] as any
    );

    const grants = await listRoleUiGrants(role.id);
    expect(grants.length).toBe(1);
    expect(grants[0]).toEqual({
      MetaApplicationId: '',
      MetaUiResourceId: resourceId,
      Allow: false,
    });
  });
});

test('RoleUiResource create: application scope grant persists', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();

  const companyId_3 = uid('C');
  await withModelContext({ activeCompanyId: companyId_3, enabledCompanyIds: [companyId_3] } as any, async () => {
    const role = await createRole(`ROLE_UI_APP_SCOPE_${uid('R')}`);
    const appId = await resolveApplicationId('auth');

    await RoleUiResource.Create(
      {
        RoleId: { Id: role.id } as any,
        MetaApplicationId: appId,
        MetaUiResourceId: null,
        Allow: true,
      } as any,
      ['Id'] as any
    );

    const grants = await listRoleUiGrants(role.id);
    expect(grants.length).toBe(1);
    expect(grants[0]).toEqual({
      MetaApplicationId: appId,
      MetaUiResourceId: '',
      Allow: true,
    });
  });
});

test('RoleUiResource create: global scope grant persists', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();

  const companyId_4 = uid('C');
  await withModelContext({ activeCompanyId: companyId_4, enabledCompanyIds: [companyId_4] } as any, async () => {
    const role = await createRole(`ROLE_UI_GLOBAL_SCOPE_${uid('R')}`);

    await RoleUiResource.Create(
      {
        RoleId: { Id: role.id } as any,
        MetaApplicationId: null,
        MetaUiResourceId: null,
        Allow: true,
      } as any,
      ['Id'] as any
    );

    const grants = await listRoleUiGrants(role.id);
    expect(grants.length).toBe(1);
    expect(grants[0]).toEqual({
      MetaApplicationId: '',
      MetaUiResourceId: '',
      Allow: true,
    });
  });
});

test('RoleUiResource db check: deleted rows bypass scope xor', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();

  const companyId_5 = uid('C');
  await withModelContext({ activeCompanyId: companyId_5, enabledCompanyIds: [companyId_5] } as any, async () => {
    const role = await createRole(`ROLE_UI_DELETED_CHECK_${uid('R')}`);
    const appId = await resolveApplicationId('auth');
    const resourceId = await createUiResource({
      resourceId: `auth.route.deleted_check_${uid('X')}`,
      type: 'ROUTE',
      requires: [],
    });

    const grant = await RoleUiResource.Create(
      {
        RoleId: { Id: role.id } as any,
        MetaApplicationId: null,
        MetaUiResourceId: resourceId,
        Allow: true,
      } as any,
      ['Id'] as any
    );

    const grantId = String((grant as any)?.Id || '').trim();
    expect(grantId.length > 0).toBe(true);

    await RoleUiResource.DeleteById(grantId);

    const repo = getTestRepository(RoleUiResource as any).withDeleted();
    const updated = await repo.update(
      {
        MetaApplicationId: appId,
        MetaUiResourceId: resourceId,
      } as any,
      ['Id', '=', grantId] as any
    );

    expect((updated || []).length).toBe(1);

    const rows = await RoleUiResource.Search(
      ['Id', '=', grantId] as any,
      {
        fields: ['Id', 'DeletedAt', 'MetaApplicationId', 'MetaUiResourceId'] as any,
        withDeleted: true,
      } as any
    );

    expect(rows.length).toBe(1);
    expect(String((rows[0] as any)?.MetaApplicationId || '').trim()).toBe(appId);
    expect(String((rows[0] as any)?.MetaUiResourceId || '').trim()).toBe(resourceId);
    expect((rows[0] as any)?.DeletedAt != null).toBe(true);
  });
});

test('RoleUiResource: permission-only update must not rewrite scoped fields to global', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();

  const companyId_6 = uid('C');
  await withModelContext({ activeCompanyId: companyId_6, enabledCompanyIds: [companyId_6] } as any, async () => {
    const role = await createRole(`ROLE_UI_SCOPE_SAFE_${uid('R')}`);
    const resourceId = await createUiResource({
      resourceId: `auth.route.scope_safe_${uid('X')}`,
      type: 'ROUTE',
      requires: [],
    });

    const created = await RoleUiResource.Create(
      {
        RoleId: { Id: role.id } as any,
        MetaApplicationId: null,
        MetaUiResourceId: resourceId,
        Allow: true,
      } as any,
      ['Id'] as any
    );

    const id = String((created as any)?.Id || '').trim();
    expect(id.length > 0).toBe(true);

    await RoleUiResource.UpdateById(
      id,
      {
        Allow: false,
      } as any,
      ['Id'] as any
    );

    const rows = await RoleUiResource.Search(
      ['Id', '=', id] as any,
      { fields: ['Id', 'MetaApplicationId', 'MetaUiResourceId', 'Allow'], limit: 1 } as any
    );

    expect(rows.length).toBe(1);
    // Scope must stay scoped to the UI resource, not become global.
    expect(String((rows[0] as any)?.MetaUiResourceId || '').trim()).toBe(resourceId);
    expect(String((rows[0] as any)?.MetaApplicationId || '').trim()).toBe('');
    // Allow must reflect the update.
    expect((rows[0] as any)?.Allow).toBe(false);
  });
});

test('RoleUiResource coverage: condition Update hits assertExclusiveScope', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();

  const companyId_7 = uid('C');
  await withModelContext({ activeCompanyId: companyId_7, enabledCompanyIds: [companyId_7] } as any, async () => {
    const role = await createRole(`ROLE_UI_SCOPE_COV_${uid('R')}`);
    const resourceId = await createUiResource({
      resourceId: `auth.route.scope_cov_${uid('X')}`,
      type: 'ROUTE',
      requires: [],
    });

    // Cover CreateMany `values || []` falsy branch.
    const none = await RoleUiResource.CreateMany(null as any, ['Id'] as any);
    expect(Array.isArray(none)).toBe(true);
    expect(none.length).toBe(0);

    const many = await RoleUiResource.CreateMany(
      [
        {
          RoleId: { Id: role.id } as any,
          MetaApplicationId: null,
          MetaUiResourceId: resourceId,
          Allow: true,
        } as any,
      ],
      ['Id', 'Allow'] as any
    );
    expect(many.length).toBe(1);
    const id = String((many[0] as any)?.Id || '').trim();
    expect(id.length > 0).toBe(true);

    await RoleUiResource.Update(['Id', '=', id] as any, { Allow: false } as any, ['Id'] as any);

    const rows = await RoleUiResource.Search(
      ['Id', '=', id] as any,
      { fields: ['Id', 'MetaApplicationId', 'MetaUiResourceId', 'Allow'], limit: 1 } as any
    );
    expect(rows.length).toBe(1);
    expect(String((rows[0] as any)?.MetaUiResourceId || '').trim()).toBe(resourceId);
    expect((rows[0] as any)?.Allow).toBe(false);
  });
});

test('RoleUiResource.Create revives a soft-deleted role and resource pair', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();

  const companyId = uid('C');
  await withModelContext({ activeCompanyId: companyId, enabledCompanyIds: [companyId] } as any, async () => {
    const role = await createRole(`ROLE_UI_REVIVE_${uid('R')}`);
    const resourceId = await createUiResource({
      resourceId: `auth.route.revive_${uid('X')}`,
      type: 'ROUTE',
      requires: [],
    });

    const created = await RoleUiResource.Create(
      {
        RoleId: { Id: role.id } as any,
        MetaApplicationId: null,
        MetaUiResourceId: resourceId,
        Allow: true,
      } as any,
      ['Id'] as any
    );
    const grantId = String((created as any)?.Id || '').trim();
    expect(grantId.length > 0).toBe(true);

    await RoleUiResource.DeleteById(grantId);

    const revived = await RoleUiResource.Create(
      {
        RoleId: { Id: role.id } as any,
        MetaApplicationId: null,
        MetaUiResourceId: resourceId,
        Allow: true,
      } as any,
      ['Id', 'Allow', 'MetaUiResourceId', 'DeletedAt'] as any
    );
    expect(String((revived as any)?.Id || '').trim()).toBe(grantId);
    expect(String((revived as any)?.MetaUiResourceId || '').trim()).toBe(resourceId);
    expect((revived as any)?.Allow).toBe(true);
    expect((revived as any)?.DeletedAt == null).toBe(true);
  });
});
