// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getCurrentReq, getOrInitReqServiceState, memoizeInReqState } from '@/core/service/api/context';
import { condition } from '@/core/service/api/query';
import type { UntypedQueryCondition } from '@/core/service/api/query';
import { createServiceByModel } from '@/core/service/rpc';
import type MetaApplicationModel from '@/meta/service/models/application';
import type MetaModelModel from '@/meta/service/models/model';
import type MetaServiceModel from '@/meta/service/models/service';
import type MetaUiResourceModel from '@/meta/service/models/ui_resource';
import { uniqStrings } from '@/core/service/utils/normalization';
import { parseModelFullName } from '@/core/service/utils/model_parsing';
import { resolveChoysum } from '@/core/service/runtime/choysum_runtime';
import { buildUiGrantCacheKey } from '../_request_cache_invalidation';
import RoleMethodAccess from '../role_method_access';
import RoleUiResource from '../role_ui_resource';
import {
  normalizeScopeRefId,
  normalizeUiResourceId,
  parseJsonStringArray,
  requireMatchesMethod,
  sortStrings,
  withPermissionGraphBypass,
} from './_authz_shared';
import {
  evaluatePackManualMethod,
  evaluatePackMethod,
  evaluatePackUiDerivedMethod,
  groupRowsByRoleId,
  parseRpcRequire,
  unionPersonMethod,
  type MethodAccessRow,
  type MethodAccessTarget,
  type PackMethodDecision,
  type UiGrantRow,
  type UiResourceRef,
} from './_pack_eval';

const MetaApplication = createServiceByModel<typeof MetaApplicationModel>('meta.MetaApplication');
const MetaModel = createServiceByModel<typeof MetaModelModel>('meta.MetaModel');
const MetaService = createServiceByModel<typeof MetaServiceModel>('meta.MetaService');
const MetaUiResource = createServiceByModel<typeof MetaUiResourceModel>('meta.MetaUiResource');

async function metaModelId(appName: string, modelName: string): Promise<string> {
  const state = getMethodAccessReqState();
  const key = buildMetaModelCacheKey(appName, modelName);
  return await memoizeInReqState(state, key, async () => {
    const rows = await MetaModel.Search(
      { And: [['Application', '=', appName], ['Name', '=', modelName]] },
      { fields: ['Id'], limit: 1 }
    );
    return String(rows?.[0]?.Id || '').trim();
  });
}

async function metaApplicationId(appName: string): Promise<string> {
  const state = getMethodAccessReqState();
  const key = buildMetaAppCacheKey(appName);
  return await memoizeInReqState(state, key, async () => {
    const rows = await MetaApplication.Search(['Name', '=', appName], {
      fields: ['Id'],
      limit: 1,
    });
    return String(rows?.[0]?.Id || '').trim();
  });
}

export type UiGrantExpansion = {
  resources: Array<Partial<MetaUiResourceModel>>;
  grantsByRole: Record<string, UiGrantRow[]>;
  hasGlobalAllow: boolean;
  hasGlobalDeny: boolean;
  appModesById: Record<string, Array<'allow' | 'deny'>>;
  resourceModesByKey: Record<string, Array<'allow' | 'deny'>>;
};

/**
 * Method ACL decision envelope shared by CheckMethodAccess and UI-derived eval.
 */
export type MethodAccessDecision = {
  allowed: boolean;
  reason: string;
  hitRuleIds: string[];
};

function getMethodAccessReqState(): Record<string, unknown> | undefined {
  const req = getCurrentReq();
  return req ? getOrInitReqServiceState(req) : undefined;
}

function buildMethodAccessMetaCacheKey(appName: string, modelName: string, methodName: string): string {
  return `methodAccessMeta::${String(appName || '').trim()}::${String(modelName || '').trim()}::${String(methodName || '')
    .trim()
    .toLowerCase()}`;
}

function buildRequireAccessMetaCacheKey(modelKey: string, methodLower: string): string {
  return `requireAccessMeta::${String(modelKey || '').trim()}::${String(methodLower || '')
    .trim()
    .toLowerCase()}`;
}

function buildMetaModelCacheKey(appName: string, modelName: string): string {
  return `methodAccessMetaModel::${String(appName || '').trim()}::${String(modelName || '').trim()}`;
}

function buildMetaAppCacheKey(appName: string): string {
  return `methodAccessMetaApp::${String(appName || '').trim()}`;
}

function buildMetaServicesCacheKey(modelId: string): string {
  return `methodAccessMetaServices::${String(modelId || '').trim()}`;
}

