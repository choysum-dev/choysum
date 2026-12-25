// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Synthetic catalog for Role Form UI Permissions: one root, a Global node
 * for the global grant with application-scope children, then the ParentId menu forest.
 * ROUTE / ACTION joins stay off the tree and feed the right-hand switch pane.
 */

import { refId } from './role_data_rules_catalog';

export type RoleUiAccessResourceType = 'MENU' | 'ROUTE' | 'ACTION';

/** Selectable catalog node that drives the right-hand switch pane. */
export type RoleUiAccessLeaf =
  | { scope: 'global' }
  | { scope: 'application'; applicationId: string }
  | { scope: 'menu'; resourceId: string }
  | { scope: 'ungrouped-route'; resourceId: string };

/** Exclusive RoleUiResource write target for a two-state switch. */
export type RoleUiAccessGrantTarget =
  | { scope: 'global' }
  | { scope: 'application'; applicationId: string }
  | { scope: 'resource'; resourceId: string };

export type RoleUiAccessNodeIcon = 'global' | 'application' | 'menu' | 'route' | 'folder';

export type RoleUiAccessNode = {
  __id: string;
  __label: string;
  __leafKnown: boolean;
  __icon?: RoleUiAccessNodeIcon;
  children?: RoleUiAccessNode[];
  leaf?: RoleUiAccessLeaf;
  /** MetaUiResource row for TitleText / Requires on menu and ungrouped-route leaves. */
  resource?: Record<string, any>;
  /** ROUTE ids shown on this node's right pane (menu pages or the ungrouped route). */
  paneRouteIds?: string[];
  /** Unique ACTION ids shown on this node's right pane. */
  paneActionIds?: string[];
};

export type RoleUiAccessCatalogLabels = {
  catalog: string;
  global: string;
  ungroupedRoutes: string;
};

export type RoleUiAccessApplication = {
  Id?: unknown;
  Name?: unknown;
};

export type RoleUiAccessModule = {
  Name?: unknown;
  Category?: unknown;
};

export type RoleUiAccessResource = {
  Id?: unknown;
  Name?: unknown;
  Title?: unknown;
  TitleText?: unknown;
  Type?: unknown;
  ParentId?: unknown;
  ParentPath?: unknown;
  Sequence?: unknown;
  Requires?: unknown;
  UiPath?: unknown;
  MetaApplicationId?: unknown;
};

export type RoleUiAccessMenuRoute = {
  MenuUiResourceId?: unknown;
  RouteUiResourceId?: unknown;
};

export type RoleUiAccessRouteAction = {
  RouteUiResourceId?: unknown;
  ActionUiResourceId?: unknown;
};

/** Join indexes used by the menu tree and the right-hand page/action groups. */
export type RoleUiAccessIndex = {
  resourcesById: Map<string, RoleUiAccessResource>;
  menuIdByRouteId: Map<string, string[]>;
  exactRouteIdsByMenuId: Map<string, string[]>;
  actionIdsByRouteId: Map<string, string[]>;
  routeIdsByActionId: Map<string, string[]>;
};

function resourceTypeOf(value: unknown): RoleUiAccessResourceType | '' {
  const t = String(value || '')
    .trim()
    .toUpperCase();
  if (t === 'MENU' || t === 'ROUTE' || t === 'ACTION') return t;
  return '';
}

function titleTextSrc(row: RoleUiAccessResource | undefined): string {
  const raw = row?.TitleText;
  if (!raw || typeof raw !== 'object') return '';
  return String((raw as { src?: unknown }).src ?? '').trim();
}

function resourceLabel(row: RoleUiAccessResource): string {
  const title = String(row?.Title ?? '').trim();
  if (title) return title;
  const src = titleTextSrc(row);
  if (src) return src;
  const name = String(row?.Name ?? '').trim();
  if (name) return name;
  return refId(row?.Id) || '';
}

function pathSegments(path: string): string[] {
  const normalized = normalizeRoleUiAccessPath(path);
  if (!normalized || normalized === '/') return [];
  return normalized.slice(1).split('/').filter(Boolean);
}

function isPathParam(segment: string): boolean {
  return segment.startsWith(':') && segment.length > 1;
}

/**
 * True when a route is the menu page or a child page of that menu.
 * `:param` segments match one concrete segment so shared create/detail
 * routes attach to every per-application menu with the same prefix.
 */
