// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, getCurrentInstance, type ComputedRef, type MaybeRefOrGetter, toValue } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  lookupModelDetail,
  resolveDetailTo,
  syncModelRouteIndexFromRouter,
  type DetailToProp,
} from '@/web/web/navigation/modelRouteIndex';
import { openRelatedRecord } from '@/web/web/navigation/openRelatedRecord';

export type UseRelationTableDisplayOpenOpts = {
  /**
   * false = off; omit = relation model-route index; template/factory = override.
   */
  detailTo: MaybeRefOrGetter<DetailToProp>;
  /** Relation target model (e.g. auth.Session). Used when detailTo is omitted. */
  targetModel: MaybeRefOrGetter<string | null | undefined>;
  /** When false, row click does not navigate (Form edit / inline table). */
  enabled: MaybeRefOrGetter<boolean>;
};

/** True when the host passed a usable detailTo override. */
export function hasDeclaredDetailTo(detailTo: DetailToProp): boolean {
  if (detailTo == null || detailTo === false) return false;
  if (typeof detailTo === 'string') return detailTo.trim() !== '';
  return typeof detailTo === 'function';
}

/**
 * Unwrap a table row-click payload to the related record.
 */
export function relationTableRowRecord(
  payload: { rowData?: unknown } | null | undefined,
): Record<string, unknown> | null {
  const raw = payload?.rowData;
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  if (row.payload && typeof row.payload === 'object') return row.payload as Record<string, unknown>;
  if (row.raw && typeof row.raw === 'object') return row.raw as Record<string, unknown>;
  return row;
}

/**
 * Display-mode open for nested O2M / M2M tables.
 * Omit resolves the relation model-route index; false turns navigation off;
 * a host `@row-click` listener takes over like M2O `value-click`.
 */
export function useRelationTableDisplayOpen(opts: UseRelationTableDisplayOpenOpts): {
  isOpenable: ComputedRef<boolean>;
  hasRowClickListener: ComputedRef<boolean>;
  tryOpenRow: (row: Record<string, unknown> | null | undefined) => boolean;
} {
  const vm = getCurrentInstance();
  let router: ReturnType<typeof useRouter> | null = null;
  let route: ReturnType<typeof useRoute> | null = null;
  try {
    router = useRouter();
    route = useRoute();
  } catch {
    router = null;
    route = null;
  }

  const hasRowClickListener = computed<boolean>(() => {
    const p = (vm?.vnode.props || {}) as Record<string, unknown>;
    return Boolean(p.onRowClick || p['onRow-click']);
  });

  const isOpenable = computed<boolean>(() => {
    if (!toValue(opts.enabled)) return false;
    if (!router) return false;
    if (hasRowClickListener.value) return true;
    const prop = toValue(opts.detailTo);
    if (prop === false) return false;
    if (hasDeclaredDetailTo(prop)) return true;
    const model = String(toValue(opts.targetModel) || '').trim();
    if (!model) return false;
    syncModelRouteIndexFromRouter(router);
    return lookupModelDetail(model) != null;
  });

  /** Resolve the detail target and open it; false when gated, a host listens, or the row has no Id. */
  function tryOpenRow(row: Record<string, unknown> | null | undefined): boolean {
    if (!toValue(opts.enabled) || !router || !row) return false;
    if (hasRowClickListener.value) return false;
    if (toValue(opts.detailTo) === false) return false;
    syncModelRouteIndexFromRouter(router);
    const to = resolveDetailTo({
      prop: toValue(opts.detailTo),
      model: String(toValue(opts.targetModel) || '').trim() || null,
      row,
      meta: route?.meta,
      routeParams: route?.params as Record<string, unknown> | undefined,
    });
    if (to == null) return false;
    openRelatedRecord({ router, to: to as string | Record<string, unknown> });
    return true;
  }

  return { isOpenable, hasRowClickListener, tryOpenRow };
}
