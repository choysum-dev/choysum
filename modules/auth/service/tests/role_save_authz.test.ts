// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext as withModelContext } from '@/core/service/api/context';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { createServiceByModel } from '@/core/service/rpc';
import Role from '@/auth/service/models/role';
import RoleUiResource from '@/auth/service/models/role_ui_resource';
import RoleMethodAccess from '@/auth/service/models/role_method_access';
import User from '@/auth/service/models/user/user';
import UserRole from '@/auth/service/models/user_role';
import { AuthErrCode, isAuthError } from '@/auth/service/error';
import {
  analyzeRoleAuthzSave,
  analysisBlocksWrite,
  analysisNeedsPrompt,
  applyRoleAuthzSaveSuggestions,
  buildAuthzCatalog,
  evaluateDraftMethod,
  evaluateDraftUiResource,
  mergeGrantWrite,
  type AuthzCatalogResource,
  type RpcRequireTarget,
} from '@/auth/service/models/_role_save_authz';
import type MetaUiResourceModel from '@/meta/service/models/ui_resource';
import type MetaUiResourceMenuRouteModel from '@/meta/service/models/ui_resource_menu_route';
import type MetaServiceModel from '@/meta/service/models/service';
import {
  META_FIXTURE_RECORD_RULE_ALLOW,
  META_FIXTURE_RECORD_RULE_ALLOW_UI_MUTATE,
} from './_meta_fixture_allow';
import { metaModelId } from './_meta_ids';

const MetaUiResource = createServiceByModel<typeof MetaUiResourceModel>('meta.MetaUiResource');
const MetaUiResourceMenuRoute = createServiceByModel<typeof MetaUiResourceMenuRouteModel>(
  'meta.MetaUiResourceMenuRoute',
);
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

function setReq(patch: Record<string, any>): void {
  const jsCtx = ensureRequestContext();
  if (!jsCtx.req) jsCtx.req = {};
  Object.assign(jsCtx.req, patch);
}

function setIdentity(userId?: string): void {
  const jsCtx = ensureRequestContext();
  if (!jsCtx.identity) jsCtx.identity = {};
  if (userId) jsCtx.identity.userId = userId;
  else delete jsCtx.identity.userId;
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
      'auth.RoleUiResource:read',
      'auth.RoleUiResource:write',
      'auth.RoleUiResource:create',
      'auth.RoleUiResource:delete',
      'auth.RoleMethodAccess:read',
      'auth.RoleMethodAccess:write',
      'auth.RoleMethodAccess:create',
      'auth.RoleMethodAccess:delete',
      'auth.User:read',
      'auth.UserRole:read',
      'auth.UserRole:write',
      'auth.UserRole:create',
      ...META_FIXTURE_RECORD_RULE_ALLOW,
      ...META_FIXTURE_RECORD_RULE_ALLOW_UI_MUTATE,
    ],
  });
}

const parent: AuthzCatalogResource = {
  id: 'menu-parent',
  name: 'auth.menu.parent',
  type: 'MENU',
  parentId: '',
  appId: 'app-auth',
  requires: [],
};
const child: AuthzCatalogResource = {
  id: 'menu-child',
  name: 'auth.menu.child',
  type: 'MENU',
  parentId: 'menu-parent',
  appId: 'app-auth',
  requires: [],
};
const route: AuthzCatalogResource = {
  id: 'route-list',
  name: 'auth.route.user_list',
  type: 'ROUTE',
  parentId: '',
  appId: 'app-auth',
  requires: ['rpc:/auth.User/Search'],
};
const action: AuthzCatalogResource = {
  id: 'action-edit',
  name: 'auth.action.user_edit',
  type: 'ACTION',
  parentId: '',
  appId: 'app-auth',
  requires: ['rpc:/auth.User/UpdateById'],
};

const catalog = buildAuthzCatalog(
  [parent, child, route, action].map(row => ({
    Id: row.id,
    Name: row.name,
    Type: row.type,
    ParentId: row.parentId,
    MetaApplicationId: row.appId,
    Requires: row.requires,
  })),
  [{ MenuUiResourceId: 'menu-child', RouteUiResourceId: 'route-list' }],
  [{ RouteUiResourceId: 'route-list', ActionUiResourceId: 'action-edit' }],
);

