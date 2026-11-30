// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { RouteLocationRaw, RouteRecordNormalized, Router } from 'vue-router';
import {
  applyIdToPathTemplate,
  resolveDetailPath,
  type DetailPathProp,
  type DetailPathTarget,
} from './detailPath';

/** Collection surface kinds (ViewSwitcher / multi-view pages). */
export type ModelRouteViewKind = 'list' | 'kanban' | 'chart';

/** CRUD role for a route that declares meta.model. */
export type ModelRoutePageKind = 'collection' | 'record' | 'create';

export type ModelRouteRef = {
  name?: string | symbol | null;
  /** Absolute path template (may include :id / :application / …). */
  path: string;
  /** Optional disambiguation for multi-screen models (e.g. { application: 'partner' }). */
  scope?: Record<string, string>;
};

export type ModelRouteEntry = {
  collection: Partial<Record<ModelRouteViewKind, ModelRouteRef[]>>;
  create: ModelRouteRef[];
  detail: ModelRouteRef[];
};

export type ModelRouteScope = Record<string, string>;

export type ResolveModelNavParams = {
  /** Extra path params (merged over route params / meta-derived). */
  params?: Record<string, string>;
  /** Prefer scoped collection / create / detail entries when multiple exist. */
  scope?: ModelRouteScope;
};

const index = new Map<string, ModelRouteEntry>();
/** Invalidates when route count or name/path set changes (not count-only). */
let cachedRouteSignature = '';

function routeTableSignature(routes: readonly RouteRecordNormalized[]): string {
  return `${routes.length}\n${routes.map((r) => `${String(r.name ?? '')}|${r.path}`).join('\n')}`;
}

function emptyEntry(): ModelRouteEntry {
  return { collection: {}, create: [], detail: [] };
}

function trimModel(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * ModelRouteIndex keys are qualified (`base.Country`). Prefer store.fullModelName;
 * fall back to modelName for stubs that only set one field.
 */
export function modelRouteKeyFromStore(
  store: { fullModelName?: string; modelName?: string } | null | undefined,
): string {
  return trimModel(store?.fullModelName) || trimModel(store?.modelName);
}

function asScope(raw: unknown): ModelRouteScope | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: ModelRouteScope = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = String(k || '').trim();
    const val = String(v ?? '').trim();
    if (key && val) out[key] = val;
  }
  return Object.keys(out).length ? out : undefined;
}

function scopeMatches(ref: ModelRouteRef, want?: ModelRouteScope): boolean {
  if (!want || !Object.keys(want).length) {
    // Unscoped lookup prefers unscoped refs; scoped-only models still match later via pickRef.
    return !ref.scope || !Object.keys(ref.scope).length;
  }
  if (!ref.scope) return false;
  return Object.keys(want).every(k => ref.scope![k] === want[k]);
}

function pickRef(refs: ModelRouteRef[], scope?: ModelRouteScope): ModelRouteRef | null {
  if (!refs.length) return null;
  const scoped = scope && Object.keys(scope).length ? refs.filter(r => scopeMatches(r, scope)) : [];
  if (scoped.length === 1) return scoped[0]!;
  if (scoped.length > 1) return null; // ambiguous — caller must pass an explicit prop
  const unscoped = refs.filter(r => scopeMatches(r, undefined));
  if (unscoped.length === 1) return unscoped[0]!;
  if (unscoped.length > 1) return null;
  // No unscoped entry: if exactly one ref total and no scope requested, use it.
  if ((!scope || !Object.keys(scope).length) && refs.length === 1) return refs[0]!;
  return null;
}

function viewKindOf(meta: Record<string, unknown>): ModelRouteViewKind {
  const raw = typeof meta.viewKind === 'string' ? meta.viewKind.trim() : '';
  if (raw === 'kanban' || raw === 'chart' || raw === 'list') return raw;
  return 'list';
}

/**
 * Rebuild the model→route index from vue-router records (meta.model + pageKind).
 */
export function rebuildModelRouteIndex(routes: readonly RouteRecordNormalized[]): void {
  index.clear();
  for (const route of routes) {
    const meta = (route.meta || {}) as Record<string, unknown>;
    const model = trimModel(meta.model);
    if (!model) continue;
    const pageKind = String(meta.pageKind || '').trim() as ModelRoutePageKind | '';
    if (pageKind !== 'collection' && pageKind !== 'record' && pageKind !== 'create') continue;
    const path = String(route.path || '').trim();
    if (!path) continue;
    const ref: ModelRouteRef = {
      name: route.name,
      path,
      scope: asScope(meta.modelRouteScope),
    };
    const entry = index.get(model) || emptyEntry();
    if (pageKind === 'create') {
      entry.create.push(ref);
    } else if (pageKind === 'record') {
      entry.detail.push(ref);
    } else {
      const vk = viewKindOf(meta);
      const list = entry.collection[vk] || (entry.collection[vk] = []);
      list.push(ref);
    }
    index.set(model, entry);
  }
  cachedRouteSignature = routeTableSignature(routes);
}