export function routePathBelongsToMenu(menuPathRaw: unknown, routePathRaw: unknown): boolean {
  const menuPath = normalizeRoleUiAccessPath(menuPathRaw);
  const routePath = normalizeRoleUiAccessPath(routePathRaw);
  if (!menuPath || menuPath === '/' || !routePath) return false;
  if (routePath === menuPath || routePath.startsWith(`${menuPath}/`)) return true;

  const menuSegs = pathSegments(menuPath);
  const routeSegs = pathSegments(routePath);
  if (!menuSegs.length || routeSegs.length < menuSegs.length) return false;
  for (let i = 0; i < menuSegs.length; i++) {
    const menuSeg = menuSegs[i] || '';
    const routeSeg = routeSegs[i] || '';
    if (menuSeg === routeSeg) continue;
    if (isPathParam(routeSeg) || isPathParam(menuSeg)) continue;
    return false;
  }
  return true;
}

/** Application id encoded in settings_app menu names, if any. */
export function settingsAppNameFromMenu(name: unknown): string {
  const id = String(name ?? '').trim();
  const hosted = /^web\.menu\.settings_app_(.+)$/.exec(id);
  if (hosted?.[1]) return hosted[1];
  const owned = /^([a-z][a-z0-9_]*)\.menu\.settings_app$/.exec(id);
  return owned?.[1] || '';
}

/**
 * Product name for an application: root menu title, then module category, then id.
 */
export function applicationProductLabel(
  appName: unknown,
  modules: RoleUiAccessModule[] | undefined,
  resources: RoleUiAccessResource[] | undefined,
): string {
  const name = String(appName ?? '').trim();
  if (!name) return '';
  const rootName = `${name}.menu.root`;
  for (const row of resources || []) {
    if (resourceTypeOf(row?.Type) !== 'MENU') continue;
    if (String(row?.Name ?? '').trim() !== rootName) continue;
    const label = resourceLabel(row);
    if (label && label !== rootName) return label;
  }
  for (const mod of modules || []) {
    if (String(mod?.Name ?? '').trim() !== name) continue;
    const category = String(mod?.Category ?? '').trim();
    if (category) return category;
  }
  return name;
}

function sequenceOf(row: RoleUiAccessResource | undefined): number {
  const n = Number(row?.Sequence);
  return Number.isFinite(n) ? n : 0;
}

function sortBySequenceThenLabel(
  a: { sequence: number; label: string; id: string },
  b: { sequence: number; label: string; id: string },
): number {
  if (a.sequence !== b.sequence) return a.sequence - b.sequence;
  return a.label.localeCompare(b.label) || a.id.localeCompare(b.id);
}

/** Match extractor normalizeUiPath: leading slash, no trailing slash. */
export function normalizeRoleUiAccessPath(raw: unknown): string {
  let v = String(raw ?? '').trim();
  if (!v) return '';
  if (!v.startsWith('/')) v = `/${v}`;
  v = v.replace(/\/+$/, '');
  return v || '/';
}

function sortResourceIds(index: RoleUiAccessIndex, ids: string[]): string[] {
  return [...ids].sort((a, b) => {
    const ra = index.resourcesById.get(a);
    const rb = index.resourcesById.get(b);
    return sortBySequenceThenLabel(
      { sequence: sequenceOf(ra), label: resourceLabel(ra || {}), id: a },
      { sequence: sequenceOf(rb), label: resourceLabel(rb || {}), id: b },
    );
  });
}