const searchTarget: RpcRequireTarget = {
  requireKey: 'rpc:/auth.User/Search',
  modelKey: 'auth.User',
  method: 'Search',
  serviceId: 'svc-search',
  modelId: 'model-user',
  applicationId: 'app-auth',
};
const updateTarget: RpcRequireTarget = {
  requireKey: 'rpc:/auth.User/UpdateById',
  modelKey: 'auth.User',
  method: 'UpdateById',
  serviceId: 'svc-update',
  modelId: 'model-user',
  applicationId: 'app-auth',
};
const targets = new Map<string, RpcRequireTarget>([
  [searchTarget.requireKey, searchTarget],
  [updateTarget.requireKey, updateTarget],
]);

test('mergeGrantWrite and draft helpers cover replace wrappers and method scopes', () => {
  expect(mergeGrantWrite([{ Id: 'g1', Allow: true }], { replace: [{ MetaUiResourceId: 'x', Allow: true }] })).toEqual([
    { MetaUiResourceId: 'x', Allow: true },
  ]);
  expect(mergeGrantWrite([{ Allow: true, MetaUiResourceId: 'loose' }], null)).toEqual([
    { Allow: true, MetaUiResourceId: 'loose' },
  ]);
  expect(evaluateDraftUiResource([{ Allow: false }], { id: 'r', name: 'r', type: 'ROUTE', parentId: '', appId: 'app', requires: [] })).toBe(
    'deny',
  );
  expect(evaluateDraftMethod([{ MetaApplicationId: 'app-auth', Allow: true }], searchTarget)).toBe('allow');
  expect(evaluateDraftMethod([{ Allow: false }], searchTarget)).toBe('deny');
  expect(
    evaluateDraftMethod([{ MetaServiceId: 'svc-search', MetaModelId: 'model-user', Allow: true }], searchTarget),
  ).toBe('none');
  expect(buildAuthzCatalog([{ Id: 'x', Name: 'x', Type: 'WIDGET' }], [], []).resources.length).toBe(0);
  const draft = {
    UiResources: [] as Array<Record<string, any>>,
    MethodAccesses: [] as Array<Record<string, any>>,
  };
  applyRoleAuthzSaveSuggestions(draft, {
    missingUi: [],
    missingMethods: [
      {
        requireKey: 'rpc:/auth.User/*',
        modelKey: 'auth.User',
        method: '*',
        serviceId: '',
        modelId: 'model-user',
        applicationId: 'app-auth',
      },
    ],
    methodConflicts: [],
  });
  expect(draft.MethodAccesses.some(row => row.MetaModelId === 'model-user' && !row.MetaServiceId)).toBe(true);
  applyRoleAuthzSaveSuggestions(draft, {
    missingUi: [],
    missingMethods: [
      {
        requireKey: 'rpc:/auth.User/*',
        modelKey: 'auth.User',
        method: '*',
        serviceId: '',
        modelId: 'model-user',
        applicationId: 'app-auth',
      },
    ],
    methodConflicts: [],
  });
  expect(draft.MethodAccesses.filter(row => row.MetaModelId === 'model-user' && !row.MetaServiceId).length).toBe(1);
});

test('evaluateDraftUiResource: resource allow wins over global deny', () => {
  expect(
    evaluateDraftUiResource(
      [
        { MetaApplicationId: null, MetaUiResourceId: null, Allow: false },
        { MetaApplicationId: null, MetaUiResourceId: 'route-list', Allow: true },
      ],
      route,
    ),
  ).toBe('allow');
});

test('analyzeRoleAuthzSave: action grant suggests route, menu, and ancestors', () => {
  const analysis = analyzeRoleAuthzSave(
    {
      UiResources: [{ MetaUiResourceId: 'action-edit', Allow: true }],
      MethodAccesses: [],
    },
    catalog,
    targets,
  );
  expect(analysis.missingUi.map(row => row.resourceId).sort()).toEqual(['menu-child', 'menu-parent', 'route-list']);
  expect(analysis.missingMethods.map(row => row.requireKey).sort()).toEqual([
    'rpc:/auth.User/Search',
    'rpc:/auth.User/UpdateById',
  ]);
  expect(analysisNeedsPrompt(analysis)).toBe(true);
  expect(analysisBlocksWrite(analysis)).toBe(true);
});

