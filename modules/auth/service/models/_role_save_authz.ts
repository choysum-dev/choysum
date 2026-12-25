// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Role grant completeness for SaveAuthz.
 * Runtime still evaluates only saved UI and Method rows.
 */

import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { createServiceByModel } from '@/core/service/rpc';
import { normalizeRefId, parseJsonStringArray } from '@/core/service/utils/normalization';
import type MetaApplicationModel from '@/meta/service/models/application';
import type MetaModelModel from '@/meta/service/models/model';
import type MetaServiceModel from '@/meta/service/models/service';
import type MetaUiResourceModel from '@/meta/service/models/ui_resource';
import type MetaUiResourceMenuRouteModel from '@/meta/service/models/ui_resource_menu_route';
import type MetaUiResourceRouteActionModel from '@/meta/service/models/ui_resource_route_action';
import RoleMethodAccess from './role_method_access';
import RoleUiResource from './role_ui_resource';

const MetaUiResource = createServiceByModel<typeof MetaUiResourceModel>('meta.MetaUiResource');
const MetaUiResourceMenuRoute = createServiceByModel<typeof MetaUiResourceMenuRouteModel>(
  'meta.MetaUiResourceMenuRoute',
);
const MetaUiResourceRouteAction = createServiceByModel<typeof MetaUiResourceRouteActionModel>(
  'meta.MetaUiResourceRouteAction',
);
const MetaModel = createServiceByModel<typeof MetaModelModel>('meta.MetaModel');
const MetaService = createServiceByModel<typeof MetaServiceModel>('meta.MetaService');
const MetaApplication = createServiceByModel<typeof MetaApplicationModel>('meta.MetaApplication');

export type DraftGrantRow = Record<string, unknown>;

export type AuthzCatalogResource = {
  id: string;
  name: string;
  type: 'MENU' | 'ROUTE' | 'ACTION' | '';
  parentId: string;
  appId: string;
  requires: string[];
};

export type AuthzCatalog = {
  resources: AuthzCatalogResource[];
  menuIdsByRouteId: Map<string, string[]>;
  routeIdsByActionId: Map<string, string[]>;
};

export type RpcRequireTarget = {
  requireKey: string;
  modelKey: string;
  method: string;
  serviceId: string;
  modelId: string;
  applicationId: string;
};

export type RoleAuthzSaveAnalysis = {
  missingUi: Array<{ resourceId: string; name: string; type: string }>;
  missingMethods: RpcRequireTarget[];
  methodConflicts: Array<{ requireKey: string }>;
};

export type RoleAuthzGrantSnapshot = {
  UiResources: DraftGrantRow[];
  MethodAccesses: DraftGrantRow[];
};

function refId(value: unknown): string {
  return normalizeRefId(value) || '';
}

function resourceTypeOf(value: unknown): AuthzCatalogResource['type'] {
  const t = String(value || '')
    .trim()
    .toUpperCase();
  if (t === 'MENU' || t === 'ROUTE' || t === 'ACTION') return t;
  return '';
}

function uiRowAllowMode(allow: unknown): 'allow' | 'deny' {
  return allow === false ? 'deny' : 'allow';
}

function uiGrantScope(row: DraftGrantRow): 'resource' | 'app' | 'global' {
  const resourceId = refId(row?.MetaUiResourceId);
  const applicationId = refId(row?.MetaApplicationId);
  if (resourceId) return 'resource';
  if (applicationId) return 'app';
  return 'global';
}

function uiGrantMatches(row: DraftGrantRow, resource: AuthzCatalogResource): boolean {
  const scope = uiGrantScope(row);
  if (scope === 'global') return true;
  if (scope === 'app') return refId(row?.MetaApplicationId) === resource.appId;
  return refId(row?.MetaUiResourceId) === resource.id;
}