function uniquePreserve(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Build join indexes for persisted MENU → ROUTE links and ROUTE → ACTION.
 */
export function buildRoleUiAccessIndex(
  resources: RoleUiAccessResource[],
  menuRoutes: RoleUiAccessMenuRoute[],
  routeActions: RoleUiAccessRouteAction[],
): RoleUiAccessIndex {
  const resourcesById = new Map<string, RoleUiAccessResource>();
  for (const row of resources || []) {
    const id = refId(row?.Id);
    if (!id) continue;
    resourcesById.set(id, row);
  }

  const menuIdByRouteId = new Map<string, string[]>();
  const exactRouteIdsByMenuId = new Map<string, string[]>();
  for (const link of menuRoutes || []) {
    const menuId = refId(link?.MenuUiResourceId);
    const routeId = refId(link?.RouteUiResourceId);
    if (!menuId || !routeId || !resourcesById.has(routeId)) continue;
    if (resourceTypeOf(resourcesById.get(routeId)?.Type) !== 'ROUTE') continue;
    if (resourceTypeOf(resourcesById.get(menuId)?.Type) !== 'MENU') continue;
    pushUniqueId(menuIdByRouteId, routeId, menuId);
    pushUniqueId(exactRouteIdsByMenuId, menuId, routeId);
  }

  const actionIdsByRouteId = new Map<string, string[]>();
  const routeIdsByActionId = new Map<string, string[]>();
  for (const link of routeActions || []) {
    const routeId = refId(link?.RouteUiResourceId);
    const actionId = refId(link?.ActionUiResourceId);
    if (!routeId || !actionId) continue;
    if (resourcesById.has(actionId) && resourceTypeOf(resourcesById.get(actionId)?.Type) !== 'ACTION') {
      continue;
    }
    const actions = actionIdsByRouteId.get(routeId) || [];
    if (!actions.includes(actionId)) actions.push(actionId);
    actionIdsByRouteId.set(routeId, actions);
    const routes = routeIdsByActionId.get(actionId) || [];
    if (!routes.includes(routeId)) routes.push(routeId);
    routeIdsByActionId.set(actionId, routes);
  }

  return { resourcesById, menuIdByRouteId, exactRouteIdsByMenuId, actionIdsByRouteId, routeIdsByActionId };
}

/**
 * Routes for a MENU: persisted menu_route links only.
 * Prefix grouping is materialized at catalog sync; a route may belong to many menus.
 */
export function pagesForMenu(index: RoleUiAccessIndex, menuId: string): string[] {
  const id = String(menuId || '').trim();
  if (!id) return [];
  const menu = index.resourcesById.get(id);
  if (menu && resourceTypeOf(menu.Type) !== 'MENU') return [];
  return sortResourceIds(index, [...(index.exactRouteIdsByMenuId.get(id) || [])]);
}

/** Unique ACTION ids declared on the given routes, stable by sequence then label. */
export function actionsForRoutes(index: RoleUiAccessIndex, routeIds: string[]): string[] {
  const ids: string[] = [];
  for (const routeId of routeIds || []) {
    ids.push(...(index.actionIdsByRouteId.get(routeId) || []));
  }
  return sortResourceIds(index, uniquePreserve(ids));
}

/**
 * ROUTE ids that have no persisted menu_route owner.
 */
export function ungroupedRoutes(index: RoleUiAccessIndex): string[] {
  const leftover: string[] = [];
  for (const [id, row] of index.resourcesById) {
    if (resourceTypeOf(row?.Type) !== 'ROUTE') continue;
    if ((index.menuIdByRouteId.get(id) || []).length) continue;
    leftover.push(id);
  }
  return sortResourceIds(index, leftover);
}

function paneForMenu(index: RoleUiAccessIndex, menuId: string): {
  paneRouteIds: string[];
  paneActionIds: string[];
} {
  const paneRouteIds = pagesForMenu(index, menuId);
  return { paneRouteIds, paneActionIds: actionsForRoutes(index, paneRouteIds) };
}

function paneForRoute(index: RoleUiAccessIndex, routeId: string): {
  paneRouteIds: string[];
  paneActionIds: string[];
} {
  return {
    paneRouteIds: [routeId],
    paneActionIds: actionsForRoutes(index, [routeId]),
  };
}

/** Merge titled resource rows onto an existing index without dropping joins. */
export function mergeRoleUiAccessResources(
  index: RoleUiAccessIndex,
  rows: RoleUiAccessResource[] | null | undefined,
): RoleUiAccessIndex {
  const resourcesById = new Map(index.resourcesById);
  for (const row of rows || []) {
    const id = refId(row?.Id);
    if (!id) continue;
    const prev = resourcesById.get(id);
    resourcesById.set(id, prev ? { ...prev, ...row, Id: id } : row);
  }
  return { ...index, resourcesById };
}

function pushUniqueId(map: Map<string, string[]>, key: string, value: string): void {
  if (!key || !value) return;
  const list = map.get(key) || [];
  if (!list.includes(value)) list.push(value);
  map.set(key, list);
}

/** Merge menu_route / route_action slices without requiring every endpoint in resourcesById. */
export function mergeRoleUiAccessJoins(
  index: RoleUiAccessIndex,
  menuRoutes?: RoleUiAccessMenuRoute[] | null,
  routeActions?: RoleUiAccessRouteAction[] | null,
): RoleUiAccessIndex {
  const menuIdByRouteId = new Map(
    [...index.menuIdByRouteId.entries()].map(([routeId, menuIds]) => [routeId, menuIds.slice()]),
  );
  const exactRouteIdsByMenuId = new Map(
    [...index.exactRouteIdsByMenuId.entries()].map(([menuId, routeIds]) => [menuId, routeIds.slice()]),
  );
  for (const link of menuRoutes || []) {
    const menuId = refId(link?.MenuUiResourceId);
    const routeId = refId(link?.RouteUiResourceId);
    if (!menuId || !routeId) continue;
    pushUniqueId(menuIdByRouteId, routeId, menuId);
    pushUniqueId(exactRouteIdsByMenuId, menuId, routeId);
  }

  const actionIdsByRouteId = new Map(
    [...index.actionIdsByRouteId.entries()].map(([routeId, actionIds]) => [routeId, actionIds.slice()]),
  );
  const routeIdsByActionId = new Map(
    [...index.routeIdsByActionId.entries()].map(([actionId, routeIds]) => [actionId, routeIds.slice()]),
  );
  for (const link of routeActions || []) {
    const routeId = refId(link?.RouteUiResourceId);
    const actionId = refId(link?.ActionUiResourceId);
    if (!routeId || !actionId) continue;
    pushUniqueId(actionIdsByRouteId, routeId, actionId);
    pushUniqueId(routeIdsByActionId, actionId, routeId);
  }

  return {
    ...index,
    menuIdByRouteId,
    exactRouteIdsByMenuId,
    actionIdsByRouteId,
    routeIdsByActionId,
  };
}

function ancestorMenuIds(row: RoleUiAccessResource | undefined, fallbackId: string): string[] {
  const path = String(row?.ParentPath ?? '')
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean);
  if (path.length) return path;
  const id = refId(row?.Id) || fallbackId;
  return id ? [id] : [];
}