test('analyzeRoleAuthzSave: denied parent is not suggested', () => {
  const analysis = analyzeRoleAuthzSave(
    {
      UiResources: [
        { MetaUiResourceId: 'menu-child', Allow: true },
        { MetaUiResourceId: 'menu-parent', Allow: false },
      ],
      MethodAccesses: [],
    },
    catalog,
    targets,
  );
  expect(analysis.missingUi.map(row => row.resourceId)).toEqual([]);
});

test('analyzeRoleAuthzSave: Method deny is a conflict and is not overwritten', () => {
  const analysis = analyzeRoleAuthzSave(
    {
      UiResources: [
        { MetaUiResourceId: 'route-list', Allow: true },
        { MetaUiResourceId: 'menu-child', Allow: true },
        { MetaUiResourceId: 'menu-parent', Allow: true },
      ],
      MethodAccesses: [{ MetaServiceId: 'svc-search', Allow: false }],
    },
    catalog,
    targets,
  );
  expect(analysis.methodConflicts).toEqual([{ requireKey: 'rpc:/auth.User/Search' }]);
  expect(analysis.missingMethods).toEqual([]);
  expect(analysis.missingUi).toEqual([]);
  expect(analysisNeedsPrompt(analysis)).toBe(true);
  expect(analysisBlocksWrite(analysis)).toBe(false);
  const draft = {
    UiResources: [
      { MetaUiResourceId: 'route-list', Allow: true },
      { MetaUiResourceId: 'menu-child', Allow: true },
      { MetaUiResourceId: 'menu-parent', Allow: true },
    ],
    MethodAccesses: [{ MetaServiceId: 'svc-search', Allow: false }],
  };
  applyRoleAuthzSaveSuggestions(draft, analysis);
  expect(draft.MethodAccesses).toEqual([{ MetaServiceId: 'svc-search', Allow: false }]);
});

test('applyRoleAuthzSaveSuggestions writes UI and Method allows', () => {
  const analysis = analyzeRoleAuthzSave(
    {
      UiResources: [{ MetaUiResourceId: 'route-list', Allow: true }],
      MethodAccesses: [],
    },
    catalog,
    targets,
  );
  const draft = {
    UiResources: [{ MetaUiResourceId: 'route-list', Allow: true }] as Array<Record<string, any>>,
    MethodAccesses: [] as Array<Record<string, any>>,
  };
  applyRoleAuthzSaveSuggestions(draft, analysis);
  expect(draft.UiResources.some(row => row.MetaUiResourceId === 'menu-child' && row.Allow === true)).toBe(true);
  expect(draft.UiResources.some(row => row.MetaUiResourceId === 'menu-parent' && row.Allow === true)).toBe(true);
  expect(draft.MethodAccesses.some(row => row.MetaServiceId === 'svc-search' && row.Allow === true)).toBe(true);
  applyRoleAuthzSaveSuggestions(draft, analysis);
  expect(draft.MethodAccesses.filter(row => row.MetaServiceId === 'svc-search').length).toBe(1);
});

test('evaluateDraftMethod: model allow covers a named service', () => {
  expect(evaluateDraftMethod([{ MetaModelId: 'model-user', Allow: true }], searchTarget)).toBe('allow');
});

test('mergeGrantWrite: O2M patch deletes, updates, and creates grant rows', () => {
  const stored = [
    { Id: 'g1', MetaUiResourceId: 'a', Allow: true },
    { Id: 'g2', MetaUiResourceId: 'b', Allow: true },
  ];
  const merged = mergeGrantWrite(stored, {
    delete: ['g1'],
    update: [{ Id: 'g2', Allow: false }],
    create: [{ MetaUiResourceId: 'c', Allow: true }],
  });
  expect(merged).toEqual([
    { Id: 'g2', MetaUiResourceId: 'b', Allow: false },
    { MetaUiResourceId: 'c', Allow: true },
  ]);
  expect(mergeGrantWrite([{ MetaUiResourceId: 'loose', Allow: true }], { create: [] })).toEqual([
    { MetaUiResourceId: 'loose', Allow: true },
  ]);
});

