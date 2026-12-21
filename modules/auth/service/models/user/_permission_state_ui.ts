// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createServiceByModel } from '@/core/service/rpc';
import type MetaUiResourceModel from '@/meta/service/models/ui_resource';
import type MetaUiResourceMenuRouteModel from '@/meta/service/models/ui_resource_menu_route';
import type MetaUiResourceRouteActionModel from '@/meta/service/models/ui_resource_route_action';
import RoleUiResource from '../role_ui_resource';
import { normalizeScopeRefId, normalizeUiResourceId, parseJsonStringArray, sortStrings } from './_authz_shared';
import { loadPermissionStateMethodPacks, rolesForCompanyKey, type PackMethodIndex } from './_permission_state_acl';
import {
  evaluatePackManualRequireAllowed,
  evaluatePackRequireAllowed,
  evaluatePersonManualRequireDecision,
  evaluatePersonRequireAllowed,
} from './_method_access';
import { evaluatePackUiResource, groupRowsByRoleId, type MethodAccessRow, type UiGrantRow } from './_pack_eval';

const MetaUiResource = createServiceByModel<typeof MetaUiResourceModel>('meta.MetaUiResource');
const MetaUiResourceMenuRoute = createServiceByModel<typeof MetaUiResourceMenuRouteModel>('meta.MetaUiResourceMenuRoute');
const MetaUiResourceRouteAction = createServiceByModel<typeof MetaUiResourceRouteActionModel>('meta.MetaUiResourceRouteAction');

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

function packHasGlobalMethodAllow(methodRows: MethodAccessRow[]): boolean {
  const modes = (methodRows || [])
    .filter(row => {
      return (
        !normalizeScopeRefId(row.MetaServiceId) &&
        !normalizeScopeRefId(row.MetaModelId) &&
        !normalizeScopeRefId(row.MetaApplicationId)
      );
    })
    .map(row => (row.Allow === true ? 'allow' : 'deny') as 'allow' | 'deny');
  return modes.includes('allow') && !modes.includes('deny');
}

async function packRequiresAllowed(
  roleId: string,
  requires: string[],
  methodRows: MethodAccessRow[],
  uiRows: UiGrantRow[],
  catalog: Array<Partial<MetaUiResourceModel>>
): Promise<boolean> {
  const reqs = (requires || []).map(r => String(r || '').trim()).filter(Boolean);
  if (reqs.length === 0) return true;
  for (const req of reqs) {
    if (!(await evaluatePackRequireAllowed(roleId, req, methodRows, uiRows, catalog))) return false;
  }
  return true;
}

async function packManualRequiresAllowed(requires: string[], methodRows: MethodAccessRow[]): Promise<boolean> {
  const reqs = (requires || []).map(r => String(r || '').trim()).filter(Boolean);
  if (reqs.length === 0) return true;
  for (const req of reqs) {
    if (!(await evaluatePackManualRequireAllowed(req, methodRows))) return false;
  }
  return true;
}