function ownerNodeKeysForResource(index: RoleUiAccessIndex, resourceId: string): string[] {
  const id = String(resourceId || '').trim();
  if (!id) return [];
  const row = index.resourcesById.get(id);
  const type = resourceTypeOf(row?.Type);
  if (type === 'MENU') {
    return ancestorMenuIds(row, id).map((menuId) => `resource:${menuId}`);
  }
  if (type === 'ROUTE') {
    const menuIds = index.menuIdByRouteId.get(id) || [];
    if (!menuIds.length) return ['ungrouped-routes', `resource:${id}`];
    const keys: string[] = [];
    for (const menuId of menuIds) {
      keys.push(
        ...ancestorMenuIds(index.resourcesById.get(menuId), menuId).map((ancestorId) => `resource:${ancestorId}`),
      );
    }
    return uniquePreserve(keys);
  }
  if (type === 'ACTION') {
    const keys: string[] = [];
    for (const routeId of index.routeIdsByActionId?.get(id) || []) {
      keys.push(...ownerNodeKeysForResource(index, routeId));
    }
    return uniquePreserve(keys);
  }
  return [];
}

/**
 * Count draft UiResources rows for a lazy tree node.
 * Resource grants roll up MENU ParentPath so unexpanded ancestors stay accurate.
 */
export function countRoleUiAccessGrantForNode(
  node: RoleUiAccessNode | null | undefined,
  rows: Array<Record<string, any>> | null | undefined,
  index: RoleUiAccessIndex,
): number {
  if (!node) return 0;
  const leaf = parseRoleUiAccessLeaf(node);
  if (leaf?.scope === 'global') {
    return (rows || []).filter((row) => !refId(row?.MetaUiResourceId)).length;
  }
  if (leaf?.scope === 'application') {
    return (rows || []).filter((row) => matchesRoleUiAccessRow(row, leaf)).length;
  }
  if (node.__id === 'catalog') {
    let total = 0;
    for (const row of rows || []) {
      const resourceId = refId(row?.MetaUiResourceId);
      if (!resourceId) {
        total += 1;
        continue;
      }
      if (ownerNodeKeysForResource(index, resourceId).length) total += 1;
    }
    return total;
  }
  if (leaf?.scope === 'ungrouped-route') {
    const actionIds = index.actionIdsByRouteId?.get(leaf.resourceId) || node.paneActionIds || [];
    return countRowsForResourceIds(rows, [leaf.resourceId, ...actionIds]);
  }

  let total = 0;
  for (const row of rows || []) {
    const resourceId = refId(row?.MetaUiResourceId);
    if (!resourceId) continue;
    if (ownerNodeKeysForResource(index, resourceId).includes(node.__id)) total += 1;
  }
  return total;
}