/** Pack UI decision for one resource: resource > application > global; same-layer deny wins. */
export function evaluateDraftUiResource(
  rows: DraftGrantRow[] | null | undefined,
  resource: AuthzCatalogResource,
): 'allow' | 'deny' | 'none' {
  const matching = (rows || []).filter(row => uiGrantMatches(row, resource));
  const layers = [
    matching.filter(row => uiGrantScope(row) === 'resource').map(row => uiRowAllowMode(row.Allow)),
    matching.filter(row => uiGrantScope(row) === 'app').map(row => uiRowAllowMode(row.Allow)),
    matching.filter(row => uiGrantScope(row) === 'global').map(row => uiRowAllowMode(row.Allow)),
  ];
  for (const modes of layers) {
    if (!modes.length) continue;
    if (modes.includes('deny')) return 'deny';
    if (modes.includes('allow')) return 'allow';
  }
  return 'none';
}

function methodRowScope(row: DraftGrantRow): 'service' | 'model' | 'app' | 'global' | null {
  const serviceId = refId(row?.MetaServiceId);
  const modelId = refId(row?.MetaModelId);
  const applicationId = refId(row?.MetaApplicationId);
  if (serviceId && !modelId && !applicationId) return 'service';
  if (!serviceId && modelId && !applicationId) return 'model';
  if (!serviceId && !modelId && applicationId) return 'app';
  if (!serviceId && !modelId && !applicationId) return 'global';
  return null;
}

function methodRowMatches(row: DraftGrantRow, target: RpcRequireTarget): boolean {
  const scope = methodRowScope(row);
  if (!scope) return false;
  if (scope === 'service') return refId(row.MetaServiceId) === target.serviceId;
  if (scope === 'model') return refId(row.MetaModelId) === target.modelId;
  if (scope === 'app') return !!target.applicationId && refId(row.MetaApplicationId) === target.applicationId;
  return true;
}

/** Pack Method decision for one Requires target: service > model > application > global. */
export function evaluateDraftMethod(
  rows: DraftGrantRow[] | null | undefined,
  target: RpcRequireTarget,
): 'allow' | 'deny' | 'none' {
  const matching = (rows || []).filter(row => methodRowMatches(row, target));
  const byScope: Record<'service' | 'model' | 'app' | 'global', DraftGrantRow[]> = {
    service: [],
    model: [],
    app: [],
    global: [],
  };
  for (const row of matching) {
    const scope = methodRowScope(row);
    if (scope) byScope[scope].push(row);
  }
  for (const scope of ['service', 'model', 'app', 'global'] as const) {
    const modes = byScope[scope].map(row => (row.Allow === true ? 'allow' : 'deny'));
    if (!modes.length) continue;
    if (modes.includes('deny')) return 'deny';
    if (modes.includes('allow')) return 'allow';
  }
  return 'none';
}

export function parseRpcRequireKey(raw: string): { modelKey: string; method: string } | null {
  const key = String(raw || '').trim();
  if (!key.startsWith('rpc:/')) return null;
  const parts = key.slice('rpc:/'.length).split('/');
  if (parts.length !== 2) return null;
  const modelKey = String(parts[0] || '').trim();
  const method = String(parts[1] || '').trim();
  if (!modelKey || !method) return null;
  return { modelKey, method };
}

function pushUnique(map: Map<string, string[]>, key: string, value: string) {
  if (!key || !value) return;
  const list = map.get(key) || [];
  if (!list.includes(value)) list.push(value);
  map.set(key, list);
}