async function personRequiresAllowed(
  roleIds: string[],
  requires: string[],
  methodByRole: Map<string, MethodAccessRow[]>,
  uiByRole: Record<string, UiGrantRow[]>,
  catalog: Array<Partial<MetaUiResourceModel>>
): Promise<boolean> {
  const reqs = (requires || []).map(r => String(r || '').trim()).filter(Boolean);
  if (reqs.length === 0) return true;
  for (const req of reqs) {
    if (!(await evaluatePersonRequireAllowed(roleIds, req, methodByRole, uiByRole, catalog))) return false;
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

  const resources = await MetaUiResource.Search([], {
    fields: ['Id', 'Name', 'Type', 'ParentId', 'MetaApplicationId', 'Requires'],
    limit: 100000,
  });
  const catalog = (resources || []) as Array<Partial<MetaUiResourceModel>>;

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
      parentId: (() => {
        const pid = normalizeUiResourceId(row?.ParentId);
        return pid ? String(resourceNameById.get(pid) || '').trim() : '';
      })(),
      appId: normalizeScopeRefId(row?.MetaApplicationId),
      requires: parseJsonStringArray(row?.Requires),
    }))
    .filter(r => !!r.resourceId && (r.type === 'ROUTE' || r.type === 'MENU' || r.type === 'ACTION'));

  const [menuRouteRows, routeActionRows] = await Promise.all([
    MetaUiResourceMenuRoute.Search([], { fields: ['MenuUiResourceId', 'RouteUiResourceId'], limit: 100000 }),
    MetaUiResourceRouteAction.Search([], { fields: ['RouteUiResourceId', 'ActionUiResourceId'], limit: 100000 }),
  ]);

  const resourceMetaById = new Map<string, UiResourceMeta>();
  for (const resource of allResources) {
    resourceMetaById.set(resource.resourceId, resource);
  }

  const menuParentById = new Map<string, string>();
  for (const r of allResources) {
    if (r.type === 'MENU' && r.parentId) menuParentById.set(r.resourceId, r.parentId);
  }

  const menuIdsByRouteId = new Map<string, Set<string>>();
  for (const row of (menuRouteRows || []) as Array<Partial<MetaUiResourceMenuRouteModel>>) {
    const menuDbId = normalizeUiResourceId(row?.MenuUiResourceId);
    const routeDbId = normalizeUiResourceId(row?.RouteUiResourceId);
    const menuId = menuDbId ? String(resourceNameById.get(menuDbId) || '').trim() : '';
    const routeId = routeDbId ? String(resourceNameById.get(routeDbId) || '').trim() : '';
    if (!menuId || !routeId) continue;
    let menuIds = menuIdsByRouteId.get(routeId);
    if (!menuIds) {
      menuIds = new Set<string>();
      menuIdsByRouteId.set(routeId, menuIds);
    }
    menuIds.add(menuId);
  }

  const routeIdsByActionId = new Map<string, Set<string>>();
  for (const row of (routeActionRows || []) as Array<Partial<MetaUiResourceRouteActionModel>>) {
    const routeDbId = normalizeUiResourceId(row?.RouteUiResourceId);
    const actionDbId = normalizeUiResourceId(row?.ActionUiResourceId);
    const routeId = routeDbId ? String(resourceNameById.get(routeDbId) || '').trim() : '';
    const actionId = actionDbId ? String(resourceNameById.get(actionDbId) || '').trim() : '';
    if (!routeId || !actionId) continue;
    let routeIds = routeIdsByActionId.get(actionId);
    if (!routeIds) {
      routeIds = new Set<string>();
      routeIdsByActionId.set(actionId, routeIds);
    }
    routeIds.add(routeId);
  }

  const companyKeys = Array.from(new Set(['*', ...(enabledCompanyIds || [])]));

  for (const companyKey of companyKeys) {
    const bucket = ensureBucket(byCompany, companyKey);
    const ui = bucket.ui!;
    const bucketRoleIds = rolesForCompanyKey(companyKey, roleIds, roleScopesById);
    if (bucketRoleIds.length === 0) continue;

    const routeSet = new Set<string>();
    const menuSet = new Set<string>();
    const actionUiSet = new Set<string>();
    const explicitActionSet = new Set<string>();

    for (const roleId of bucketRoleIds) {
      const methodRows = packs.methodRowsByRole.get(roleId) || [];
      const uiRows = uiByRole[roleId] || [];
      const packRoute = new Set<string>();
      const packMenu = new Set<string>();
      const packAction = new Set<string>();
      const packExplicitRoute = new Set<string>();
      const packExplicitAction = new Set<string>();
      const packDenied = new Set<string>();

      for (const r of allResources) {
        const uiDecision = evaluatePackUiResource(uiRows, { dbId: r.dbId, resourceId: r.resourceId, appId: r.appId });
        if (uiDecision.decision === 'deny') {
          packDenied.add(r.resourceId);
          continue;
        }
        const allowedByExplicit = uiDecision.decision === 'allow';
        // Explicit UI allow already decides the pack; Requires only lights undecided resources.
        const allowedByRequires = allowedByExplicit
          ? false
          : r.type === 'ACTION'
            ? await packManualRequiresAllowed(r.requires, methodRows)
            : await packRequiresAllowed(roleId, r.requires, methodRows, uiRows, catalog);
        if (!allowedByExplicit && !allowedByRequires) continue;
        if (r.type === 'ROUTE') {
          packRoute.add(r.resourceId);
          if (allowedByExplicit) packExplicitRoute.add(r.resourceId);
        } else if (r.type === 'MENU') packMenu.add(r.resourceId);
        else if (r.type === 'ACTION') {
          packAction.add(r.resourceId);
          if (allowedByExplicit) packExplicitAction.add(r.resourceId);
        }
      }

      for (const actionId of packExplicitAction) {
        for (const routeId of routeIdsByActionId.get(actionId) ?? []) {
          const route = resourceMetaById.get(routeId);
          if (!route || route.type !== 'ROUTE' || packDenied.has(routeId)) continue;
          packRoute.add(routeId);
          packExplicitRoute.add(routeId);
        }
      }

      for (const routeId of packExplicitRoute) {
        for (const menuId of menuIdsByRouteId.get(routeId) ?? []) {
          const menu = resourceMetaById.get(menuId);
          if (!menu || packDenied.has(menuId)) continue;
          packMenu.add(menuId);
        }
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

      const pending = Array.from(packMenu);
      while (pending.length > 0) {
        const cur = pending.pop()!;
        const parentId = menuParentById.get(cur);
        if (!parentId) continue;
        if (packMenu.has(parentId)) continue;
        if (packDenied.has(parentId)) {
          packMenu.delete(cur);
          continue;
        }
        packMenu.add(parentId);
        pending.push(parentId);
      }

      for (const id of packRoute) routeSet.add(id);
      for (const id of packMenu) menuSet.add(id);
      for (const id of packAction) actionUiSet.add(id);
      for (const id of packExplicitAction) explicitActionSet.add(id);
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
      const methodOk = await personRequiresAllowed(
        bucketRoleIds,
        action.requires,
        packs.methodRowsByRole,
        uiByRole,
        catalog
      );
      // Explicit UI allow still derives Method for ACTION when no pack has a manual row.
      if (!methodOk && !explicitActionSet.has(actionId)) {
        actionBraked = true;
        continue;
      }
      actionSet.add(actionId);
    }

    const routeIds = allResources.filter(r => r.type === 'ROUTE').map(r => r.resourceId);
    const menuIds = allResources.filter(r => r.type === 'MENU').map(r => r.resourceId);
    const actionIds = allResources.filter(r => r.type === 'ACTION').map(r => r.resourceId);
    const routesHidden = routeIds.some(id => !routeSet.has(id));
    const menusHidden = menuIds.some(id => !menuSet.has(id));
    const actionsHidden = actionIds.some(id => !actionSet.has(id));
    const starEligible = bucketRoleIds.some(
      roleId => packHasGlobalUiAllow(uiByRole[roleId] || []) || packHasGlobalMethodAllow(packs.methodRowsByRole.get(roleId) || [])
    );

    // Empty catalog still projects '*' for a global UI/Method allow pack.
    ui.routes = starEligible && !routesHidden ? ['*'] : sortStrings(Array.from(routeSet));
    ui.menus = starEligible && !menusHidden ? ['*'] : sortStrings(Array.from(menuSet));
    ui.actions = starEligible && !actionsHidden && !actionBraked ? ['*'] : sortStrings(Array.from(actionSet));
  }

  return byCompany;
}
