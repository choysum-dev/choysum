// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, getCurrentInstance, type ComputedRef, type MaybeRefOrGetter, toValue } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  lookupModelDetail,
  resolveModelDetailTarget,
  syncModelRouteIndexFromRouter,
} from '@/web/web/navigation/modelRouteIndex';
import { openRelatedRecord } from '@/web/web/navigation/openRelatedRecord';
import type { DetailPathTarget } from '@/web/web/navigation/detailPath';

export type UseRelationDisplayOpenOpts = {
  /** Relation target model (e.g. base.Currency). */
  targetModel: MaybeRefOrGetter<string | null | undefined>;
  /** Explicit override: true/false; omit → listener or model-route detail. */
  valueClickable?: MaybeRefOrGetter<boolean | undefined>;
};

/**
 * Display-mode open for M2O / M2ORef: clickable when a host listens for value-click
 * or the model-route index has a detail route for the relation model.
 */
export function useRelationDisplayOpen(opts: UseRelationDisplayOpenOpts): {
  isValueClickable: ComputedRef<boolean>;
  hasValueClickListener: ComputedRef<boolean>;
  tryOpenRelated: (id: string, row?: Record<string, unknown> | null) => boolean;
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

  const hasValueClickListener = computed<boolean>(() => {
    const p = (vm?.vnode.props || {}) as Record<string, unknown>;
    return Boolean(p.onValueClick || p['onValue-click']);
  });

  const isValueClickable = computed<boolean>(() => {
    const forced = toValue(opts.valueClickable);
    if (forced === true) return true;
    if (forced === false) return false;
    if (hasValueClickListener.value) return true;
    const model = String(toValue(opts.targetModel) || '').trim();
    if (!model || !router) return false;
    syncModelRouteIndexFromRouter(router);
    return lookupModelDetail(model) != null;
  });

  function tryOpenRelated(id: string, row?: Record<string, unknown> | null): boolean {
    if (!router) return false;
    const model = String(toValue(opts.targetModel) || '').trim();
    if (!model || !id) return false;
    syncModelRouteIndexFromRouter(router);
    const to: DetailPathTarget | null = resolveModelDetailTarget(model, row || { Id: id }, {
      meta: route?.meta,
      routeParams: route?.params as Record<string, unknown> | undefined,
    });
    if (to == null) return false;
    openRelatedRecord({ router, to: to as string | Record<string, unknown> });
    return true;
  }

  return { isValueClickable, hasValueClickListener, tryOpenRelated };
}