/** Build the save catalog from MetaUiResource and relation rows. */
export function buildAuthzCatalog(
  resources: Array<Record<string, unknown>>,
  menuRoutes: Array<Record<string, unknown>>,
  routeActions: Array<Record<string, unknown>>,
): AuthzCatalog {
  const catalogResources: AuthzCatalogResource[] = [];
  for (const row of resources || []) {
    const id = refId(row?.Id);
    const title = String(row?.Title || '').trim();
    const resourceName = String(row?.Name || '').trim();
    const name = title || resourceName || id;
    const type = resourceTypeOf(row?.Type);
    if (!id || !type) continue;
    catalogResources.push({
      id,
      name,
      type,
      parentId: refId(row?.ParentId),
      appId: refId(row?.MetaApplicationId),
      requires: parseJsonStringArray(row?.Requires),
    });
  }
  const menuIdsByRouteId = new Map<string, string[]>();
  for (const row of menuRoutes || []) {
    pushUnique(menuIdsByRouteId, refId(row?.RouteUiResourceId), refId(row?.MenuUiResourceId));
  }
  const routeIdsByActionId = new Map<string, string[]>();
  for (const row of routeActions || []) {
    pushUnique(routeIdsByActionId, refId(row?.ActionUiResourceId), refId(row?.RouteUiResourceId));
  }
  return { resources: catalogResources, menuIdsByRouteId, routeIdsByActionId };
}

function resourceById(catalog: AuthzCatalog): Map<string, AuthzCatalogResource> {
  const map = new Map<string, AuthzCatalogResource>();
  for (const resource of catalog.resources) map.set(resource.id, resource);
  return map;
}

function maybeSuggestUi(
  uiRows: DraftGrantRow[],
  resource: AuthzCatalogResource | undefined,
  missing: Map<string, { resourceId: string; name: string; type: string }>,
) {
  if (!resource) return;
  const decision = evaluateDraftUiResource(uiRows, resource);
  if (decision === 'deny' || decision === 'allow') return;
  missing.set(resource.id, { resourceId: resource.id, name: resource.name, type: resource.type });
}

/** Inspect grant rows and list missing UI / Method allows plus Method deny conflicts. */
export function analyzeRoleAuthzSave(
  draft: { UiResources?: DraftGrantRow[]; MethodAccesses?: DraftGrantRow[] } | null | undefined,
  catalog: AuthzCatalog,
  targetsByRequire: Map<string, RpcRequireTarget>,
): RoleAuthzSaveAnalysis {
  const uiRows = Array.isArray(draft?.UiResources) ? draft!.UiResources! : [];
  const methodRows = Array.isArray(draft?.MethodAccesses) ? draft!.MethodAccesses! : [];
  const byId = resourceById(catalog);
  const missingUi = new Map<string, { resourceId: string; name: string; type: string }>();
  const allowed: AuthzCatalogResource[] = [];

  for (const resource of catalog.resources) {
    if (evaluateDraftUiResource(uiRows, resource) === 'allow') allowed.push(resource);
  }

  const considered = (): AuthzCatalogResource[] =>
    allowed.concat(
      Array.from(missingUi.values())
        .map(item => byId.get(item.resourceId))
        .filter((row): row is AuthzCatalogResource => !!row),
    );

  let grew = true;
  while (grew) {
    grew = false;
    const before = missingUi.size;
    for (const resource of considered()) {
      if (resource.type === 'ACTION') {
        for (const routeId of catalog.routeIdsByActionId.get(resource.id) || []) {
          maybeSuggestUi(uiRows, byId.get(routeId), missingUi);
        }
      }
      if (resource.type === 'ROUTE') {
        for (const menuId of catalog.menuIdsByRouteId.get(resource.id) || []) {
          maybeSuggestUi(uiRows, byId.get(menuId), missingUi);
        }
      }
      if (resource.type === 'MENU') {
        let parentId = resource.parentId;
        const seen = new Set<string>();
        while (parentId && !seen.has(parentId)) {
          seen.add(parentId);
          const parent = byId.get(parentId);
          maybeSuggestUi(uiRows, parent, missingUi);
          parentId = parent?.parentId || '';
        }
      }
    }
    grew = missingUi.size > before;
  }

  const missingMethods: RpcRequireTarget[] = [];
  const methodConflicts: Array<{ requireKey: string }> = [];
  const seenRequire = new Set<string>();
  for (const resource of considered()) {
    for (const requireKey of resource.requires) {
      if (seenRequire.has(requireKey)) continue;
      seenRequire.add(requireKey);
      const target = targetsByRequire.get(requireKey);
      if (!target) continue;
      const decision = evaluateDraftMethod(methodRows, target);
      if (decision === 'deny') methodConflicts.push({ requireKey });
      else if (decision === 'none') missingMethods.push(target);
    }
  }

  return {
    missingUi: Array.from(missingUi.values()),
    missingMethods,
    methodConflicts,
  };
}