async function createUiResource(input: {
  name: string;
  type: 'ROUTE' | 'MENU' | 'ACTION';
  parentId?: string | null;
  requires?: string[];
}): Promise<string> {
  const row = await MetaUiResource.Create(
    {
      Name: input.name,
      Type: input.type,
      ParentId: input.parentId ? ({ Id: input.parentId } as any) : null,
      Requires: input.requires || [],
      MetaApplicationId: null,
      Module: 'auth',
    } as any,
    ['Id'] as any,
  );
  const id = String((row as any)?.Id || '').trim();
  if (!id) throw new Error(`MetaUiResource create failed: ${input.name}`);
  return id;
}

async function resolveUserSearchServiceId(): Promise<string> {
  return await withPermissionGraphBypass(async () => {
    const modelId = await metaModelId('auth', 'User');
    const rows = await MetaService.Search(
      { And: [['ModelId', '=', modelId]] } as any,
      { fields: ['Id', 'Name'], limit: 5000 } as any,
    );
    const hit = (rows || []).find(
      (row: any) => String(row?.Name || '').trim().toLowerCase() === 'search',
    ) as any;
    const id = String(hit?.Id || '').trim();
    if (!id) throw new Error('auth.User Search service not found');
    return id;
  });
}

async function resolveUserByUsername(username: string): Promise<{ id: string; companyId: string }> {
  const rows = await User.Search(
    { And: [['Username', '=', username]] } as any,
    { fields: ['Id', 'CompanyId'], limit: 1 } as any,
  );
  const hit = (rows as any)?.[0];
  const id = String(hit?.Id || '').trim();
  const companyId = String(hit?.CompanyId || '').trim();
  if (!id || !companyId) throw new Error(`user not found: ${username}`);
  return { id, companyId };
}

async function listAllowUiIds(roleId: string): Promise<string[]> {
  const rows = await RoleUiResource.Search(
    { And: [['RoleId', '=', roleId]] } as any,
    { fields: ['Allow', 'MetaUiResourceId'], limit: 200 } as any,
  );
  return (rows || [])
    .filter((row: any) => row?.Allow !== false)
    .map((row: any) => String(row?.MetaUiResourceId || '').trim())
    .filter(Boolean)
    .sort();
}

async function listAllowMethodServiceIds(roleId: string): Promise<string[]> {
  const rows = await RoleMethodAccess.Search(
    { And: [['RoleId', '=', roleId]] } as any,
    { fields: ['Allow', 'MetaServiceId'], limit: 200 } as any,
  );
  return (rows || [])
    .filter((row: any) => row?.Allow === true)
    .map((row: any) => String(row?.MetaServiceId || '').trim())
    .filter(Boolean)
    .sort();
}

type CatalogFixture = {
  parentMenuId: string;
  childMenuId: string;
  routeId: string;
  searchServiceId: string;
};

async function createCatalogFixture(): Promise<CatalogFixture> {
  const parentMenuId = await createUiResource({
    name: `auth.menu.save_authz_parent_${uid('X')}`,
    type: 'MENU',
  });
  const childMenuId = await createUiResource({
    name: `auth.menu.save_authz_child_${uid('X')}`,
    type: 'MENU',
    parentId: parentMenuId,
  });
  const routeId = await createUiResource({
    name: `auth.route.save_authz_list_${uid('X')}`,
    type: 'ROUTE',
    requires: ['rpc:/auth.User/Search'],
  });
  await MetaUiResourceMenuRoute.Create(
    {
      MenuUiResourceId: { Id: childMenuId } as any,
      RouteUiResourceId: { Id: routeId } as any,
    } as any,
    ['Id'] as any,
  );
  return {
    parentMenuId,
    childMenuId,
    routeId,
    searchServiceId: await resolveUserSearchServiceId(),
  };
}

