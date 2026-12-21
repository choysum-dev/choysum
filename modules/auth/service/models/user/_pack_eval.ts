// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { normalizeRefId, normalizeRpcRequireKey } from '@/core/service/utils/normalization';
import { maybeId, normalizeScopeRefId, normalizeUiResourceId } from './_authz_shared';

export type PackMode = 'allow' | 'deny';

export type MethodAccessTarget = {
  irServiceId: string;
  modelId: string;
  irApplicationId: string;
};

export type MethodAccessRow = {
  Id?: unknown;
  RoleId?: unknown;
  MetaServiceId?: unknown;
  MetaModelId?: unknown;
  MetaApplicationId?: unknown;
  Allow?: unknown;
  Source?: unknown;
};

export type UiGrantRow = {
  RoleId?: unknown;
  MetaApplicationId?: unknown;
  MetaUiResourceId?: unknown;
  Allow?: unknown;
};

export type UiResourceRef = {
  dbId: string;
  resourceId: string;
  appId: string;
};

export type UiScopeLayer = 'resource' | 'app' | 'global';

export type PackDecision = {
  decision: PackMode | 'none';
  hitRuleIds: string[];
  layer?: UiScopeLayer;
};

export type PackMethodDecision = {
  decision: 'allow' | 'deny';
  source: 'manual' | 'ui' | 'none';
  hitRuleIds: string[];
  reason: string;
};

export type PersonMethodDecision = {
  allowed: boolean;
  reason: string;
  hitRuleIds: string[];
};

function uniqSorted(ids: string[]): string[] {
  return Array.from(new Set(ids.filter(Boolean))).sort();
}

function rowAllowMode(allow: unknown): PackMode {
  return allow === true ? 'allow' : 'deny';
}

function uiRowAllowMode(allow: unknown): PackMode {
  return allow === false ? 'deny' : 'allow';
}

/**
 * Resolve RoleId from a Search row. Unit stubs that omit RoleId attach to the
 * only requested role so existing single-role fixtures keep working.
 */
export function roleIdFromRow(rowRoleId: unknown, fallbackRoleIds: string[]): string {
  const id = maybeId(rowRoleId) || normalizeRefId(rowRoleId) || '';
  if (id) return id;
  if (fallbackRoleIds.length === 1) return String(fallbackRoleIds[0] || '').trim();
  return '';
}

/**
 * Group Search rows by RoleId. Rows without a resolvable RoleId are dropped
 * unless a single fallback role is available.
 */
export function groupRowsByRoleId<T extends { RoleId?: unknown }>(
  rows: T[] | null | undefined,
  fallbackRoleIds: string[]
): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows || []) {
    const roleId = roleIdFromRow(row?.RoleId, fallbackRoleIds);
    if (!roleId) continue;
    const xs = out.get(roleId) || [];
    xs.push(row);
    out.set(roleId, xs);
  }
  return out;
}

/**
 * Same-scope deny-wins. Empty input means this scope has no decision.
 */
export function decideScopeModes(modes: PackMode[]): PackMode | undefined {
  if (!modes.length) return undefined;
  if (modes.some(m => m === 'deny')) return 'deny';
  if (modes.some(m => m === 'allow')) return 'allow';
  return undefined;
}

/**
 * More-specific layer wins. Each layer is the set of modes at that scope.
 */
export function decideSpecificity(layers: PackMode[][]): PackMode | undefined {
  for (const layer of layers) {
    const decided = decideScopeModes(layer);
    if (decided) return decided;
  }
  return undefined;
}

function methodRowScope(row: MethodAccessRow): 'service' | 'model' | 'app' | 'global' | null {
  const sid = normalizeScopeRefId(row.MetaServiceId);
  const mid = normalizeScopeRefId(row.MetaModelId);
  const aid = normalizeScopeRefId(row.MetaApplicationId);
  if (sid && !mid && !aid) return 'service';
  if (!sid && mid && !aid) return 'model';
  if (!sid && !mid && aid) return 'app';
  if (!sid && !mid && !aid) return 'global';
  return null;
}

function methodRowMatches(row: MethodAccessRow, target: MethodAccessTarget): boolean {
  const scope = methodRowScope(row);
  if (!scope) return false;
  if (scope === 'service') return normalizeScopeRefId(row.MetaServiceId) === target.irServiceId;
  if (scope === 'model') return normalizeScopeRefId(row.MetaModelId) === target.modelId;
  if (scope === 'app') {
    return !!target.irApplicationId && normalizeScopeRefId(row.MetaApplicationId) === target.irApplicationId;
  }
  return true;
}

