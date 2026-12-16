// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { QueryCondition } from '@/core/service/api/query';
import {
  resolveModelCollectionLocation,
  syncModelRouteIndexFromRouter,
  type ModelRouteScope,
  type ModelRouteViewKind,
} from '@/web/web/navigation/modelRouteIndex';
import {
  encodeForcedCondition,
  mergeForcedIntoQuery,
} from '@/web/web/navigation/forcedConditionQuery';
import { openRelatedRecord } from '@/web/web/navigation/openRelatedRecord';

type RouterLike = {
  push: (to: string | Record<string, unknown>) => unknown;
  getRoutes?: () => unknown[];
};

export type OpenRelatedCollectionArgs = {
  router: RouterLike;
  /** Qualified model name (e.g. auth.Session). */
  model: string;
  /** Collection surface; defaults to list. */
  viewKind?: ModelRouteViewKind | string;
  /** Hard domain merged into route query.condition (not a clearable Search chip). */
  forcedCondition?: QueryCondition<any> | null;
  /** Prefer scoped collection entries when the model has multiple screens. */
  scope?: ModelRouteScope;
  /** Extra path params for templated collection routes. */
  params?: Record<string, string>;
  /** Extra query keys merged under forced (forced wins on key clash). */
  query?: Record<string, unknown>;
};

function trimModel(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * Open a model collection with an optional hard domain (Odoo-style related list).
 * Resolves the target via ModelRouteIndex; retains the source menu leaf like openRelatedRecord.
 * No-ops when model is blank or no collection route exists for the view kind.
 */
export function openRelatedCollection(args: OpenRelatedCollectionArgs): void {
  const model = trimModel(args.model);
  if (!model) return;

  if (typeof args.router.getRoutes === 'function') {
    try {
      syncModelRouteIndexFromRouter(args.router as Parameters<typeof syncModelRouteIndexFromRouter>[0]);
    } catch {
      // Index may already be seeded in tests; ignore sync failures.
    }
  }

  const viewKind = String(args.viewKind || 'list').trim() || 'list';
  const location = resolveModelCollectionLocation(model, viewKind, {
    scope: args.scope,
    params: args.params,
  });
  if (location == null) return;

  const forced = args.forcedCondition;
  if (forced != null && !encodeForcedCondition(forced)) {
    // Do not open an unscoped collection when the hard domain cannot be serialized.
    return;
  }

  const query = mergeForcedIntoQuery(
    args.query,
    forced === undefined ? undefined : forced,
  );

  const to: string | Record<string, unknown> =
    typeof location === 'string'
      ? { path: location, query }
      : { ...(location as Record<string, unknown>), query };

  openRelatedRecord({ router: args.router, to });
}
