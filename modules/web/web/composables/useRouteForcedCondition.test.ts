// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { encodeForcedCondition, FORCED_QUERY_KEY } from '@/web/web/navigation/forcedConditionQuery';
import {
  resolveEffectiveForcedCondition,
  syncStoreForcedCondition,
  vnodeHasExplicitForcedConditionProp,
} from './useRouteForcedCondition';

test('syncStoreForcedCondition writes and clears queryState.forcedCondition', () => {
  const store = { state: { queryState: { forcedCondition: ['X', '=', 1] as any } } };
  syncStoreForcedCondition(store, ['UserId', '=', 'u1'] as any);
  expect(store.state.queryState.forcedCondition).toEqual(['UserId', '=', 'u1']);
  syncStoreForcedCondition(store, undefined);
  expect(store.state.queryState.forcedCondition).toBeUndefined();
  expect(Object.prototype.hasOwnProperty.call(store.state.queryState, 'forcedCondition')).toBe(
    false,
  );
});

test('syncStoreForcedCondition resets pagination offset when condition changes', () => {
  const store = {
    state: {
      queryState: {
        forcedCondition: ['UserId', '=', 'a'] as any,
        pagination: { limit: 40, offset: 80 },
      },
    },
  };
  syncStoreForcedCondition(store, ['UserId', '=', 'b'] as any);
  expect(store.state.queryState.pagination).toEqual({ limit: 40, offset: 0 });
  syncStoreForcedCondition(store, ['UserId', '=', 'b'] as any);
  expect(store.state.queryState.pagination.offset).toBe(0);
});

test('resolveEffectiveForcedCondition prefers explicit prop including undefined clear', () => {
  const routeQuery = {
    [FORCED_QUERY_KEY]: encodeForcedCondition(['UserId', '=', 'from-route'] as any)!,
  };
  expect(
    resolveEffectiveForcedCondition({
      hasExplicitProp: true,
      explicitProp: ['UserId', '=', 'from-prop'] as any,
      routeQuery,
    }),
  ).toEqual(['UserId', '=', 'from-prop']);
  expect(
    resolveEffectiveForcedCondition({
      hasExplicitProp: true,
      explicitProp: undefined,
      routeQuery,
    }),
  ).toBeUndefined();
  expect(
    resolveEffectiveForcedCondition({
      hasExplicitProp: false,
      explicitProp: undefined,
      routeQuery,
    }),
  ).toEqual(['UserId', '=', 'from-route']);
});

test('vnodeHasExplicitForcedConditionProp detects camel and kebab keys', () => {
  expect(vnodeHasExplicitForcedConditionProp(undefined)).toBe(false);
  expect(vnodeHasExplicitForcedConditionProp({ forcedCondition: undefined })).toBe(true);
  expect(vnodeHasExplicitForcedConditionProp({ 'forced-condition': null })).toBe(true);
  expect(vnodeHasExplicitForcedConditionProp({ store: {} })).toBe(false);
});
