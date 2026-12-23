// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createServiceByModel } from '@/core/service/rpc';
import { resolveChoysum } from '@/core/service/runtime/choysum_runtime';
import type MetaUiResourceModel from '@/meta/service/models/ui_resource';
import RoleUiResource from '../role_ui_resource';
import { normalizeScopeRefId, normalizeUiResourceId, parseJsonStringArray, sortStrings } from './_authz_shared';
import { loadPermissionStateMethodPacks, rolesForCompanyKey, type PackMethodIndex } from './_permission_state_acl';
import { evaluatePersonManualRequireDecision, preloadRequireAccessMeta, resolveRequireAccessMeta } from './_method_access';
import { evaluatePackUiResource, groupRowsByRoleId, parseRpcRequire, type MethodAccessRow, type UiGrantRow } from './_pack_eval';

const MetaUiResource = createServiceByModel<typeof MetaUiResourceModel>('meta.MetaUiResource');

function dbRowValue(row: Record<string, unknown>, key: string): unknown {
  if (Object.prototype.hasOwnProperty.call(row, key)) return row[key];
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(row)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

type UiCatalogRow = {
  Id?: unknown;
  Name?: unknown;
  Type?: unknown;
  Requires?: unknown;
  ParentId?: unknown;
  MetaApplicationId?: unknown;
};

/**
 * Load the UI catalog as plain rows so Search does not allocate one model proxy per resource.
 */
async function queryUiResourceCatalog(): Promise<UiCatalogRow[] | undefined> {
  const query = resolveChoysum()?.db?.query;
  if (query == null) return undefined;
  try {
    const raw = await query(
      'SELECT id, name, type, requires, parent_id, meta_application_id FROM meta_ui_resource WHERE deleted_at IS NULL',
      '[]'
    );
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return undefined;
    return parsed.map(row => {
      const rec = (row || {}) as Record<string, unknown>;
      let requires = dbRowValue(rec, 'requires');
      if (typeof requires === 'string') {
        try {
          requires = JSON.parse(requires);
        } catch {
          requires = [];
        }
      }
      return {
        Id: String(dbRowValue(rec, 'id') || '').trim(),
        Name: String(dbRowValue(rec, 'name') || '').trim(),
        Type: String(dbRowValue(rec, 'type') || '').trim(),
        Requires: requires,
        ParentId: String(dbRowValue(rec, 'parent_id') || '').trim(),
        MetaApplicationId: String(dbRowValue(rec, 'meta_application_id') || '').trim(),
      };
    });
  } catch {
    return undefined;
  }
}

/**
 * Load ACTION Requires without materializing the full UI catalog.
 */
async function queryActionRequires(): Promise<string[] | undefined> {
  const query = resolveChoysum()?.db?.query;
  if (query == null) return undefined;
  try {
    const raw = await query("SELECT requires FROM meta_ui_resource WHERE deleted_at IS NULL AND type = 'ACTION'", '[]');
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return undefined;
    const out: string[] = [];
    for (const row of parsed) {
      const rec = (row || {}) as Record<string, unknown>;
      let requires = dbRowValue(rec, 'requires');
      if (typeof requires === 'string') {
        try {
          requires = JSON.parse(requires);
        } catch {
          requires = [];
        }
      }
      out.push(...parseJsonStringArray(requires));
    }
    return out;
  } catch {
    return undefined;
  }
}

async function loadActionRequires(): Promise<string[] | undefined> {
  const sqlRequires = await queryActionRequires();
  if (sqlRequires != null) return sqlRequires;
  try {
    const rows = await MetaUiResource.Search(['Type', '=', 'ACTION'], {
      fields: ['Requires'],
      limit: 100000,
    });
    const out: string[] = [];
    for (const row of rows || []) out.push(...parseJsonStringArray(row?.Requires));
    return out;
  } catch {
    return undefined;
  }
}

type UiResourceMeta = {
  dbId: string;
  resourceId: string;
  type: string;
  parentId: string;
  appId: string;
  requires: string[];
};

export type PermissionStateUiOutput = Record<string, { ui?: { routes?: string[]; menus?: string[]; actions?: string[] } }>;

function ensureBucket(byCompany: PermissionStateUiOutput, k: string): Required<NonNullable<PermissionStateUiOutput[string]>> {
  if (!byCompany[k]) byCompany[k] = { ui: { routes: [], menus: [], actions: [] } };
  if (!byCompany[k].ui) byCompany[k].ui = { routes: [], menus: [], actions: [] };
  if (!byCompany[k].ui!.routes) byCompany[k].ui!.routes = [];
  if (!byCompany[k].ui!.menus) byCompany[k].ui!.menus = [];
  if (!byCompany[k].ui!.actions) byCompany[k].ui!.actions = [];
  return byCompany[k] as Required<NonNullable<PermissionStateUiOutput[string]>>;
}

function packHasGlobalUiAllow(uiRows: UiGrantRow[]): boolean {
  const modes = (uiRows || [])
    .filter(row => !normalizeScopeRefId(row.MetaApplicationId) && !normalizeUiResourceId(row.MetaUiResourceId))
    .map(row => (row.Allow === false ? 'deny' : 'allow') as 'allow' | 'deny');
  return modes.includes('allow') && !modes.includes('deny');
}

function packHasUiDeny(uiRows: UiGrantRow[]): boolean {
  return (uiRows || []).some(row => row.Allow === false);
}

function bucketHasUiStar(roleIds: string[], uiByRole: Record<string, UiGrantRow[]>): boolean {
  if ((roleIds || []).some(roleId => packHasUiDeny(uiByRole[roleId] || []))) return false;
  return (roleIds || []).some(roleId => packHasGlobalUiAllow(uiByRole[roleId] || []));
}

function methodRowIsGlobal(row: MethodAccessRow): boolean {
  return (
    !normalizeScopeRefId(row.MetaServiceId) &&
    !normalizeScopeRefId(row.MetaModelId) &&
    !normalizeScopeRefId(row.MetaApplicationId)
  );
}

function bucketMethodRowsAreGlobalOnly(roleIds: string[], methodByRole: Map<string, MethodAccessRow[]>): boolean {
  for (const roleId of roleIds || []) {
    for (const row of methodByRole.get(roleId) || []) {
      if (!methodRowIsGlobal(row)) return false;
    }
  }
  return true;
}

function packHasGlobalMethodAllow(methodRows: MethodAccessRow[]): boolean {
  const modes = (methodRows || [])
    .filter(row => String(row.Source || 'manual').toLowerCase() !== 'ui' && methodRowIsGlobal(row))
    .map(row => (row.Allow === true ? 'allow' : 'deny') as 'allow' | 'deny');
  return modes.includes('allow') && !modes.includes('deny');
}

function personHasGlobalMethodAllow(roleIds: string[], methodByRole: Map<string, MethodAccessRow[]>): boolean {
  return (roleIds || []).some(roleId => packHasGlobalMethodAllow(methodByRole.get(roleId) || []));
}

async function loadExistingModelKeys(): Promise<Set<string> | undefined> {
  const query = resolveChoysum()?.db?.query;
  if (query != null) {
    try {
      const raw = await query('SELECT application, name FROM meta_model WHERE deleted_at IS NULL', '[]');
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (Array.isArray(parsed)) {
        const keys = new Set<string>();
        for (const row of parsed) {
          const rec = (row || {}) as Record<string, unknown>;
          const appName = String(dbRowValue(rec, 'application') || '').trim();
          const modelName = String(dbRowValue(rec, 'name') || '').trim();
          if (appName && modelName) keys.add(`${appName}.${modelName}`);
        }
        return keys;
      }
    } catch {
      // Continue with per-require metadata resolution.
    }
  }
  return undefined;
}

async function allRequiresResolve(requires: string[]): Promise<boolean> {
  const keys = Array.from(new Set((requires || []).map(r => String(r || '').trim()).filter(Boolean)));
  const existingModels = await loadExistingModelKeys();
  if (existingModels) {
    for (const key of keys) {
      const parsed = parseRpcRequire(key);
      if (!parsed || !existingModels.has(parsed.modelKey)) return false;
    }
    return true;
  }
  for (const key of keys) {
    const meta = await resolveRequireAccessMeta(key);
    if (!meta) return false;
  }
  return true;
}

async function personManualRequiresDecision(
  roleIds: string[],
  requires: string[],
  methodByRole: Map<string, MethodAccessRow[]>
): Promise<'allow' | 'deny' | 'none'> {
  const reqs = (requires || []).map(r => String(r || '').trim()).filter(Boolean);
  if (reqs.length === 0) return 'allow';
  let sawNone = false;
  for (const req of reqs) {
    const decision = await evaluatePersonManualRequireDecision(roleIds, req, methodByRole);
    if (decision === 'deny') return 'deny';
    if (decision === 'none') sawNone = true;
  }
  return sawNone ? 'none' : 'allow';
}

/**
 * Aggregate UI resource grants and compute the per-company ui.routes/menus/actions projection.
 */
export async function buildUiPermissionProjection(
  roleIds: string[],
  roleScopesById: Record<string, { global: boolean; companies: string[] }>,
  enabledCompanyIds: string[],
  methodPacks?: PackMethodIndex
): Promise<PermissionStateUiOutput> {
  const byCompany: PermissionStateUiOutput = {};

  ensureBucket(byCompany, '*');
  for (const cid of enabledCompanyIds || []) ensureBucket(byCompany, cid);

  if (roleIds.length === 0) return byCompany;

  const packs = methodPacks || (await loadPermissionStateMethodPacks(roleIds));
  const uiGrants = await RoleUiResource.Search(['RoleId', 'in', roleIds], {
    fields: ['RoleId', 'MetaApplicationId', 'MetaUiResourceId', 'Allow'],
    limit: 50000,
  });
  const uiByRoleMap = groupRowsByRoleId((uiGrants || []) as UiGrantRow[], roleIds);
  const uiByRole: Record<string, UiGrantRow[]> = {};
  for (const [roleId, rows] of uiByRoleMap.entries()) uiByRole[roleId] = rows;

  const companyKeys = Array.from(new Set(['*', ...(enabledCompanyIds || [])]));
  const nonemptyBucketRoles = companyKeys
    .map(companyKey => rolesForCompanyKey(companyKey, roleIds, roleScopesById))
    .filter(bucketRoleIds => bucketRoleIds.length > 0);
  const allBucketsCanStar =
    nonemptyBucketRoles.length > 0 &&
    nonemptyBucketRoles.every(
      bucketRoleIds =>
        bucketHasUiStar(bucketRoleIds, uiByRole) &&
        bucketMethodRowsAreGlobalOnly(bucketRoleIds, packs.methodRowsByRole) &&
        personHasGlobalMethodAllow(bucketRoleIds, packs.methodRowsByRole)
    );
  if (allBucketsCanStar) {
    const actionRequires = await loadActionRequires();
    if (actionRequires != null && (await allRequiresResolve(actionRequires))) {
      for (const companyKey of companyKeys) {
        const bucketRoleIds = rolesForCompanyKey(companyKey, roleIds, roleScopesById);
        if (bucketRoleIds.length === 0) continue;
        const ui = ensureBucket(byCompany, companyKey).ui!;
        ui.routes = ['*'];
        ui.menus = ['*'];
        ui.actions = ['*'];
      }
      return byCompany;
    }
  }

  const sqlCatalog = await queryUiResourceCatalog();
  const resources =
    sqlCatalog ||
    ((await MetaUiResource.Search([], {
      fields: ['Id', 'Name', 'Type', 'Requires'],
      limit: 100000,
    })) as UiCatalogRow[]);
  const catalog = resources || [];

  const resourceNameById = new Map<string, string>();
  for (const row of catalog) {
    const id = String(row?.Id ?? '').trim();
    const name = String(row?.Name ?? '').trim();
    if (!id || !name) continue;
    resourceNameById.set(id, name);
  }

  const allResources: UiResourceMeta[] = catalog
    .map(row => ({
      dbId: String(row?.Id ?? '').trim(),
      resourceId: String(row?.Name ?? '').trim(),
      type: String(row?.Type || '')
        .trim()
        .toUpperCase(),
      parentId: '',
      appId: '',
      requires: parseJsonStringArray(row?.Requires),
    }))
    .filter(r => !!r.resourceId && (r.type === 'ROUTE' || r.type === 'MENU' || r.type === 'ACTION'));

  const resourceMetaById = new Map<string, UiResourceMeta>();
  for (const resource of allResources) {
    resourceMetaById.set(resource.resourceId, resource);
  }

  const menuParentById = new Map<string, string>();
  let catalogRelationsReady = false;
  const ensureCatalogRelations = async (): Promise<void> => {
    if (catalogRelationsReady) return;
    catalogRelationsReady = true;
    const relRows =
      sqlCatalog ||
      ((await MetaUiResource.Search([], {
        fields: ['Id', { ParentId: ['Id'] }, { MetaApplicationId: ['Id'] }],
        limit: 100000,
      })) as UiCatalogRow[]);
    const parentDbIdByResourceId = new Map<string, string>();
    const appIdByResourceId = new Map<string, string>();
    for (const row of relRows || []) {
      const id = String(row?.Id ?? '').trim();
      if (!id) continue;
      parentDbIdByResourceId.set(id, normalizeUiResourceId(row?.ParentId));
      appIdByResourceId.set(id, normalizeScopeRefId(row?.MetaApplicationId));
    }
    menuParentById.clear();
    for (const resource of allResources) {
      const parentDbId = parentDbIdByResourceId.get(resource.dbId) || '';
      resource.parentId = parentDbId ? String(resourceNameById.get(parentDbId) || '').trim() : '';
      resource.appId = appIdByResourceId.get(resource.dbId) || '';
      if (resource.type === 'MENU' && resource.parentId) menuParentById.set(resource.resourceId, resource.parentId);
    }
  };

  const actionRequires = allResources.filter(r => r.type === 'ACTION').flatMap(r => r.requires);
  await preloadRequireAccessMeta(actionRequires);

  for (const companyKey of companyKeys) {
    const bucket = ensureBucket(byCompany, companyKey);
    const ui = bucket.ui!;
    const bucketRoleIds = rolesForCompanyKey(companyKey, roleIds, roleScopesById);
    if (bucketRoleIds.length === 0) continue;

    const actionIds = allResources.filter(r => r.type === 'ACTION').map(r => r.resourceId);
    if (bucketHasUiStar(bucketRoleIds, uiByRole)) {
      ui.routes = ['*'];
      ui.menus = ['*'];
      if (
        bucketMethodRowsAreGlobalOnly(bucketRoleIds, packs.methodRowsByRole) &&
        personHasGlobalMethodAllow(bucketRoleIds, packs.methodRowsByRole) &&
        (await allRequiresResolve(actionRequires))
      ) {
        ui.actions = ['*'];
        continue;
      }

      const actionSet = new Set<string>();
      let actionBraked = false;
      for (const actionId of actionIds) {
        const action = resourceMetaById.get(actionId);
        if (!action) continue;
        const manual = await personManualRequiresDecision(bucketRoleIds, action.requires, packs.methodRowsByRole);
        if (manual === 'deny') {
          actionBraked = true;
          continue;
        }
        if (manual === 'allow') {
          actionSet.add(actionId);
          continue;
        }
        actionBraked = true;
      }
      const actionsHidden = actionIds.some(id => !actionSet.has(id));
      ui.actions = !actionsHidden && !actionBraked ? ['*'] : sortStrings(Array.from(actionSet));
      continue;
    }

    await ensureCatalogRelations();

    const routeSet = new Set<string>();
    const menuSet = new Set<string>();
    const actionUiSet = new Set<string>();

    for (const roleId of bucketRoleIds) {
      const uiRows = uiByRole[roleId] || [];
      const packRoute = new Set<string>();
      const packMenu = new Set<string>();
      const packAction = new Set<string>();
      const packDenied = new Set<string>();

      for (const r of allResources) {
        const uiDecision = evaluatePackUiResource(uiRows, { dbId: r.dbId, resourceId: r.resourceId, appId: r.appId });
        if (uiDecision.decision === 'deny') {
          packDenied.add(r.resourceId);
          continue;
        }
        // UI deny-default: a pack lights a resource only after an explicit allow.
        if (uiDecision.decision !== 'allow') continue;
        if (r.type === 'ROUTE') packRoute.add(r.resourceId);
        else if (r.type === 'MENU') packMenu.add(r.resourceId);
        else if (r.type === 'ACTION') packAction.add(r.resourceId);
      }

      for (const menuId of Array.from(packMenu)) {
        let parentId = menuParentById.get(menuId);
        let deniedByAncestor = false;
        const visited = new Set<string>();
        while (parentId && !visited.has(parentId)) {
          visited.add(parentId);
          if (packDenied.has(parentId)) {
            deniedByAncestor = true;
            break;
          }
          parentId = menuParentById.get(parentId);
        }
        if (deniedByAncestor) packMenu.delete(menuId);
      }

      for (const id of packRoute) routeSet.add(id);
      for (const id of packMenu) menuSet.add(id);
      for (const id of packAction) actionUiSet.add(id);
    }

    const actionSet = new Set<string>();
    let actionBraked = false;
    for (const actionId of actionUiSet) {
      const action = resourceMetaById.get(actionId);
      if (!action) continue;
      const manual = await personManualRequiresDecision(bucketRoleIds, action.requires, packs.methodRowsByRole);
      if (manual === 'deny') {
        actionBraked = true;
        continue;
      }
      if (manual === 'allow') {
        actionSet.add(actionId);
        continue;
      }
      actionBraked = true;
    }

    const routeIds = allResources.filter(r => r.type === 'ROUTE').map(r => r.resourceId);
    const menuIds = allResources.filter(r => r.type === 'MENU').map(r => r.resourceId);
    const routesHidden = routeIds.some(id => !routeSet.has(id));
    const menusHidden = menuIds.some(id => !menuSet.has(id));
    const actionsHidden = actionIds.some(id => !actionSet.has(id));
    const starEligible = bucketRoleIds.some(roleId => packHasGlobalUiAllow(uiByRole[roleId] || []));

    // Empty catalog still projects '*' for a global UI allow pack.
    ui.routes = starEligible && !routesHidden ? ['*'] : sortStrings(Array.from(routeSet));
    ui.menus = starEligible && !menusHidden ? ['*'] : sortStrings(Array.from(menuSet));
    ui.actions = starEligible && !actionsHidden && !actionBraked ? ['*'] : sortStrings(Array.from(actionSet));
  }

  return byCompany;
}