function childMenuIdsByParent(index: RoleUiAccessIndex): Map<string, string[]> {
  const childMenusByParent = new Map<string, string[]>();
  for (const [id, row] of index.resourcesById) {
    if (resourceTypeOf(row?.Type) !== 'MENU') continue;
    const parentId = refId(row?.ParentId);
    if (!parentId) continue;
    const list = childMenusByParent.get(parentId) || [];
    list.push(id);
    childMenusByParent.set(parentId, list);
  }
  return childMenusByParent;
}

function rootMenuIds(index: RoleUiAccessIndex): string[] {
  const ids: string[] = [];
  for (const [id, row] of index.resourcesById) {
    if (resourceTypeOf(row?.Type) !== 'MENU') continue;
    if (refId(row?.ParentId)) continue;
    ids.push(id);
  }
  return sortResourceIds(index, ids);
}

function menuHasChildMenus(index: RoleUiAccessIndex, menuId: string): boolean {
  return (childMenuIdsByParent(index).get(menuId) || []).length > 0;
}

/** Menu id plus descendant menus and each of those menus' pane routes and actions. */
export function resourceIdsForMenuSubtree(index: RoleUiAccessIndex, menuId: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const childMenus = childMenuIdsByParent(index);
  const stack = [String(menuId || '').trim()].filter(Boolean);
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    const pane = paneForMenu(index, id);
    ids.push(...pane.paneRouteIds, ...pane.paneActionIds);
    stack.push(...(childMenus.get(id) || []));
  }
  return uniquePreserve(ids);
}

function applicationChildren(
  applications: RoleUiAccessApplication[],
): RoleUiAccessNode[] {
  return (applications || [])
    .map((row) => ({
      id: refId(row?.Id),
      name: String(row?.Name ?? '').trim(),
    }))
    .filter((row) => row.id)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map((app) => ({
      __id: `app:${app.id}`,
      __label: app.name || app.id,
      __leafKnown: true,
      leaf: { scope: 'application' as const, applicationId: app.id },
    }));
}

function menuNodeFromIndex(index: RoleUiAccessIndex, id: string, children?: RoleUiAccessNode[]): RoleUiAccessNode | null {
  const row = index.resourcesById.get(id);
  if (!row || resourceTypeOf(row.Type) !== 'MENU') return null;
  const hasChildren = children ? children.length > 0 : menuHasChildMenus(index, id);
  const pane = paneForMenu(index, id);
  const node: RoleUiAccessNode = {
    __id: `resource:${id}`,
    __label: resourceLabel(row) || id,
    __leafKnown: !hasChildren,
    __icon: 'menu',
    leaf: { scope: 'menu', resourceId: id },
    resource: row as Record<string, any>,
    paneRouteIds: pane.paneRouteIds,
    paneActionIds: pane.paneActionIds,
  };
  if (children?.length) node.children = children;
  return node;
}

function ungroupedRouteNode(index: RoleUiAccessIndex, routeId: string): RoleUiAccessNode {
  const row = index.resourcesById.get(routeId);
  const pane = paneForRoute(index, routeId);
  return {
    __id: `resource:${routeId}`,
    __label: resourceLabel(row || {}) || routeId,
    __leafKnown: true,
    __icon: 'route',
    leaf: { scope: 'ungrouped-route', resourceId: routeId },
    resource: (row || { Id: routeId }) as Record<string, any>,
    paneRouteIds: pane.paneRouteIds,
    paneActionIds: pane.paneActionIds,
  };
}

/**
 * First-level UI Permissions tree: Global, titled root menus, and an
 * ungrouped-route folder. Child menus and leftover route titles stay unloaded.
 */
export function buildRoleUiAccessLazyCatalog(
  applications: RoleUiAccessApplication[],
  index: RoleUiAccessIndex,
  labels: RoleUiAccessCatalogLabels,
): RoleUiAccessNode[] {
  const appChildren = applicationChildren(applications);
  const children: RoleUiAccessNode[] = [
    {
      __id: 'global',
      __label: labels.global,
      __leafKnown: appChildren.length === 0,
      leaf: { scope: 'global' },
      children: appChildren.length ? appChildren : undefined,
    },
  ];

  for (const id of rootMenuIds(index)) {
    const node = menuNodeFromIndex(index, id);
    if (node) children.push(node);
  }

  children.push({
    __id: 'ungrouped-routes',
    __label: labels.ungroupedRoutes,
    __leafKnown: false,
    __icon: 'folder',
  });

  return [
    {
      __id: 'catalog',
      __label: labels.catalog,
      __leafKnown: false,
      children,
    },
  ];
}