export function analysisNeedsPrompt(analysis: RoleAuthzSaveAnalysis): boolean {
  return analysis.missingUi.length > 0 || analysis.missingMethods.length > 0 || analysis.methodConflicts.length > 0;
}

/** Write gate: missing allows block CRUD; Method deny conflicts stay informational. */
export function analysisBlocksWrite(analysis: RoleAuthzSaveAnalysis): boolean {
  return analysis.missingUi.length > 0 || analysis.missingMethods.length > 0;
}

/** Append suggested UI allows and Method allows. Existing denies stay. */
export function applyRoleAuthzSaveSuggestions(
  draft: { UiResources?: DraftGrantRow[]; MethodAccesses?: DraftGrantRow[] },
  analysis: RoleAuthzSaveAnalysis,
): void {
  if (!Array.isArray(draft.UiResources)) draft.UiResources = [];
  if (!Array.isArray(draft.MethodAccesses)) draft.MethodAccesses = [];
  for (const item of analysis.missingUi) {
    const exists = draft.UiResources.some(row => refId(row?.MetaUiResourceId) === item.resourceId);
    if (exists) continue;
    draft.UiResources.push({
      Allow: true,
      MetaApplicationId: null,
      MetaUiResourceId: item.resourceId,
    });
  }
  for (const target of analysis.missingMethods) {
    const exists = draft.MethodAccesses.some(row => {
      if (target.method === '*') return refId(row?.MetaModelId) === target.modelId && !refId(row?.MetaServiceId);
      return refId(row?.MetaServiceId) === target.serviceId;
    });
    if (exists) continue;
    if (target.method === '*') {
      draft.MethodAccesses.push({
        Allow: true,
        MetaServiceId: null,
        MetaModelId: target.modelId,
        MetaApplicationId: null,
      });
    } else if (target.serviceId) {
      draft.MethodAccesses.push({
        Allow: true,
        MetaServiceId: target.serviceId,
        MetaModelId: null,
        MetaApplicationId: null,
      });
    }
  }
}

function asRowArray(value: unknown): DraftGrantRow[] | null {
  if (Array.isArray(value)) return value as DraftGrantRow[];
  if (value && typeof value === 'object' && Array.isArray((value as { replace?: unknown }).replace)) {
    return (value as { replace: DraftGrantRow[] }).replace;
  }
  return null;
}

function rowId(row: DraftGrantRow | undefined): string {
  return refId(row?.Id);
}

/** Merge stored grant rows with an incoming O2M replace array or create/update/delete patch. */
export function mergeGrantWrite(stored: DraftGrantRow[], incoming: unknown): DraftGrantRow[] {
  if (incoming == null) return stored.map(row => ({ ...row }));
  const replace = asRowArray(incoming);
  if (replace) return replace.map(row => ({ ...row }));
  if (!incoming || typeof incoming !== 'object') return stored.map(row => ({ ...row }));

  const patch = incoming as {
    create?: DraftGrantRow[];
    update?: DraftGrantRow[];
    delete?: Array<DraftGrantRow | string>;
  };
  const byId = new Map<string, DraftGrantRow>();
  const untitled: DraftGrantRow[] = [];
  for (const row of stored) {
    const id = rowId(row);
    if (id) byId.set(id, { ...row });
    else untitled.push({ ...row });
  }
  for (const del of patch.delete || []) {
    const id = typeof del === 'string' ? del : rowId(del as DraftGrantRow);
    if (id) byId.delete(id);
  }
  for (const upd of patch.update || []) {
    const id = rowId(upd);
    if (!id) continue;
    byId.set(id, { ...(byId.get(id) || {}), ...upd });
  }
  const created = (patch.create || []).map(row => ({ ...row }));
  return [...untitled, ...byId.values(), ...created];
}