/** Drop the index (tests). */
export function clearModelRouteIndex(): void {
  index.clear();
  cachedRouteSignature = '';
}

/** Snapshot for tests / debugging. */
export function getModelRouteEntry(model: string): ModelRouteEntry | undefined {
  const m = trimModel(model);
  return m ? index.get(m) : undefined;
}

/**
 * Sync index from a live router when the route table signature changes
 * (count or name/path set; modules add/replace routes over time).
 */
export function syncModelRouteIndexFromRouter(router: Router): void {
  if (!router || typeof router.getRoutes !== 'function') return;
  const routes = router.getRoutes();
  if (!Array.isArray(routes)) return;
  if (routeTableSignature(routes) !== cachedRouteSignature) {
    rebuildModelRouteIndex(routes);
  }
}

export function lookupModelCreate(model: string, scope?: ModelRouteScope): ModelRouteRef | null {
  const entry = getModelRouteEntry(model);
  return entry ? pickRef(entry.create, scope) : null;
}

export function lookupModelDetail(model: string, scope?: ModelRouteScope): ModelRouteRef | null {
  const entry = getModelRouteEntry(model);
  return entry ? pickRef(entry.detail, scope) : null;
}

export function lookupModelCollection(
  model: string,
  viewKind: ModelRouteViewKind = 'list',
  scope?: ModelRouteScope,
): ModelRouteRef | null {
  const entry = getModelRouteEntry(model);
  if (!entry) return null;
  return pickRef(entry.collection[viewKind] || [], scope);
}

/** Pull known application-like keys from route meta into path params. */
export function paramsFromRouteMeta(meta: unknown): Record<string, string> {
  if (!meta || typeof meta !== 'object') return {};
  const m = meta as Record<string, unknown>;
  const out: Record<string, string> = {};
  const scope = asScope(m.modelRouteScope);
  if (scope) Object.assign(out, scope);
  for (const key of [
    'appSettingApplication',
    'terminologyApplication',
    'propertyDefinitionApplication',
    'fieldDefaultApplication',
  ] as const) {
    const v = String(m[key] ?? '').trim();
    if (v && out.application == null) out.application = v;
  }
  return out;
}

function fillPathParams(template: string, params: Record<string, string>): string | null {
  let out = String(template || '').trim();
  if (!out) return null;
  const needed = out.match(/:([A-Za-z_][\w]*)/g) || [];
  for (const token of needed) {
    const key = token.slice(1);
    if (key === 'id') continue; // filled by applyIdToPathTemplate
    const val = params[key];
    if (val == null || val === '') return null;
    out = out.split(token).join(encodeURIComponent(val));
  }
  return out;
}

function mergeNavParams(
  opts?: ResolveModelNavParams & { meta?: unknown; routeParams?: Record<string, unknown> },
): Record<string, string> {
  return {
    ...paramsFromRouteMeta(opts?.meta),
    ...Object.fromEntries(
      Object.entries(opts?.routeParams || {}).map(([k, v]) => [k, String(v ?? '').trim()]),
    ),
    ...(opts?.params || {}),
  };
}

/** Scope for index lookup: explicit opts, else meta.modelRouteScope, else application param. */
function scopeForLookup(
  opts?: ResolveModelNavParams & { meta?: unknown; routeParams?: Record<string, unknown> },
): ModelRouteScope | undefined {
  if (opts?.scope && Object.keys(opts.scope).length) return opts.scope;
  const fromMeta = asScope(
    opts?.meta && typeof opts.meta === 'object'
      ? (opts.meta as Record<string, unknown>).modelRouteScope
      : undefined,
  );
  if (fromMeta) return fromMeta;
  const params = mergeNavParams(opts);
  const app = String(params.application || '').trim();
  return app ? { application: app } : undefined;
}

function locationFromRef(
  ref: ModelRouteRef,
  params: Record<string, string>,
): RouteLocationRaw | null {
  const filled = fillPathParams(ref.path, params);
  if (!filled) return null;
  if (ref.name != null && ref.name !== '' && !/:([A-Za-z_][\w]*)/.test(filled)) {
    // Only forward params that the path template declares (avoid leaking :id).
    const pathKeys = new Set(
      (ref.path.match(/:([A-Za-z_][\w]*)/g) || []).map((token) => token.slice(1)),
    );
    const namedParams: Record<string, string> = {};
    for (const key of pathKeys) {
      const val = params[key];
      if (val != null && val !== '') namedParams[key] = val;
    }
    return { name: ref.name as string, params: namedParams };
  }
  return filled;
}

