// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, watch, type ComputedRef } from 'vue';
import { useRoute } from 'vue-router';
import type { QueryCondition } from '@/core/service/api/query';
import { decodeForcedCondition } from '@/web/web/navigation/forcedConditionQuery';
import { stableStringify } from '@/web/web/query/planner';

type QueryStateHost = {
  state?: { queryState?: Record<string, unknown> };
};

export type UseRouteForcedConditionResult = {
  /** Decoded route.query.condition, or undefined when absent/illegal. */
  forcedCondition: ComputedRef<QueryCondition<any> | undefined>;
};

/**
 * Align a model store's queryState.forcedCondition with the effective hard domain.
 * Clears the stored key when condition is undefined (menu entry).
 * When the value changes, resets pagination offset so a later apply still page-resets
 * even though the store baseline already matches the override.
 */
export function syncStoreForcedCondition(
  store: QueryStateHost | null | undefined,
  condition: QueryCondition<any> | undefined,
): void {
  const qs = store?.state?.queryState;
  if (!qs || typeof qs !== 'object') return;
  const prev = qs.forcedCondition;
  const changed = stableStringify(prev) !== stableStringify(condition);
  if (condition === undefined) {
    delete qs.forcedCondition;
  } else {
    qs.forcedCondition = condition;
  }
  if (!changed) return;
  const pagination = qs.pagination as { limit?: unknown; offset?: unknown } | undefined;
  if (!pagination || typeof pagination !== 'object') return;
  const offset = Number(pagination.offset);
  if (!Number.isFinite(offset) || offset === 0) return;
  const limitRaw = Number(pagination.limit);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 20;
  qs.pagination = { ...pagination, limit, offset: 0 };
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