export async function loadStoredRoleGrants(roleId: string): Promise<RoleAuthzGrantSnapshot> {
  return await withPermissionGraphBypass(async () => {
    const uiRows = await RoleUiResource.Search(
      { And: [['RoleId', '=', roleId]] } as any,
      { fields: ['Id', 'Allow', 'MetaApplicationId', 'MetaUiResourceId'], limit: 10000 } as any,
    );
    const methodRows = await RoleMethodAccess.Search(
      { And: [['RoleId', '=', roleId]] } as any,
      {
        fields: ['Id', 'Allow', 'MetaServiceId', 'MetaModelId', 'MetaApplicationId'],
        limit: 10000,
      } as any,
    );
    return {
      UiResources: (uiRows || []) as unknown as DraftGrantRow[],
      MethodAccesses: (methodRows || []) as unknown as DraftGrantRow[],
    };
  });
}

async function resolveRequireTargets(requireKeys: string[]): Promise<Map<string, RpcRequireTarget>> {
  const out = new Map<string, RpcRequireTarget>();
  const [models, apps, services] = await Promise.all([
    MetaModel.Search([], { fields: ['Id', 'Name', 'Application'], limit: 10000 } as any),
    MetaApplication.Search([], { fields: ['Id', 'Name'], limit: 5000 } as any),
    MetaService.Search([], { fields: ['Id', 'Name', 'ModelId'], limit: 50000 } as any),
  ]);
  const appIdByName = new Map<string, string>();
  for (const app of apps || []) {
    const name = String((app as { Name?: unknown })?.Name || '').trim();
    const id = refId((app as { Id?: unknown })?.Id);
    if (name && id) appIdByName.set(name, id);
  }
  const modelByKey = new Map<string, { id: string; applicationId: string }>();
  for (const model of models || []) {
    const application = String((model as { Application?: unknown })?.Application || '').trim();
    const name = String((model as { Name?: unknown })?.Name || '').trim();
    const id = refId((model as { Id?: unknown })?.Id);
    if (!application || !name || !id) continue;
    modelByKey.set(`${application}.${name}`, { id, applicationId: appIdByName.get(application) || '' });
  }
  const serviceByModelMethod = new Map<string, string>();
  for (const service of services || []) {
    const modelId = refId((service as { ModelId?: unknown })?.ModelId);
    const name = String((service as { Name?: unknown })?.Name || '')
      .trim()
      .toLowerCase();
    const id = refId((service as { Id?: unknown })?.Id);
    if (!modelId || !name || !id) continue;
    serviceByModelMethod.set(`${modelId}::${name}`, id);
  }

  for (const requireKey of requireKeys) {
    const parsed = parseRpcRequireKey(requireKey);
    if (!parsed) continue;
    const model = modelByKey.get(parsed.modelKey);
    if (!model) continue;
    const serviceId =
      parsed.method === '*' ? '' : serviceByModelMethod.get(`${model.id}::${parsed.method.toLowerCase()}`) || '';
    if (parsed.method !== '*' && !serviceId) continue;
    out.set(requireKey, {
      requireKey,
      modelKey: parsed.modelKey,
      method: parsed.method,
      serviceId,
      modelId: model.id,
      applicationId: model.applicationId,
    });
  }
  return out;
}