/** Direct child MENU nodes for a parent; grandchild menus stay unloaded. */
export function buildRoleUiAccessMenuChildren(
  index: RoleUiAccessIndex,
  parentId: string,
): RoleUiAccessNode[] {
  const childIds = sortResourceIds(index, childMenuIdsByParent(index).get(String(parentId || '').trim()) || []);
  return childIds
    .map((id) => menuNodeFromIndex(index, id))
    .filter((node): node is RoleUiAccessNode => node != null);
}

/** Ungrouped ROUTE leaves after their titles have been merged into the index. */
export function buildRoleUiAccessUngroupedChildren(index: RoleUiAccessIndex): RoleUiAccessNode[] {
  return ungroupedRoutes(index).map((routeId) => ungroupedRouteNode(index, routeId));
}

/**
 * Build one UI Permissions root: Global (global grant + apps), MENU ParentId
 * forest, then ungrouped routes that no menu claims.
 */
export function buildRoleUiAccessCatalog(
  applications: RoleUiAccessApplication[],
  resources: RoleUiAccessResource[],
  menuRoutes: RoleUiAccessMenuRoute[],
  routeActions: RoleUiAccessRouteAction[],
  labels: RoleUiAccessCatalogLabels,
): RoleUiAccessNode[] {
  const index = buildRoleUiAccessIndex(resources || [], menuRoutes || [], routeActions || []);
  const apps = (applications || [])
    .map((row) => ({
      id: refId(row?.Id),
      name: String(row?.Name ?? '').trim(),
    }))
    .filter((row) => row.id)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  const appChildren = apps.map((app) => ({
    __id: `app:${app.id}`,
    __label: app.name || app.id,
    __leafKnown: true,
    leaf: { scope: 'application' as const, applicationId: app.id },
  }));

  const children: RoleUiAccessNode[] = [
    {
      __id: 'global',
      __label: labels.global,
      __leafKnown: appChildren.length === 0,
      leaf: { scope: 'global' },
      children: appChildren.length ? appChildren : undefined,
    },
  ];

  children.push(...buildMenuForest(index));

  const leftover = ungroupedRoutes(index);
  if (leftover.length) {
    children.push({
      __id: 'ungrouped-routes',
      __label: labels.ungroupedRoutes,
      __leafKnown: false,
      __icon: 'folder',
      children: leftover.map((routeId) => {
        const row = index.resourcesById.get(routeId);
        const pane = paneForRoute(index, routeId);
        return {
          __id: `resource:${routeId}`,
          __label: resourceLabel(row || {}) || routeId,
          __leafKnown: true,
          __icon: 'route' as const,
          leaf: { scope: 'ungrouped-route' as const, resourceId: routeId },
          resource: (row || { Id: routeId }) as Record<string, any>,
          paneRouteIds: pane.paneRouteIds,
          paneActionIds: pane.paneActionIds,
        };
      }),
    });
  }

  return [
    {
      __id: 'catalog',
      __label: labels.catalog,
      __leafKnown: false,
      children,
    },
  ];
}

/** ParentId MENU forest; routes and actions stay on the node pane ids. */
function buildMenuForest(index: RoleUiAccessIndex): RoleUiAccessNode[] {
  const childMenusByParent = new Map<string, string[]>();
  const rootMenuIds: string[] = [];
  for (const [id, row] of index.resourcesById) {
    if (resourceTypeOf(row?.Type) !== 'MENU') continue;
    const parentId = refId(row?.ParentId);
    if (!parentId) {
      rootMenuIds.push(id);
      continue;
    }
    const list = childMenusByParent.get(parentId) || [];
    list.push(id);
    childMenusByParent.set(parentId, list);
  }

  function buildMenuNode(id: string): RoleUiAccessNode | null {
    const row = index.resourcesById.get(id);
    if (!row || resourceTypeOf(row.Type) !== 'MENU') return null;
    const childIds = sortResourceIds(index, childMenusByParent.get(id) || []);
    const children = childIds
      .map((childId) => buildMenuNode(childId))
      .filter((node): node is RoleUiAccessNode => node != null);
    const pane = paneForMenu(index, id);
    return {
      __id: `resource:${id}`,
      __label: resourceLabel(row) || id,
      __leafKnown: children.length === 0,
      __icon: 'menu',
      children: children.length ? children : undefined,
      leaf: { scope: 'menu', resourceId: id },
      resource: row as Record<string, any>,
      paneRouteIds: pane.paneRouteIds,
      paneActionIds: pane.paneActionIds,
    };
  }

  return sortResourceIds(index, rootMenuIds)
    .map((id) => buildMenuNode(id))
    .filter((node): node is RoleUiAccessNode => node != null);
}

