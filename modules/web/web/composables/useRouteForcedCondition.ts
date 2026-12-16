// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, watch, type ComputedRef } from 'vue';
import { useRoute } from 'vue-router';
import type { QueryCondition } from '@/core/service/api/query';
import { decodeForcedCondition } from '@/web/web/navigation/forcedConditionQuery';

type QueryStateHost = {
  state?: { queryState?: Record<string, unknown> };
};

export type UseRouteForcedConditionResult = {
  /** Decoded route.query.condition, or undefined when absent/illegal. */
  forcedCondition: ComputedRef<QueryCondition<any> | undefined>;
};

/**
 * Align a model store's queryState.forcedCondition with route.query.condition.
 * Clears the stored hard domain when the query key is missing (menu entry).
 */
export function syncStoreForcedCondition(
  store: QueryStateHost | null | undefined,
  condition: QueryCondition<any> | undefined,
): void {
  const qs = store?.state?.queryState;
  if (!qs || typeof qs !== 'object') return;
  qs.forcedCondition = condition;
}

/**
 * Read platform `condition` query and optionally keep a shared collection store in sync.
 */
export function useRouteForcedCondition(
  store?: QueryStateHost | null,
): UseRouteForcedConditionResult {
  let route: ReturnType<typeof useRoute> | null = null;
  try {
    route = useRoute();
  } catch {
    route = null;
  }

  const forcedCondition = computed(() =>
    route ? decodeForcedCondition(route.query as Record<string, unknown>) : undefined,
  );

  if (store) {
    watch(
      forcedCondition,
      (fc) => {
        syncStoreForcedCondition(store, fc);
      },
      { immediate: true },
    );
  }

  return { forcedCondition };
}

/**
 * Prefer an explicitly passed forcedCondition prop; otherwise use route.query.condition.
 */
export function resolveEffectiveForcedCondition(args: {
  hasExplicitProp: boolean;
  explicitProp?: QueryCondition<any> | QueryCondition<any>[] | null;
  routeQuery?: Record<string, unknown> | null;
}): QueryCondition<any> | QueryCondition<any>[] | undefined {
  if (args.hasExplicitProp) {
    const v = args.explicitProp;
    return v == null ? undefined : v;
  }
  return decodeForcedCondition(args.routeQuery ?? undefined);
}

/** vnode.props key set includes camel or kebab forcedCondition. */
export function vnodeHasExplicitForcedConditionProp(
  vnodeProps: Record<string, unknown> | null | undefined,
): boolean {
  if (!vnodeProps || typeof vnodeProps !== 'object') return false;
  return (
    Object.prototype.hasOwnProperty.call(vnodeProps, 'forcedCondition') ||
    Object.prototype.hasOwnProperty.call(vnodeProps, 'forced-condition')
  );
}