const MODEL_SERVICE_SEARCH_LIMIT = 5000;

type MethodAccessMeta = {
  modelId: string;
  irServiceId: string;
  irApplicationId: string;
  scopeOr: UntypedQueryCondition[];
  modelKey: string;
  methodLower: string;
};

type RequireAccessMeta = {
  target: MethodAccessTarget;
  modelKey: string;
  methodLower: string;
};

type MetaServiceNameRow = {
  Id?: unknown;
  Name?: unknown;
  ModelId?: unknown;
};

/**
 * Store a resolved request-memo value when the key is still empty.
 */
function rememberReqState(state: Record<string, unknown> | undefined, key: string, value: unknown): void {
  if (!state || key in state) return;
  state[key] = value;
}

function matchServiceId(serviceRows: MetaServiceNameRow[], methodLower: string): string {
  const matched = (serviceRows || []).find(
    r =>
      String(r.Name || '')
        .trim()
        .toLowerCase() === methodLower
  );
  return String(matched?.Id || '').trim();
}

function dbRowValue(row: Record<string, unknown>, key: string): unknown {
  if (Object.prototype.hasOwnProperty.call(row, key)) return row[key];
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(row)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

function dbPlaceholder(dialect: string, index: number): string {
  return dialect === 'postgres' || dialect === 'postgresql' ? `$${index}` : '?';
}

/**
 * Read MetaService id/name/model_id without hydrating MetaModel.
 * Search selecting ModelId issues one related MetaModel load per service row.
 */
async function queryMetaServicesByModelIds(modelIds: string[]): Promise<MetaServiceNameRow[] | undefined> {
  return await queryMetaServiceRows(modelIds);
}

/**
 * Read MetaService rows for the given models, optionally restricted to method names.
 * Name matching stays case-insensitive; unused sibling methods are left unloaded.
 */
async function queryMetaServiceRows(modelIds: string[], methodLowers?: string[]): Promise<MetaServiceNameRow[] | undefined> {
  const ids = uniqStrings(modelIds).filter(Boolean);
  if (ids.length === 0) return [];
  const methods = uniqStrings((methodLowers || []).map(m => String(m || '').trim().toLowerCase()).filter(Boolean));
  const choysum = resolveChoysum();
  const query = choysum?.db?.query;
  if (query == null) return undefined;
  const dialect = String(choysum?.db?.dialectName || 'postgres').toLowerCase();
  const params: string[] = [...ids];
  const idPlaceholders = ids.map((_, i) => dbPlaceholder(dialect, i + 1)).join(', ');
  let sql = `SELECT id, name, model_id FROM meta_service WHERE deleted_at IS NULL AND model_id IN (${idPlaceholders})`;
  if (methods.length > 0) {
    const methodPlaceholders = methods.map((_, i) => dbPlaceholder(dialect, ids.length + i + 1)).join(', ');
    sql += ` AND lower(name) IN (${methodPlaceholders})`;
    params.push(...methods);
  }
  try {
    const raw = await query(sql, JSON.stringify(params));
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return undefined;
    return parsed.map(row => {
      const rec = (row || {}) as Record<string, unknown>;
      return {
        Id: String(dbRowValue(rec, 'id') || '').trim(),
        Name: String(dbRowValue(rec, 'name') || '').trim(),
        ModelId: String(dbRowValue(rec, 'model_id') || '').trim(),
      };
    });
  } catch {
    return undefined;
  }
}

async function queryNamedIdRows(
  sql: string,
  params: string[]
): Promise<Array<{ Id: string; Name: string; Application?: string }> | undefined> {
  const choysum = resolveChoysum();
  const query = choysum?.db?.query;
  if (query == null) return undefined;
  try {
    const raw = await query(sql, JSON.stringify(params));
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return undefined;
    return parsed.map(row => {
      const rec = (row || {}) as Record<string, unknown>;
      return {
        Id: String(dbRowValue(rec, 'id') || '').trim(),
        Name: String(dbRowValue(rec, 'name') || '').trim(),
        Application: String(dbRowValue(rec, 'application') || '').trim(),
      };
    });
  } catch {
    return undefined;
  }
}

async function queryMetaApplicationsByNames(appNames: string[]): Promise<Array<{ Id: string; Name: string }> | undefined> {
  const names = uniqStrings(appNames).filter(Boolean);
  if (names.length === 0) return [];
  const dialect = String(resolveChoysum()?.db?.dialectName || 'postgres').toLowerCase();
  const placeholders = names.map((_, i) => dbPlaceholder(dialect, i + 1)).join(', ');
  const rows = await queryNamedIdRows(
    `SELECT id, name FROM meta_application WHERE deleted_at IS NULL AND name IN (${placeholders})`,
    names
  );
  return rows?.map(row => ({ Id: row.Id, Name: row.Name }));
}

async function queryMetaModelsByAppNames(
  appNames: string[]
): Promise<Array<{ Id: string; Name: string; Application: string }> | undefined> {
  const names = uniqStrings(appNames).filter(Boolean);
  if (names.length === 0) return [];
  const dialect = String(resolveChoysum()?.db?.dialectName || 'postgres').toLowerCase();
  const placeholders = names.map((_, i) => dbPlaceholder(dialect, i + 1)).join(', ');
  const rows = await queryNamedIdRows(
    `SELECT id, name, application FROM meta_model WHERE deleted_at IS NULL AND application IN (${placeholders})`,
    names
  );
  return rows?.map(row => ({ Id: row.Id, Name: row.Name, Application: String(row.Application || '') }));
}

/**
 * Load MetaService rows for one model, reusing the request-scoped list.
 */
async function metaServicesForModel(modelId: string): Promise<MetaServiceNameRow[]> {
  const id = String(modelId || '').trim();
  if (!id) return [];
  const state = getMethodAccessReqState();
  return await memoizeInReqState(state, buildMetaServicesCacheKey(id), async () => {
    const serviceRows = await MetaService.Search(
      { And: [['ModelId', '=', id]] },
      { fields: ['Id', 'Name'], limit: MODEL_SERVICE_SEARCH_LIMIT }
    );
    return (serviceRows || []) as MetaServiceNameRow[];
  });
}

function buildMethodAccessMeta(
  appName: string,
  modelName: string,
  methodLower: string,
  modelId: string,
  irServiceId: string,
  irApplicationId: string
): MethodAccessMeta {
  return {
    modelId,
    irServiceId,
    irApplicationId,
    scopeOr: buildMethodScopeOr(irServiceId, modelId, irApplicationId),
    modelKey: `${appName}.${modelName}`,
    methodLower,
  };
}

/**
 * Resolve model/service/application metadata needed for method-access checks.
 */
export async function resolveMethodAccessMeta(
  appName: string,
  modelName: string,
  methodName: string
): Promise<MethodAccessMeta | undefined> {
  const state = getMethodAccessReqState();
  const key = buildMethodAccessMetaCacheKey(appName, modelName, methodName);
  return await memoizeInReqState(state, key, async () =>
    withPermissionGraphBypass(async () => {
      const modelId = await metaModelId(appName, modelName);
      if (!modelId) return undefined;

      const methodLower = String(methodName || '')
        .trim()
        .toLowerCase();
      const irServiceId = matchServiceId(await metaServicesForModel(modelId), methodLower);
      if (!irServiceId) return undefined;

      const irApplicationId = await metaApplicationId(appName);
      return buildMethodAccessMeta(appName, modelName, methodLower, modelId, irServiceId, irApplicationId);
    })
  );
}

/**
 * Resolve model/application ids for a Requires key, including wildcard methods
 * and named methods that are not yet present on MetaService.
 */
export async function resolveRequireAccessMeta(requireKey: string): Promise<RequireAccessMeta | undefined> {
  const parsed = parseRpcRequire(requireKey);
  if (!parsed) return undefined;
  const modelParsed = parseModelFullName(parsed.modelKey);
  if (!modelParsed) return undefined;
  const state = getMethodAccessReqState();
  const cacheKey = buildRequireAccessMetaCacheKey(parsed.modelKey, parsed.methodLower);
  return await memoizeInReqState(state, cacheKey, async () => {
    if (parsed.methodLower !== '*') {
      const meta = await resolveMethodAccessMeta(modelParsed.appName, modelParsed.modelName, parsed.methodLower);
      if (meta) {
        return {
          target: {
            irServiceId: meta.irServiceId,
            modelId: meta.modelId,
            irApplicationId: meta.irApplicationId,
          },
          modelKey: meta.modelKey,
          methodLower: meta.methodLower,
        };
      }
    }
    return await withPermissionGraphBypass(async () => {
      const modelId = await metaModelId(modelParsed.appName, modelParsed.modelName);
      if (!modelId) return undefined;
      const irApplicationId = await metaApplicationId(modelParsed.appName);
      return {
        target: { irServiceId: '', modelId, irApplicationId },
        modelKey: parsed.modelKey,
        methodLower: parsed.methodLower,
      };
    });
  });
}

/**
 * Prefill request-scoped method/require metadata for a batch of ACTION Requires keys.
 */
export async function preloadRequireAccessMeta(requireKeys: string[]): Promise<void> {
  const parsedKeys: Array<{ modelKey: string; methodLower: string; appName: string; modelName: string }> = [];
  const seen = new Set<string>();
  for (const raw of requireKeys || []) {
    const parsed = parseRpcRequire(raw);
    if (!parsed) continue;
    const modelParsed = parseModelFullName(parsed.modelKey);
    if (!modelParsed) continue;
    const dedupe = `${parsed.modelKey}::${parsed.methodLower}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    parsedKeys.push({
      modelKey: parsed.modelKey,
      methodLower: parsed.methodLower,
      appName: modelParsed.appName,
      modelName: modelParsed.modelName,
    });
  }
  if (parsedKeys.length === 0) return;

  const state = getMethodAccessReqState();
  await withPermissionGraphBypass(async () => {
    const appNames = uniqStrings(parsedKeys.map(k => k.appName));
    const sqlApps = await queryMetaApplicationsByNames(appNames);
    const appRows =
      sqlApps ||
      ((await MetaApplication.Search(appNames.length === 1 ? ['Name', '=', appNames[0]] : ['Name', 'in', appNames], {
        fields: ['Id', 'Name'],
        limit: 100000,
      })) as Array<{ Id?: unknown; Name?: unknown }>);
    const appIdByName = new Map<string, string>();
    for (const row of appRows || []) {
      const name = String(row?.Name || '').trim();
      if (!name) continue;
      appIdByName.set(name, String(row?.Id || '').trim());
    }
    for (const appName of appNames) {
      rememberReqState(state, buildMetaAppCacheKey(appName), appIdByName.get(appName) || '');
    }

    const sqlModels = await queryMetaModelsByAppNames(appNames);
    const modelRows =
      sqlModels ||
      ((await MetaModel.Search(
        appNames.length === 1 ? ['Application', '=', appNames[0]] : ['Application', 'in', appNames],
        { fields: ['Id', 'Name', 'Application'], limit: 100000 }
      )) as Array<{ Id?: unknown; Name?: unknown; Application?: unknown }>);
    const modelIdByKey = new Map<string, string>();
    for (const row of modelRows || []) {
      const appName = String(row?.Application || '').trim();
      const modelName = String(row?.Name || '').trim();
      const id = String(row?.Id || '').trim();
      if (!appName || !modelName || !id) continue;
      modelIdByKey.set(`${appName}.${modelName}`, id);
    }

    const neededModelKeys = uniqStrings(parsedKeys.map(k => `${k.appName}.${k.modelName}`));
    const modelIds: string[] = [];
    for (const key of neededModelKeys) {
      const parsedModel = parseModelFullName(key);
      if (!parsedModel) continue;
      const modelId = modelIdByKey.get(key) || '';
      rememberReqState(state, buildMetaModelCacheKey(parsedModel.appName, parsedModel.modelName), modelId);
      if (modelId) modelIds.push(modelId);
    }

    const servicesByModelId = new Map<string, MetaServiceNameRow[]>();
    const uniqueModelIds = uniqStrings(modelIds);
    for (const modelId of uniqueModelIds) servicesByModelId.set(modelId, []);
    const methodLowers = uniqStrings(parsedKeys.map(k => k.methodLower).filter(m => m && m !== '*'));
    const batchedServices =
      (await queryMetaServiceRows(uniqueModelIds, methodLowers)) || (await queryMetaServicesByModelIds(uniqueModelIds));
    if (batchedServices) {
      for (const row of batchedServices) {
        const modelId = String(row.ModelId || '').trim();
        const list = servicesByModelId.get(modelId);
        if (list) list.push(row);
        else if (modelId) servicesByModelId.set(modelId, [row]);
      }
    } else {
      await Promise.all(
        uniqueModelIds.map(async modelId => {
          servicesByModelId.set(modelId, await metaServicesForModel(modelId));
        })
      );
      for (const rows of servicesByModelId.values()) {
        if (rows.length >= MODEL_SERVICE_SEARCH_LIMIT) return;
      }
    }

    for (const item of parsedKeys) {
      const modelId = modelIdByKey.get(`${item.appName}.${item.modelName}`) || '';
      const irApplicationId = appIdByName.get(item.appName) || '';
      if (!modelId) {
        rememberReqState(state, buildRequireAccessMetaCacheKey(item.modelKey, item.methodLower), undefined);
        if (item.methodLower !== '*') {
          rememberReqState(state, buildMethodAccessMetaCacheKey(item.appName, item.modelName, item.methodLower), undefined);
        }
        continue;
      }

      let methodMeta: MethodAccessMeta | undefined;
      if (item.methodLower !== '*') {
        const irServiceId = matchServiceId(servicesByModelId.get(modelId) || [], item.methodLower);
        if (irServiceId) {
          methodMeta = buildMethodAccessMeta(item.appName, item.modelName, item.methodLower, modelId, irServiceId, irApplicationId);
        }
        rememberReqState(state, buildMethodAccessMetaCacheKey(item.appName, item.modelName, item.methodLower), methodMeta);
      }

      const requireMeta: RequireAccessMeta = methodMeta
        ? {
            target: {
              irServiceId: methodMeta.irServiceId,
              modelId: methodMeta.modelId,
              irApplicationId: methodMeta.irApplicationId,
            },
            modelKey: methodMeta.modelKey,
            methodLower: methodMeta.methodLower,
          }
        : {
            target: { irServiceId: '', modelId, irApplicationId },
            modelKey: item.modelKey,
            methodLower: item.methodLower,
          };
      rememberReqState(state, buildRequireAccessMetaCacheKey(item.modelKey, item.methodLower), requireMeta);
    }
  });
}

function buildMethodScopeOr(irServiceId: string, modelId: string, irApplicationId: string): UntypedQueryCondition[] {
  const scopeOr: UntypedQueryCondition[] = [
    {
      And: [
        ['MetaServiceId', '=', irServiceId],
        ['MetaModelId', 'is', null],
        ['MetaApplicationId', 'is', null],
      ],
    },
    {
      And: [
        ['MetaServiceId', 'is', null],
        ['MetaModelId', '=', modelId],
        ['MetaApplicationId', 'is', null],
      ],
    },
    {
      And: [
        ['MetaServiceId', 'is', null],
        ['MetaModelId', 'is', null],
        ['MetaApplicationId', 'is', null],
      ],
    },
  ];
  if (irApplicationId) {
    scopeOr.splice(2, 0, {
      And: [
        ['MetaServiceId', 'is', null],
        ['MetaModelId', 'is', null],
        ['MetaApplicationId', '=', irApplicationId],
      ],
    });
  }
  return scopeOr;
}

function emptyUiExpansion(): UiGrantExpansion {
  return {
    resources: [],
    grantsByRole: {},
    hasGlobalAllow: false,
    hasGlobalDeny: false,
    appModesById: {},
    resourceModesByKey: {},
  };
}

function matchingUiResourcesForMethod(
  resources: Array<Partial<MetaUiResourceModel>>,
  modelKey: string,
  methodLower: string
): UiResourceRef[] {
  const out: UiResourceRef[] = [];
  for (const row of resources || []) {
    const requires = parseJsonStringArray(row?.Requires);
    if (requires.length === 0) continue;
    let matchesMethod = false;
    for (const req of requires) {
      if (requireMatchesMethod(req, modelKey, methodLower)) {
        matchesMethod = true;
        break;
      }
    }
    if (!matchesMethod) continue;
    const dbId = normalizeUiResourceId(row?.Id);
    if (!dbId) continue;
    out.push({
      dbId,
      resourceId: String(row?.Name ?? '').trim(),
      appId: normalizeScopeRefId(row?.MetaApplicationId),
    });
  }
  return out;
}

/**
 * Load RoleMethodAccess rows for the given roles, grouped by RoleId.
 */
export async function loadMethodRowsByRole(
  roleIds: string[],
  scopeOr?: UntypedQueryCondition[]
): Promise<Map<string, MethodAccessRow[]>> {
  const ids = sortStrings(uniqStrings(roleIds || []));
  if (ids.length === 0) return new Map();
  const accessesRaw = await RoleMethodAccess.Search(
    scopeOr?.length ? condition({ And: [['RoleId', 'in', ids], { Or: scopeOr }] }) : (['RoleId', 'in', ids] as any),
    {
      fields: ['Id', 'RoleId', 'MetaServiceId', 'MetaModelId', 'MetaApplicationId', 'Allow', 'Source'],
      limit: 50000,
    }
  );
  return groupRowsByRoleId((accessesRaw || []) as MethodAccessRow[], ids);
}

/**
 * Evaluate pack-internal manual Method rules, then allow-union across roles.
 *
 * `method_access_no_manual_rule` is the person-level result when every pack has
 * no matching manual row. CheckMethodAccess treats that as deny-default.
 */
export async function evaluateRoleMethodAccess(
  roleIds: string[],
  scopeOr: UntypedQueryCondition[],
  target?: MethodAccessTarget
): Promise<{ denied: boolean; allowed: boolean; hitRuleIds: string[]; reason: string }> {
  const resolvedTarget = target || { irServiceId: '', modelId: '', irApplicationId: '' };
  const byRole = await loadMethodRowsByRole(roleIds, scopeOr);
  const packs: PackMethodDecision[] = [];
  for (const roleId of roleIds || []) {
    const manual = evaluatePackManualMethod(byRole.get(roleId) || [], resolvedTarget);
    if (manual.decision === 'allow') {
      packs.push({ decision: 'allow', source: 'manual', hitRuleIds: manual.hitRuleIds, reason: 'method_access_allow' });
    } else if (manual.decision === 'deny') {
      packs.push({ decision: 'deny', source: 'manual', hitRuleIds: manual.hitRuleIds, reason: 'method_access_deny' });
    }
  }
  if (packs.length === 0) {
    return { denied: false, allowed: false, hitRuleIds: [], reason: 'method_access_no_manual_rule' };
  }
  const person = unionPersonMethod(packs);
  if (person.allowed) {
    return { denied: false, allowed: true, hitRuleIds: person.hitRuleIds, reason: person.reason };
  }
  return { denied: true, allowed: false, hitRuleIds: person.hitRuleIds, reason: person.reason };
}

/**
 * Expand role UI grants into materialized resource rows, keeping per-role grant lists.
 */
export async function loadUiGrantExpansionForRoles(roleIds: string[]): Promise<UiGrantExpansion> {
  const ids = sortStrings(uniqStrings(roleIds || []));
  if (ids.length === 0) {
    return emptyUiExpansion();
  }

  const req = getCurrentReq();
  const state = getOrInitReqServiceState(req);
  const roleSig = ids.join(',');
  const cacheKey = buildUiGrantCacheKey(roleSig);
  const cached = state?.[cacheKey];
  if (
    cached &&
    typeof cached === 'object' &&
    Array.isArray((cached as UiGrantExpansion).resources) &&
    (cached as UiGrantExpansion).grantsByRole &&
    typeof (cached as UiGrantExpansion).grantsByRole === 'object'
  ) {
    return cached as UiGrantExpansion;
  }

  const grants = await RoleUiResource.Search(
    { And: [['RoleId', 'in', ids]] },
    { fields: ['RoleId', 'MetaApplicationId', 'MetaUiResourceId', 'Allow'], limit: 100000 }
  );

  const grantsByRoleMap = groupRowsByRoleId((grants || []) as UiGrantRow[], ids);
  const grantsByRole: Record<string, UiGrantRow[]> = {};
  for (const [roleId, rows] of grantsByRoleMap.entries()) grantsByRole[roleId] = rows;

  let hasGlobalAllow = false;
  let hasGlobalDeny = false;
  const appIDs = new Set<string>();
  const resourceIDs = new Set<string>();
  const appModesById = new Map<string, Set<'allow' | 'deny'>>();
  const resourceModesByKey = new Map<string, Set<'allow' | 'deny'>>();
  const sortGrantModes = (modes: Iterable<'allow' | 'deny'>): Array<'allow' | 'deny'> =>
    Array.from(new Set(modes)).sort((a, b) => a.localeCompare(b)) as Array<'allow' | 'deny'>;

  for (const g of grants || []) {
    const mode = g.Allow === false ? 'deny' : 'allow';
    const appID = normalizeScopeRefId(g.MetaApplicationId);
    const uiID = normalizeUiResourceId(g.MetaUiResourceId);
    if (!appID && !uiID) {
      if (mode === 'deny') hasGlobalDeny = true;
      else hasGlobalAllow = true;
      continue;
    }

    if (appID) {
      appIDs.add(appID);
      if (!appModesById.has(appID)) appModesById.set(appID, new Set());
      appModesById.get(appID)!.add(mode);
    }
    if (uiID) {
      resourceIDs.add(uiID);
      if (!resourceModesByKey.has(uiID)) resourceModesByKey.set(uiID, new Set());
      resourceModesByKey.get(uiID)!.add(mode);
    }
  }

  if (!hasGlobalAllow && !hasGlobalDeny && appIDs.size === 0 && resourceIDs.size === 0) {
    const empty = emptyUiExpansion();
    empty.grantsByRole = grantsByRole;
    if (state) state[cacheKey] = empty;
    return empty;
  }

  const byId = new Map<string, Partial<MetaUiResourceModel>>();
  const mergeRows = (rows: Array<Partial<MetaUiResourceModel>>) => {
    for (const row of rows || []) {
      const id = normalizeUiResourceId(row?.Id);
      if (!id) continue;
      if (!byId.has(id)) byId.set(id, row);
    }
  };

  if (hasGlobalAllow || hasGlobalDeny) {
    const allRows = await MetaUiResource.Search([], {
      fields: ['Id', 'Name', 'MetaApplicationId', 'Requires'],
      limit: 100000,
    });
    mergeRows((allRows || []) as Array<Partial<MetaUiResourceModel>>);
  } else {
    const appIDList = uniqStrings(Array.from(appIDs));
    const resourceIDList = uniqStrings(Array.from(resourceIDs));
    const promises: Array<Promise<Array<Partial<MetaUiResourceModel>>>> = [];

    if (appIDList.length > 0) {
      promises.push(
        MetaUiResource.Search(
          { And: [['MetaApplicationId', 'in', appIDList]] },
          { fields: ['Id', 'Name', 'MetaApplicationId', 'Requires'], limit: 100000 }
        ) as Promise<Array<Partial<MetaUiResourceModel>>>
      );
    }

    if (resourceIDList.length > 0) {
      promises.push(
        MetaUiResource.Search(
          {
            Or: [
              ['Id', 'in', resourceIDList],
              ['Name', 'in', resourceIDList],
            ],
          },
          { fields: ['Id', 'Name', 'MetaApplicationId', 'Requires'], limit: 100000 }
        ) as Promise<Array<Partial<MetaUiResourceModel>>>
      );
    }

    const results = await Promise.all(promises);
    for (const rows of results) {
      mergeRows(rows);
    }
  }

  const resources = Array.from(byId.values());
  const appModesRecord: Record<string, Array<'allow' | 'deny'>> = {};
  for (const [key, value] of appModesById.entries()) {
    appModesRecord[key] = sortGrantModes(value);
  }

  const resourceModesRecord: Record<string, Array<'allow' | 'deny'>> = {};
  for (const [key, value] of resourceModesByKey.entries()) {
    resourceModesRecord[key] = sortGrantModes(value);
  }

  const out: UiGrantExpansion = {
    resources,
    grantsByRole,
    hasGlobalAllow,
    hasGlobalDeny,
    appModesById: appModesRecord,
    resourceModesByKey: resourceModesRecord,
  };
  if (state) state[cacheKey] = out;
  return out;
}

function packMethodForRole(
  methodRows: MethodAccessRow[],
  uiRows: UiGrantRow[],
  target: MethodAccessTarget,
  matchingResources: UiResourceRef[]
): PackMethodDecision {
  return evaluatePackMethod(methodRows, uiRows, target, matchingResources);
}

/**
 * Evaluate person-level Method: each role pack decides, then allow-union.
 */
export async function evaluatePersonMethodAccess(
  roleIds: string[],
  accessMeta: {
    modelId: string;
    irServiceId: string;
    irApplicationId: string;
    scopeOr: UntypedQueryCondition[];
    modelKey: string;
    methodLower: string;
  }
): Promise<MethodAccessDecision> {
  const ids = sortStrings(uniqStrings(roleIds || []));
  if (ids.length === 0) {
    return { allowed: false, reason: 'method_access_no_manual_rule', hitRuleIds: [] };
  }
  const target: MethodAccessTarget = {
    irServiceId: accessMeta.irServiceId,
    modelId: accessMeta.modelId,
    irApplicationId: accessMeta.irApplicationId,
  };
  const methodByRole = await loadMethodRowsByRole(ids, accessMeta.scopeOr);
  const packs: PackMethodDecision[] = [];
  for (const roleId of ids) {
    const manual = evaluatePackManualMethod(methodByRole.get(roleId) || [], target);
    if (manual.decision === 'allow') {
      packs.push({ decision: 'allow', source: 'manual', hitRuleIds: manual.hitRuleIds, reason: 'method_access_allow' });
    } else if (manual.decision === 'deny') {
      packs.push({ decision: 'deny', source: 'manual', hitRuleIds: manual.hitRuleIds, reason: 'method_access_deny' });
    }
  }
  if (packs.length === 0) {
    return { allowed: false, reason: 'method_access_no_manual_rule', hitRuleIds: [] };
  }
  const person = unionPersonMethod(packs);
  return { allowed: person.allowed, reason: person.reason, hitRuleIds: person.hitRuleIds };
}

/**
 * Evaluate whether a role pack allows a Requires key from manual Method rules.
 */
export async function evaluatePackRequireAllowed(
  roleId: string,
  requireKey: string,
  methodRows: MethodAccessRow[],
  uiRows: UiGrantRow[],
  catalogResources: Array<Partial<MetaUiResourceModel>>
): Promise<boolean> {
  const reqs = String(requireKey || '').trim();
  if (!reqs) return true;
  const meta = await resolveRequireAccessMeta(reqs);
  if (!meta) return false;
  return packMethodForRole(methodRows, uiRows, meta.target, []).decision === 'allow';
}

/**
 * Evaluate whether a role pack manually allows a Requires key.
 * ACTION Requires lighting uses this so a sibling UI grant cannot reverse-grant the action.
 */
export async function evaluatePackManualRequireAllowed(
  requireKey: string,
  methodRows: MethodAccessRow[]
): Promise<boolean> {
  const reqs = String(requireKey || '').trim();
  if (!reqs) return true;
  const meta = await resolveRequireAccessMeta(reqs);
  if (!meta) return false;
  return evaluatePackManualMethod(methodRows, meta.target).decision === 'allow';
}

/**
 * Evaluate person-level Method for a Requires key used by ACTION brakes.
 */
export async function evaluatePersonRequireAllowed(
  roleIds: string[],
  requireKey: string,
  methodByRole: Map<string, MethodAccessRow[]>,
  uiByRole: Record<string, UiGrantRow[]>,
  catalogResources: Array<Partial<MetaUiResourceModel>>
): Promise<boolean> {
  const ids = sortStrings(uniqStrings(roleIds || []));
  if (ids.length === 0) return false;
  const meta = await resolveRequireAccessMeta(requireKey);
  if (!meta) return false;
  const packs = ids.map(roleId =>
    packMethodForRole(methodByRole.get(roleId) || [], uiByRole[roleId] || [], meta.target, [])
  );
  return unionPersonMethod(packs).allowed;
}

/**
 * Person-level manual Method for a Requires key. `none` means no pack has a matching manual row.
 */
export async function evaluatePersonManualRequireDecision(
  roleIds: string[],
  requireKey: string,
  methodByRole: Map<string, MethodAccessRow[]>
): Promise<'allow' | 'deny' | 'none'> {
  const reqs = String(requireKey || '').trim();
  if (!reqs) return 'allow';
  const ids = sortStrings(uniqStrings(roleIds || []));
  if (ids.length === 0) return 'deny';
  const meta = await resolveRequireAccessMeta(reqs);
  if (!meta) return 'none';
  let denied = false;
  for (const roleId of ids) {
    const manual = evaluatePackManualMethod(methodByRole.get(roleId) || [], meta.target);
    if (manual.decision === 'allow') return 'allow';
    if (manual.decision === 'deny') denied = true;
  }
  return denied ? 'deny' : 'none';
}

/**
 * Evaluate UI-derived Method after per-resource specificity and same-pack aggregation.
 */
export async function evaluateUiDerivedMethodDecision(
  roleIds: string[],
  modelKey: string,
  methodLower: string
): Promise<{ allowed: boolean; denied: boolean; hitRuleIds: string[]; reason: string }> {
  const mkey = String(modelKey || '').trim();
  const m = String(methodLower || '')
    .trim()
    .toLowerCase();
  if (!mkey || !m) {
    return { allowed: false, denied: false, hitRuleIds: [], reason: 'method_access_ui_no_match' };
  }

  const expansion = await loadUiGrantExpansionForRoles(roleIds);
  const matching = matchingUiResourcesForMethod(expansion.resources || [], mkey, m);
  const ids = sortStrings(uniqStrings(roleIds || []));
  const packs = ids.map(roleId => evaluatePackUiDerivedMethod(expansion.grantsByRole[roleId] || [], matching));
  const person = unionPersonMethod(packs);
  if (person.reason === 'method_access_ui_allow') {
    return { allowed: true, denied: false, hitRuleIds: person.hitRuleIds, reason: person.reason };
  }
  if (person.reason === 'method_access_ui_deny') {
    return { allowed: false, denied: true, hitRuleIds: person.hitRuleIds, reason: person.reason };
  }
  return { allowed: false, denied: false, hitRuleIds: [], reason: 'method_access_ui_no_match' };
}