/** Read a selectable leaf from a tree node (or null for catalog / folders). */
export function parseRoleUiAccessLeaf(node: unknown): RoleUiAccessLeaf | null {
  if (!node || typeof node !== 'object') return null;
  const leaf = (node as RoleUiAccessNode).leaf;
  if (!leaf || typeof leaf !== 'object') return null;
  if (leaf.scope === 'global') return { scope: 'global' };
  if (leaf.scope === 'application') {
    const applicationId = String(leaf.applicationId || '').trim();
    if (!applicationId) return null;
    return { scope: 'application', applicationId };
  }
  if (leaf.scope === 'menu' || leaf.scope === 'ungrouped-route') {
    const resourceId = String(leaf.resourceId || '').trim();
    if (!resourceId) return null;
    return { scope: leaf.scope, resourceId };
  }
  return null;
}

/** Map a selectable leaf onto the exclusive UiResources write target. */
export function grantTargetForLeaf(leaf: RoleUiAccessLeaf | null): RoleUiAccessGrantTarget | null {
  if (!leaf) return null;
  if (leaf.scope === 'global') return { scope: 'global' };
  if (leaf.scope === 'application') return { scope: 'application', applicationId: leaf.applicationId };
  return { scope: 'resource', resourceId: leaf.resourceId };
}

/**
 * Whether a UiResources row belongs to the given grant target.
 * Global / application / resource scopes are exclusive.
 */
export function matchesRoleUiAccessRow(
  row: Record<string, any> | null | undefined,
  target: RoleUiAccessGrantTarget | RoleUiAccessLeaf | null,
): boolean {
  if (!target) return false;
  const applicationId = refId(row?.MetaApplicationId);
  const resourceId = refId(row?.MetaUiResourceId);
  if (target.scope === 'global') return !applicationId && !resourceId;
  if (target.scope === 'application') {
    return applicationId === target.applicationId && !resourceId;
  }
  const wantId =
    target.scope === 'resource' ? target.resourceId : 'resourceId' in target ? target.resourceId : '';
  return !!wantId && resourceId === wantId;
}

/** First matching UiResources row for a grant target, if any. */
export function findRoleUiAccessRow(
  rows: Array<Record<string, any>> | null | undefined,
  target: RoleUiAccessGrantTarget | null,
): Record<string, any> | null {
  if (!target) return null;
  for (const row of rows || []) {
    if (matchesRoleUiAccessRow(row, target)) return row;
  }
  return null;
}

/** Two-state switch is on only when this scope has an explicit Allow row. */
export function isRoleUiAccessSwitchOn(
  rows: Array<Record<string, any>> | null | undefined,
  target: RoleUiAccessGrantTarget | null,
): boolean {
  const row = findRoleUiAccessRow(rows, target);
  return !!row && row.Allow !== false;
}

/** Ledger deny still sitting on this scope; the Role form switch stays off. */
export function isRoleUiAccessDenied(
  rows: Array<Record<string, any>> | null | undefined,
  target: RoleUiAccessGrantTarget | null,
): boolean {
  const row = findRoleUiAccessRow(rows, target);
  return !!row && row.Allow === false;
}

/**
 * Prefill a new UiResources row for the current grant target.
 * Application and resource scopes stay exclusive: only the matching id is set.
 */
export function defaultRoleUiAccessRecord(
  target: RoleUiAccessGrantTarget | RoleUiAccessLeaf | null,
  extras?: Record<string, any>,
): Record<string, any> {
  const row: Record<string, any> = {
    Allow: true,
    MetaApplicationId: null,
    MetaUiResourceId: null,
    ...(extras || {}),
  };
  if (!target) return row;
  if (target.scope === 'application' && target.applicationId) {
    row.MetaApplicationId = target.applicationId;
  }
  if (target.scope === 'resource' && target.resourceId) {
    row.MetaUiResourceId = target.resourceId;
  }
  if ((target.scope === 'menu' || target.scope === 'ungrouped-route') && target.resourceId) {
    row.MetaUiResourceId = target.resourceId;
  }
  return row;
}