/**
 * Resolve create navigation target from the model index (no prop override).
 */
export function resolveModelCreateLocation(
  model: string,
  opts?: ResolveModelNavParams & { meta?: unknown; routeParams?: Record<string, unknown> },
): RouteLocationRaw | null {
  const ref = lookupModelCreate(model, scopeForLookup(opts));
  if (!ref) return null;
  return locationFromRef(ref, mergeNavParams(opts));
}

/**
 * Resolve a collection surface (list / kanban / chart) from the model index.
 */
export function resolveModelCollectionLocation(
  model: string,
  viewKind: ModelRouteViewKind | string,
  opts?: ResolveModelNavParams & { meta?: unknown; routeParams?: Record<string, unknown> },
): RouteLocationRaw | null {
  const vk = String(viewKind || '').trim();
  if (vk !== 'list' && vk !== 'kanban' && vk !== 'chart') return null;
  const ref = lookupModelCollection(model, vk, scopeForLookup(opts));
  if (!ref) return null;
  return locationFromRef(ref, mergeNavParams(opts));
}

/**
 * ViewSwitcher index target for a kind (list / kanban / chart).
 * Escape paths belong on ChoyViewSwitcherOption.to, not route meta.
 */
export function resolveViewSwitchTo(
  meta: unknown,
  kind: string,
  opts?: ResolveModelNavParams & { routeParams?: Record<string, unknown> },
): RouteLocationRaw | undefined {
  if (!meta || typeof meta !== 'object') return undefined;
  const model = trimModel((meta as Record<string, unknown>).model);
  if (!model) return undefined;
  return (
    resolveModelCollectionLocation(model, kind, {
      meta,
      routeParams: opts?.routeParams,
      scope: opts?.scope,
      params: opts?.params,
    }) ?? undefined
  );
}

/**
 * Resolve detail target for a row / id from the model index.
 */
export function resolveModelDetailTarget(
  model: string,
  rowOrId: Record<string, unknown> | string | null | undefined,
  opts?: ResolveModelNavParams & { meta?: unknown; routeParams?: Record<string, unknown> },
): DetailPathTarget | null {
  const ref = lookupModelDetail(model, scopeForLookup(opts));
  if (!ref) return null;
  const row =
    typeof rowOrId === 'string'
      ? { Id: rowOrId }
      : rowOrId && typeof rowOrId === 'object'
        ? rowOrId
        : null;
  const id = String(row?.Id ?? row?.id ?? (typeof rowOrId === 'string' ? rowOrId : '')).trim();
  if (!id) return null;
  const params = { ...mergeNavParams(opts), id };
  const filled = fillPathParams(ref.path, params);
  if (!filled) return null;
  return applyIdToPathTemplate(filled, id);
}

export type CreateToProp = false | string | RouteLocationRaw | null | undefined;
export type DetailToProp = false | DetailPathProp | null | undefined;

/**
 * Three-state create resolution: false → off; override → use; omit → model index.
 */
export function resolveCreateTo(args: {
  prop: CreateToProp;
  model?: string | null;
  meta?: unknown;
  routeParams?: Record<string, unknown>;
  scope?: ModelRouteScope;
  params?: Record<string, string>;
}): RouteLocationRaw | undefined {
  if (args.prop === false) return undefined;
  if (args.prop !== undefined && args.prop !== null) {
    return args.prop as RouteLocationRaw;
  }
  const model = trimModel(args.model);
  if (!model) return undefined;
  return (
    resolveModelCreateLocation(model, {
      meta: args.meta,
      routeParams: args.routeParams,
      scope: args.scope,
      params: args.params,
    }) ?? undefined
  );
}

/**
 * Three-state detail resolution for a row.
 */
export function resolveDetailTo(args: {
  prop: DetailToProp;
  model?: string | null;
  row: Record<string, unknown> | null | undefined;
  meta?: unknown;
  routeParams?: Record<string, unknown>;
  scope?: ModelRouteScope;
  params?: Record<string, string>;
}): DetailPathTarget | null {
  if (args.prop === false) return null;
  if (args.prop !== undefined && args.prop !== null) {
    return resolveDetailPath(args.prop as DetailPathProp, args.row);
  }
  const model = trimModel(args.model);
  if (!model) return null;
  return resolveModelDetailTarget(model, args.row, {
    meta: args.meta,
    routeParams: args.routeParams,
    scope: args.scope,
    params: args.params,
  });
}