function collectHits(rows: MethodAccessRow[], mode: PackMode): string[] {
  const ids: string[] = [];
  for (const row of rows) {
    if (rowAllowMode(row.Allow) !== mode) continue;
    const id = String(row.Id ?? '').trim();
    if (id) ids.push(id);
  }
  return uniqSorted(ids);
}

/**
 * Pack-internal manual Method decision: Service > Model > Application > Global.
 */
export function evaluatePackManualMethod(rows: MethodAccessRow[], target: MethodAccessTarget): PackDecision {
  const matching = (rows || []).filter(r => String(r.Source || 'manual').toLowerCase() !== 'ui' && methodRowMatches(r, target));
  const byScope: Record<'service' | 'model' | 'app' | 'global', MethodAccessRow[]> = {
    service: [],
    model: [],
    app: [],
    global: [],
  };
  for (const row of matching) {
    const scope = methodRowScope(row);
    if (scope) byScope[scope].push(row);
  }
  const layers: PackMode[][] = [
    byScope.service.map(r => rowAllowMode(r.Allow)),
    byScope.model.map(r => rowAllowMode(r.Allow)),
    byScope.app.map(r => rowAllowMode(r.Allow)),
    byScope.global.map(r => rowAllowMode(r.Allow)),
  ];
  const decided = decideSpecificity(layers);
  if (!decided) return { decision: 'none', hitRuleIds: [] };
  const decidingRows =
    [byScope.service, byScope.model, byScope.app, byScope.global].find(xs => decideScopeModes(xs.map(r => rowAllowMode(r.Allow)))) ||
    [];
  return { decision: decided, hitRuleIds: collectHits(decidingRows, decided) };
}

function uiGrantScope(row: UiGrantRow): 'resource' | 'app' | 'global' | null {
  const appId = normalizeScopeRefId(row.MetaApplicationId);
  const resourceId = normalizeUiResourceId(row.MetaUiResourceId);
  if (!appId && resourceId) return 'resource';
  if (appId && !resourceId) return 'app';
  if (!appId && !resourceId) return 'global';
  return null;
}

function uiGrantMatchesResource(row: UiGrantRow, resource: UiResourceRef): boolean {
  const scope = uiGrantScope(row);
  if (scope === 'global') return true;
  if (scope === 'app') return !!resource.appId && normalizeScopeRefId(row.MetaApplicationId) === resource.appId;
  if (scope === 'resource') {
    const grantId = normalizeUiResourceId(row.MetaUiResourceId);
    return !!grantId && (grantId === resource.dbId || grantId === resource.resourceId);
  }
  return false;
}

/**
 * Pack-internal UI decision for one resource: resource > application > global.
 */
export function evaluatePackUiResource(rows: UiGrantRow[], resource: UiResourceRef): PackDecision {
  const matching = (rows || []).filter(r => uiGrantMatchesResource(r, resource));
  const resourceRows = matching.filter(r => uiGrantScope(r) === 'resource');
  const appRows = matching.filter(r => uiGrantScope(r) === 'app');
  const globalRows = matching.filter(r => uiGrantScope(r) === 'global');
  const layers: PackMode[][] = [
    resourceRows.map(r => uiRowAllowMode(r.Allow)),
    appRows.map(r => uiRowAllowMode(r.Allow)),
    globalRows.map(r => uiRowAllowMode(r.Allow)),
  ];
  const decided = decideSpecificity(layers);
  if (!decided) return { decision: 'none', hitRuleIds: [] };
  const layerRows: Array<{ layer: UiScopeLayer; rows: UiGrantRow[] }> = [
    { layer: 'resource', rows: resourceRows },
    { layer: 'app', rows: appRows },
    { layer: 'global', rows: globalRows },
  ];
  const deciding = layerRows.find(item => decideScopeModes(item.rows.map(r => uiRowAllowMode(r.Allow))));
  const ids: string[] = [];
  for (const row of deciding?.rows || []) {
    if (uiRowAllowMode(row.Allow) !== decided) continue;
    const id = resource.dbId || normalizeUiResourceId(row.MetaUiResourceId);
    if (id) ids.push(id);
  }
  return {
    decision: decided,
    hitRuleIds: uniqSorted(ids.length ? ids : resource.dbId ? [resource.dbId] : []),
    layer: deciding?.layer,
  };
}

/**
 * Pack-internal UI-derived Method: per-resource specificity, then same-pack aggregation.
 * A resource-layer deny still vetoes the method. App/global denies are defaults and do
 * not veto another matching resource that specificity already allowed.
 */