async function withAdminSaveAuthz<T>(fn: (admin: { id: string; companyId: string }) => Promise<T>): Promise<T> {
  resetRequestContext();
  setupAllowlistForFixtures();
  const admin = await withPermissionGraphBypass(async () => resolveUserByUsername('admin'));
  return await withModelContext(
    { activeCompanyId: admin.companyId, enabledCompanyIds: [admin.companyId] } as any,
    async () => {
      setIdentity(admin.id);
      return await fn(admin);
    },
  );
}

test('Role.SaveAuthz: empty GapAction returns incomplete and does not write', async () => {
  await withAdminSaveAuthz(async () => {
    const catalogFixture = await createCatalogFixture();
    const code = `SAVE_AUTHZ_INCOMPLETE_${uid('R')}`;
    const resp = await Role.SaveAuthz({
      Values: {
        Name: `Role ${code}`,
        Code: code,
        IsActive: true,
        AccessUiResourceIds: [catalogFixture.routeId],
      } as any,
    });
    expect(resp.Status).toBe('incomplete');
    expect((resp.MissingUi || []).map(row => row.ResourceId).sort()).toEqual(
      [catalogFixture.childMenuId, catalogFixture.parentMenuId].sort(),
    );
    expect((resp.MissingMethods || []).map(row => row.RequireKey)).toEqual(['rpc:/auth.User/Search']);
    const stored = await Role.Search(['Code', '=', code] as any, { fields: ['Id'], limit: 1 } as any);
    expect(stored).toHaveLength(0);
  });
});

test('Role.SaveAuthz: complete writes missing UI parents and Method allows', async () => {
  await withAdminSaveAuthz(async () => {
    const catalogFixture = await createCatalogFixture();
    const code = `SAVE_AUTHZ_COMPLETE_${uid('R')}`;
    const resp = await Role.SaveAuthz({
      GapAction: 'complete',
      Values: {
        Name: `Role ${code}`,
        Code: code,
        IsActive: true,
        AccessUiResourceIds: [catalogFixture.routeId],
      } as any,
    });
    expect(resp.Status).toBe('saved');
    const roleId = String((resp.Role as any)?.Id || '').trim();
    expect(roleId).toBeTruthy();
    expect(await listAllowUiIds(roleId)).toEqual(
      [catalogFixture.childMenuId, catalogFixture.parentMenuId, catalogFixture.routeId].sort(),
    );
    expect(await listAllowMethodServiceIds(roleId)).toEqual([catalogFixture.searchServiceId]);
  });
});

test('Role.SaveAuthz: UiResources rows win over an empty AccessUiResourceIds projection', async () => {
  await withAdminSaveAuthz(async () => {
    const catalogFixture = await createCatalogFixture();
    const code = `SAVE_AUTHZ_UI_ROWS_${uid('R')}`;
    const created = await Role.SaveAuthz({
      GapAction: 'keep',
      Values: {
        Name: `Role ${code}`,
        Code: code,
        IsActive: true,
        AccessUiResourceIds: [catalogFixture.routeId],
      } as any,
    });
    const roleId = String((created.Role as any)?.Id || '').trim();
    expect(roleId).toBeTruthy();

    const resp = await Role.SaveAuthz({
      Id: roleId,
      Values: {
        Name: `Role ${code}`,
        Code: code,
        IsActive: true,
        Description: 'edit-without-stale-projection',
        AccessUiResourceIds: [],
        UiResources: [
          {
            Allow: true,
            MetaUiResourceId: catalogFixture.routeId,
          },
        ],
      } as any,
    });
    expect(resp.Status).toBe('incomplete');
    expect(await listAllowUiIds(roleId)).toEqual([catalogFixture.routeId]);
  });
});