/**
 * Apply a two-state switch: on upserts Allow=true; off deletes the scope row.
 * Existing Allow=false becomes Allow=true when turned on, then deletes when turned off.
 */
export function applyRoleUiAccessSwitch(
  rows: Array<Record<string, any>> | null | undefined,
  target: RoleUiAccessGrantTarget | null,
  on: boolean,
): Array<Record<string, any>> {
  const current = Array.isArray(rows) ? rows.slice() : [];
  if (!target) return current;
  const index = current.findIndex((row) => matchesRoleUiAccessRow(row, target));
  if (on) {
    if (index >= 0) {
      current[index] = { ...current[index], Allow: true };
      return current;
    }
    current.push(defaultRoleUiAccessRecord(target));
    return current;
  }
  if (index < 0) return current;
  current.splice(index, 1);
  return current;
}

function countRowsForResourceIds(
  rows: Array<Record<string, any>> | null | undefined,
  resourceIds: string[],
): number {
  const want = new Set(resourceIds.filter(Boolean));
  if (!want.size) return 0;
  let n = 0;
  for (const row of rows || []) {
    const id = refId(row?.MetaUiResourceId);
    if (id && want.has(id)) n += 1;
  }
  return n;
}

/**
 * Count UiResources rows for a node.
 * MENU nodes include their own row, right-pane route/action rows, and descendant menus.
 * Ungrouped-route leaves count the route plus its actions. Folders roll up children.
 */
export function countRoleUiAccessForNode(
  node: RoleUiAccessNode | null | undefined,
  rows: Array<Record<string, any>> | null | undefined,
  index?: RoleUiAccessIndex,
): number {
  if (!node) return 0;
  const leaf = parseRoleUiAccessLeaf(node);
  if (index && leaf?.scope === 'menu') {
    return countRowsForResourceIds(rows, resourceIdsForMenuSubtree(index, leaf.resourceId));
  }
  if (index && leaf?.scope === 'ungrouped-route') {
    const pane = paneForRoute(index, leaf.resourceId);
    return countRowsForResourceIds(rows, [leaf.resourceId, ...pane.paneActionIds]);
  }
  if (index && node.__id === 'ungrouped-routes') {
    let total = 0;
    for (const routeId of ungroupedRoutes(index)) {
      total += countRoleUiAccessForNode(
        { __id: `resource:${routeId}`, __label: '', __leafKnown: true, leaf: { scope: 'ungrouped-route', resourceId: routeId } },
        rows,
        index,
      );
    }
    return total;
  }
  let total = 0;
  if (leaf?.scope === 'global' || leaf?.scope === 'application') {
    total += (rows || []).filter((row) => matchesRoleUiAccessRow(row, leaf)).length;
  } else if (leaf?.scope === 'menu' || leaf?.scope === 'ungrouped-route') {
    const ids = [leaf.resourceId, ...(node.paneRouteIds || []), ...(node.paneActionIds || [])];
    total += countRowsForResourceIds(rows, ids);
  }
  for (const child of node.children || []) {
    total += countRoleUiAccessForNode(child, rows, index);
  }
  return total;
}

/**
 * Wildcard Allow covering a resource that has no explicit row of its own.
 * Resource-layer deny is reported separately via isRoleUiAccessDenied.
 */
export function roleUiAccessWildcardCover(
  rows: Array<Record<string, any>> | null | undefined,
  resource: { resourceId: string; applicationId?: string } | null,
): 'global' | 'application' | null {
  if (!resource?.resourceId) return null;
  if (findRoleUiAccessRow(rows, { scope: 'resource', resourceId: resource.resourceId })) return null;
  const appId = String(resource.applicationId || '').trim();
  if (appId) {
    const appRow = findRoleUiAccessRow(rows, { scope: 'application', applicationId: appId });
    if (appRow && appRow.Allow !== false) return 'application';
  }
  const globalRow = findRoleUiAccessRow(rows, { scope: 'global' });
  if (globalRow && globalRow.Allow !== false) return 'global';
  return null;
}

export { refId };