export function evaluatePackUiDerivedMethod(rows: UiGrantRow[], resources: UiResourceRef[]): PackMethodDecision {
  let allowed = false;
  let resourceDenied = false;
  let defaultDenied = false;
  const allowHit: string[] = [];
  const denyHit: string[] = [];
  for (const resource of resources || []) {
    const decided = evaluatePackUiResource(rows, resource);
    if (decided.decision === 'deny') {
      denyHit.push(...(decided.hitRuleIds.length ? decided.hitRuleIds : resource.dbId ? [resource.dbId] : []));
      if (decided.layer === 'resource') resourceDenied = true;
      else defaultDenied = true;
      continue;
    }
    if (decided.decision === 'allow') {
      allowed = true;
      allowHit.push(...(decided.hitRuleIds.length ? decided.hitRuleIds : resource.dbId ? [resource.dbId] : []));
    }
  }
  if (resourceDenied) {
    return { decision: 'deny', source: 'ui', hitRuleIds: uniqSorted(denyHit), reason: 'method_access_ui_deny' };
  }
  if (allowed) {
    return { decision: 'allow', source: 'ui', hitRuleIds: uniqSorted(allowHit), reason: 'method_access_ui_allow' };
  }
  if (defaultDenied) {
    return { decision: 'deny', source: 'ui', hitRuleIds: uniqSorted(denyHit), reason: 'method_access_ui_deny' };
  }
  return { decision: 'deny', source: 'none', hitRuleIds: [], reason: 'method_access_ui_no_match' };
}

/**
 * Pack Method: manual specificity, otherwise UI derivation.
 */
export function evaluatePackMethod(
  methodRows: MethodAccessRow[],
  uiRows: UiGrantRow[],
  target: MethodAccessTarget,
  matchingUiResources: UiResourceRef[]
): PackMethodDecision {
  const manual = evaluatePackManualMethod(methodRows, target);
  if (manual.decision === 'allow') {
    return { decision: 'allow', source: 'manual', hitRuleIds: manual.hitRuleIds, reason: 'method_access_allow' };
  }
  if (manual.decision === 'deny') {
    return { decision: 'deny', source: 'manual', hitRuleIds: manual.hitRuleIds, reason: 'method_access_deny' };
  }
  const ui = evaluatePackUiDerivedMethod(uiRows, matchingUiResources);
  if (ui.source === 'none') {
    return { decision: 'deny', source: 'none', hitRuleIds: [], reason: 'method_access_ui_no_match' };
  }
  return ui;
}

/**
 * Person-level Method union and mixed-hit diagnostics.
 */
export function unionPersonMethod(packs: PackMethodDecision[]): PersonMethodDecision {
  const allowPacks = packs.filter(p => p.decision === 'allow');
  if (allowPacks.length > 0) {
    const manualAllows = allowPacks.filter(p => p.source === 'manual');
    if (manualAllows.length > 0) {
      return {
        allowed: true,
        reason: 'method_access_allow',
        hitRuleIds: uniqSorted(manualAllows.flatMap(p => p.hitRuleIds)),
      };
    }
    return {
      allowed: true,
      reason: 'method_access_ui_allow',
      hitRuleIds: uniqSorted(allowPacks.flatMap(p => p.hitRuleIds)),
    };
  }
  const manualDenies = packs.filter(p => p.source === 'manual' && p.decision === 'deny');
  if (manualDenies.length > 0) {
    return {
      allowed: false,
      reason: 'method_access_deny',
      hitRuleIds: uniqSorted(manualDenies.flatMap(p => p.hitRuleIds)),
    };
  }
  const uiDenies = packs.filter(p => p.source === 'ui' && p.decision === 'deny');
  if (uiDenies.length > 0) {
    return {
      allowed: false,
      reason: 'method_access_ui_deny',
      hitRuleIds: uniqSorted(uiDenies.flatMap(p => p.hitRuleIds)),
    };
  }
  return { allowed: false, reason: 'method_access_ui_no_match', hitRuleIds: [] };
}

/**
 * Parse an `rpc:/App.Model/Method` Requires key into model and method.
 */
export function parseRpcRequire(req: string): { modelKey: string; methodLower: string } | undefined {
  const k = normalizeRpcRequireKey(req);
  if (!k || !k.startsWith('rpc:/')) return undefined;
  const body = k.slice('rpc:/'.length);
  const parts = body.split('/');
  if (parts.length !== 2) return undefined;
  const modelKey = String(parts[0] || '').trim();
  const methodLower = String(parts[1] || '')
    .trim()
    .toLowerCase();
  if (!modelKey || !methodLower) return undefined;
  return { modelKey, methodLower };
}