test('Role.SaveAuthz: keep update reuses the existing UI grant row', async () => {
  await withAdminSaveAuthz(async () => {
    const catalogFixture = await createCatalogFixture();
    const code = `SAVE_AUTHZ_KEEP_EDIT_${uid('R')}`;
    const created = await Role.SaveAuthz({
      GapAction: 'keep',
      Values: {
        Name: `Role ${code}`,
        Code: code,
        IsActive: true,
        AccessUiResourceIds: [catalogFixture.routeId],
      } as any,
    });
    const roleId = String((created.Role as any)?.Id || '').trim();
    expect(roleId).toBeTruthy();

    const grantRows = await RoleUiResource.Search(
      { And: [['RoleId', '=', roleId]] } as any,
      { fields: ['Id', 'MetaUiResourceId'], limit: 20 } as any,
    );
    const grantId = String((grantRows?.[0] as any)?.Id || '').trim();
    expect(grantId).toBeTruthy();

    const resp = await Role.SaveAuthz({
      Id: roleId,
      GapAction: 'keep',
      Values: {
        Name: `Role ${code}`,
        Code: code,
        IsActive: true,
        Description: 'keep-edit',
        AccessUiResourceIds: [catalogFixture.routeId],
        UiResources: [
          {
            Id: grantId,
            Allow: true,
            MetaApplicationId: null,
            MetaUiResourceId: catalogFixture.routeId,
          },
        ],
      } as any,
    });
    expect(resp.Status).toBe('saved');
    expect(String((resp.Role as any)?.Description || '')).toBe('keep-edit');
    expect(await listAllowUiIds(roleId)).toEqual([catalogFixture.routeId]);

    const after = await RoleUiResource.Search(
      { And: [['RoleId', '=', roleId]] } as any,
      { fields: ['Id', 'MetaUiResourceId'], limit: 20 } as any,
    );
    expect((after || []).map((row: any) => String(row?.Id || '').trim())).toEqual([grantId]);
  });
});

test('Role.SaveAuthz: keep re-grants a previously deleted UI resource', async () => {
  await withAdminSaveAuthz(async () => {
    const catalogFixture = await createCatalogFixture();
    const code = `SAVE_AUTHZ_REGRANT_${uid('R')}`;
    const created = await Role.SaveAuthz({
      GapAction: 'keep',
      Values: {
        Name: `Role ${code}`,
        Code: code,
        IsActive: true,
        AccessUiResourceIds: [catalogFixture.routeId],
      } as any,
    });
    const roleId = String((created.Role as any)?.Id || '').trim();
    expect(roleId).toBeTruthy();

    const grantRows = await RoleUiResource.Search(
      { And: [['RoleId', '=', roleId]] } as any,
      { fields: ['Id'], limit: 20 } as any,
    );
    const grantId = String((grantRows?.[0] as any)?.Id || '').trim();
    expect(grantId).toBeTruthy();
    await RoleUiResource.DeleteById(grantId);
    expect(await listAllowUiIds(roleId)).toEqual([]);

    const resp = await Role.SaveAuthz({
      Id: roleId,
      GapAction: 'keep',
      Values: {
        Name: `Role ${code}`,
        Code: code,
        IsActive: true,
        AccessUiResourceIds: [catalogFixture.routeId],
        UiResources: [
          {
            Allow: true,
            MetaApplicationId: null,
            MetaUiResourceId: catalogFixture.routeId,
          },
        ],
      } as any,
    });
    expect(resp.Status).toBe('saved');
    expect(await listAllowUiIds(roleId)).toEqual([catalogFixture.routeId]);
  });
});

test('Role.SaveAuthz: keep writes the original incomplete grants', async () => {
  await withAdminSaveAuthz(async () => {
    const catalogFixture = await createCatalogFixture();
    const code = `SAVE_AUTHZ_KEEP_${uid('R')}`;
    const resp = await Role.SaveAuthz({
      GapAction: 'keep',
      Values: {
        Name: `Role ${code}`,
        Code: code,
        IsActive: true,
        AccessUiResourceIds: [catalogFixture.routeId],
      } as any,
    });
    expect(resp.Status).toBe('saved');
    const roleId = String((resp.Role as any)?.Id || '').trim();
    expect(await listAllowUiIds(roleId)).toEqual([catalogFixture.routeId]);
    expect(await listAllowMethodServiceIds(roleId)).toEqual([]);
  });
});

test('Role.Create writes incomplete UI grants without SaveAuthz', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  await withModelContext({} as any, async () => {
    const catalogFixture = await createCatalogFixture();
    const created = await Role.Create(
      {
        Name: uid('IncompleteCreate'),
        Code: `SAVE_AUTHZ_CREATE_OPEN_${uid('R')}`,
        IsActive: true,
        AccessUiResourceIds: [catalogFixture.routeId],
      } as any,
      ['Id'] as any,
    );
    const roleId = String((created as any)?.Id || '').trim();
    expect(roleId).toBeTruthy();
    expect(await listAllowUiIds(roleId)).toEqual([catalogFixture.routeId]);
  });
});

