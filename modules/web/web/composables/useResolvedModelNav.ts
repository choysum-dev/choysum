// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue';
import { useRoute, useRouter, type RouteLocationRaw, type Router } from 'vue-router';
import {
  resolveCreateTo,
  resolveDetailTo,
  syncModelRouteIndexFromRouter,
  type CreateToProp,
  type DetailToProp,
} from '@/web/web/navigation/modelRouteIndex';
import type { DetailPathTarget } from '@/web/web/navigation/detailPath';

function tryRouter(): Router | null {
  try {
    return useRouter();
  } catch {
    return null;
  }
}

function tryRoute(): ReturnType<typeof useRoute> | null {
  try {
    return useRoute();
  } catch {
    return null;
  }
}

/**
 * Resolve create navigation: createTo prop (false=off, value=override, omit=model index).
 */
export function useResolvedCreateTo(
  propCreateTo: MaybeRefOrGetter<CreateToProp>,
  model: MaybeRefOrGetter<string | null | undefined>,
): ComputedRef<RouteLocationRaw | undefined> {
  const router = tryRouter();
  const route = tryRoute();
  return computed(() => {
    if (router) syncModelRouteIndexFromRouter(router);
    return resolveCreateTo({
      prop: toValue(propCreateTo),
      model: toValue(model),
      meta: route?.meta,
      routeParams: route?.params as Record<string, unknown> | undefined,
    });
  });
}

/**
 * Resolve detail target for a row using detailTo prop + model index.
 */
export function resolveDetailToForRow(
  propDetailTo: DetailToProp,
  model: string | null | undefined,
  row: Record<string, unknown> | null | undefined,
  opts?: { meta?: unknown; routeParams?: Record<string, unknown>; router?: Router },
): DetailPathTarget | null {
  // Collection hosts that hide create never evaluate resolvedCreateTo; sync here
  // so an omitted detailTo can still resolve from the live route table.
  if (opts?.router) syncModelRouteIndexFromRouter(opts.router);
  return resolveDetailTo({
    prop: propDetailTo,
    model,
    row,
    meta: opts?.meta,
    routeParams: opts?.routeParams,
  });
}