/** Load UI catalog, relations, and Method targets used by SaveAuthz. */
export async function loadRoleAuthzSaveContext(): Promise<{
  catalog: AuthzCatalog;
  targetsByRequire: Map<string, RpcRequireTarget>;
}> {
  return await withPermissionGraphBypass(async () => {
    const [resources, menuRoutes, routeActions] = await Promise.all([
      MetaUiResource.Search([], {
        fields: ['Id', 'Name', 'Title', 'Type', 'ParentId', 'MetaApplicationId', 'Requires'],
        limit: 10000,
      } as any),
      MetaUiResourceMenuRoute.Search([], {
        fields: ['MenuUiResourceId', 'RouteUiResourceId'],
        limit: 20000,
      } as any),
      MetaUiResourceRouteAction.Search([], {
        fields: ['RouteUiResourceId', 'ActionUiResourceId'],
        limit: 20000,
      } as any),
    ]);
    const catalog = buildAuthzCatalog(
      (resources || []) as Array<Record<string, unknown>>,
      (menuRoutes || []) as Array<Record<string, unknown>>,
      (routeActions || []) as Array<Record<string, unknown>>,
    );
    const requireKeys: string[] = [];
    const seen = new Set<string>();
    for (const resource of catalog.resources) {
      for (const key of resource.requires) {
        if (seen.has(key)) continue;
        seen.add(key);
        requireKeys.push(key);
      }
    }
    const targetsByRequire = await resolveRequireTargets(requireKeys);
    return { catalog, targetsByRequire };
  });
}

export async function analyzeGrantSnapshot(snapshot: RoleAuthzGrantSnapshot): Promise<RoleAuthzSaveAnalysis> {
  const loaded = await loadRoleAuthzSaveContext();
  return analyzeRoleAuthzSave(snapshot, loaded.catalog, loaded.targetsByRequire);
}

/** Allow/resource-scope UI ids that AccessUiResourceIds projection should persist. */
export function allowResourceAccessIds(rows: DraftGrantRow[] | null | undefined): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const row of rows || []) {
    if (row?.Allow === false) continue;
    const resourceId = refId(row?.MetaUiResourceId);
    const applicationId = refId(row?.MetaApplicationId);
    if (!resourceId || applicationId || seen.has(resourceId)) continue;
    seen.add(resourceId);
    ids.push(resourceId);
  }
  return ids;
}

/** Strip display-only fields from UI grant rows before a complete write. */
export function persistableUiGrantRows(rows: DraftGrantRow[] | null | undefined): DraftGrantRow[] {
  return (rows || []).map(row => {
    const out: DraftGrantRow = {
      Allow: row?.Allow !== false,
      MetaApplicationId: refId(row?.MetaApplicationId) || null,
      MetaUiResourceId: refId(row?.MetaUiResourceId) || null,
    };
    const id = refId(row?.Id);
    if (id) out.Id = id;
    return out;
  });
}

/** Strip display-only fields from Method grant rows before a complete write. */
export function persistableMethodGrantRows(rows: DraftGrantRow[] | null | undefined): DraftGrantRow[] {
  return (rows || []).map(row => {
    const out: DraftGrantRow = {
      Allow: row?.Allow === true,
      MetaServiceId: refId(row?.MetaServiceId) || null,
      MetaModelId: refId(row?.MetaModelId) || null,
      MetaApplicationId: refId(row?.MetaApplicationId) || null,
    };
    const id = refId(row?.Id);
    if (id) out.Id = id;
    return out;
  });
}

export async function projectCreateGrants(values: Record<string, unknown>): Promise<RoleAuthzGrantSnapshot> {
  return {
    UiResources: asRowArray(values.UiResources) || [],
    MethodAccesses: asRowArray(values.MethodAccesses) || [],
  };
}

export async function projectUpdateGrants(
  roleId: string,
  values: Record<string, unknown>,
): Promise<RoleAuthzGrantSnapshot> {
  const stored = await loadStoredRoleGrants(roleId);
  return {
    UiResources: Object.prototype.hasOwnProperty.call(values, 'UiResources')
      ? mergeGrantWrite(stored.UiResources, values.UiResources)
      : stored.UiResources,
    MethodAccesses: Object.prototype.hasOwnProperty.call(values, 'MethodAccesses')
      ? mergeGrantWrite(stored.MethodAccesses, values.MethodAccesses)
      : stored.MethodAccesses,
  };
}