test('Role.UpdateById can change an incomplete role without SaveAuthz', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  const catalogFixture = await createCatalogFixture();
  const created = await Role.Create(
    {
      Name: uid('UpdateOpen'),
      Code: `SAVE_AUTHZ_UPDATE_OPEN_${uid('R')}`,
      IsActive: true,
      AccessUiResourceIds: [catalogFixture.routeId],
    } as any,
    ['Id', 'Description'] as any,
  );
  const roleId = String((created as any)?.Id || '').trim();
  expect(roleId).toBeTruthy();
  const updated = await Role.UpdateById(roleId, { Description: 'still incomplete' } as any, ['Id', 'Description'] as any);
  expect(String((updated as any)?.Description || '')).toBe('still incomplete');
  expect(await listAllowUiIds(roleId)).toEqual([catalogFixture.routeId]);
});

test('Role.SaveAuthz: system role Code rename stays locked', async () => {
  await withAdminSaveAuthz(async () => {
    const code = `sys_${uid('lock').replace(/[^a-zA-Z0-9._]/g, '').slice(0, 36)}`.slice(0, 50);
    const created = await Role.Create(
      {
        Name: uid('SysRole'),
        Code: code,
        IsActive: true,
        IsBuiltIn: true,
      } as any,
      ['Id'] as any,
    );
    const roleId = String((created as any)?.Id || '').trim();
    let err: unknown;
    try {
      await Role.SaveAuthz({
        Id: roleId,
        GapAction: 'keep',
        Values: { Code: `${code}_renamed` } as any,
      });
    } catch (e) {
      err = e;
    }
    expect(isAuthError(err)).toBe(true);
    expect((err as any).code).toBe(AuthErrCode.VALIDATION_FAILED);
    const row = await Role.Browse(roleId, ['Code'] as any);
    expect(String((row as any).Code)).toBe(code);
  });
});

test('Role.SaveAuthz: auth.user is denied and auth.admin is allowed', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  const admin = await withPermissionGraphBypass(async () => resolveUserByUsername('admin'));
  await withModelContext(
    { activeCompanyId: admin.companyId, enabledCompanyIds: [admin.companyId] } as any,
    async () => {
      const username = uid('saveauthz').slice(0, 24);
      const createdUser = await withPermissionGraphBypass(async () =>
        User.Create(
          {
            Username: username,
            Email: `${username}@example.com`,
            FirstName: 'Save',
            LastName: 'Authz',
            CompanyId: admin.companyId,
            CompanyIds: [admin.companyId],
            IsActive: true,
          } as any,
          ['Id'] as any,
        ),
      );
      const userId = String((createdUser as any)?.Id || '').trim();
      const baseUserRole = await Role.Search(['Code', '=', 'auth.user'] as any, { fields: ['Id'], limit: 1 } as any);
      const baseUserRoleId = String((baseUserRole as any)?.[0]?.Id || '').trim();
      await withPermissionGraphBypass(async () => {
        await UserRole.Create(
          {
            UserId: { Id: userId } as any,
            RoleId: { Id: baseUserRoleId } as any,
            GrantAllCompanies: true,
          } as any,
          ['Id'] as any,
        );
      });

      setIdentity(userId);
      let denied: unknown;
      try {
        await Role.SaveAuthz({
          Values: { Name: uid('Denied'), Code: `SAVE_AUTHZ_DENY_${uid('R')}`, IsActive: true } as any,
        });
      } catch (e) {
        denied = e;
      }
      expect(isAuthError(denied)).toBe(true);
      expect((denied as any).grpcCode || (denied as any).code).toBeTruthy();

      setIdentity(admin.id);
      const allowed = await Role.SaveAuthz({
        Values: { Name: uid('AdminSave'), Code: `SAVE_AUTHZ_ADMIN_${uid('R')}`, IsActive: true } as any,
      });
      expect(allowed.Status).toBe('saved');
    },
  );
});
