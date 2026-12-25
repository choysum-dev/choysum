// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { encodeForcedCondition, FORCED_QUERY_KEY } from '@/web/web/navigation/forcedConditionQuery';
import { computeInitialAppliedFilters } from '@/web/web/query/utils/search/initialQueryState';
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue';
import * as VueRouter from 'vue-router';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import {
  appliedIncludesNotRevoked,
  ensureTokenDefaultFilters,
  stripNotRevokedFromAppliedFilters,
  isTokenIdPinnedRelatedEntry,
  isTokenRelatedCollectionEntry,
  shouldRestoreTokenNotRevokedOnRelatedEntry,
  tokenNotRevokedDefaultFilter,
  tokenRelatedDefaultsNeedUiRemount,
  useTokenCollectionSearchDefaults,
} from './token_search_defaults';

const _t = (s: string) => s;

test('tokenNotRevokedDefaultFilter is selected Revoked=false', () => {
  expect(tokenNotRevokedDefaultFilter(_t)).toEqual({
    name: 'Not Revoked',
    query: ['Revoked', '=', false],
    selected: true,
  });
});

test('tokenNotRevokedDefaultFilter uses helper translate when callers omit _t', () => {
  expect(tokenNotRevokedDefaultFilter().name).toBe('Not Revoked');
});

test('isTokenRelatedCollectionEntry reads platform condition query', () => {
  expect(isTokenRelatedCollectionEntry({})).toBe(false);
  expect(
    isTokenRelatedCollectionEntry({
      [FORCED_QUERY_KEY]: encodeForcedCondition(['UserId', '=', 'u1'] as any)!,
    }),
  ).toBe(true);
});

test('TokenId pin related entry does not restore Not Revoked', () => {
  const userPin = {
    [FORCED_QUERY_KEY]: encodeForcedCondition(['UserId', '=', 'u1'] as any)!,
  };
  const tokenPin = {
    [FORCED_QUERY_KEY]: encodeForcedCondition(['TokenId', '=', 'jti-1'] as any)!,
  };
  expect(isTokenIdPinnedRelatedEntry(userPin)).toBe(false);
  expect(isTokenIdPinnedRelatedEntry(tokenPin)).toBe(true);
  expect(shouldRestoreTokenNotRevokedOnRelatedEntry(userPin)).toBe(true);
  expect(shouldRestoreTokenNotRevokedOnRelatedEntry(tokenPin)).toBe(false);
});

test('ensureTokenDefaultFilters tokenId pin strips stale Not Revoked from appliedFilters', () => {
  const store = {
    state: {
      queryState: {
        appliedFilters: [
          {
            name: 'Not Revoked',
            children: [{ field: 'Revoked', operator: '=', value: false }],
          },
        ],
        defaultFilters: [
          { name: 'Not Revoked', query: ['Revoked', '=', false], selected: true },
          { name: 'Access', query: ['TokenType', '=', 'access'], selected: true },
        ],
      } as any,
    },
  };
  ensureTokenDefaultFilters(store, _t, { tokenIdPinnedEntry: true });
  expect(appliedIncludesNotRevoked(store.state.queryState)).toBe(false);
  const initial = computeInitialAppliedFilters({
    qs: store.state.queryState,
    mounted: false,
    initialEmit: true,
    defaultFilters: store.state.queryState.defaultFilters,
  });
  expect(appliedIncludesNotRevoked({ appliedFilters: initial })).toBe(false);
  const defaults = store.state.queryState.defaultFilters as Array<{
    name: string;
    selected?: boolean;
  }>;
  expect(defaults.find(f => f.name === 'Not Revoked')?.selected).toBe(false);
  expect(defaults.find(f => f.name === 'Access')?.selected).toBe(true);
});

test('stripNotRevokedFromAppliedFilters removes only Revoked=false groups', () => {
  const qs = {
    appliedFilters: [
      {
        name: 'Not Revoked',
        children: [{ field: 'Revoked', operator: '=', value: false }],
      },
      {
        name: 'Other',
        children: [{ field: 'UserId', operator: '=', value: 'u1' }],
      },
    ],
  } as any;
  stripNotRevokedFromAppliedFilters(qs);
  expect(appliedIncludesNotRevoked(qs)).toBe(false);
  expect(qs.appliedFilters).toHaveLength(1);
  expect((qs.appliedFilters[0] as { name: string }).name).toBe('Other');
});

test('ensureTokenDefaultFilters seeds defaultFilters and appliedFilters', () => {
  const store = { state: { queryState: {} as any } };
  ensureTokenDefaultFilters(store, _t);
  expect(store.state.queryState.defaultFilters).toHaveLength(1);
  expect(store.state.queryState.defaultFilters[0].query).toEqual(['Revoked', '=', false]);
  expect(store.state.queryState.appliedFilters?.length).toBe(1);
  expect(store.state.queryState.appliedFilters[0].name).toBe('Not Revoked');
});

test('ensureTokenDefaultFilters does not override user-cleared defaults on menu entry', () => {
  const store = {
    state: {
      queryState: {
        userClearedDefaultFilters: true,
        appliedFilters: [],
        defaultFilters: [],
      } as any,
    },
  };
  ensureTokenDefaultFilters(store, _t);
  expect(store.state.queryState.defaultFilters).toHaveLength(1);
  expect(store.state.queryState.appliedFilters).toEqual([]);
});

test('ensureTokenDefaultFilters relatedCollectionEntry restores Not Revoked after clear', () => {
  const store = {
    state: {
      queryState: {
        userClearedDefaultFilters: true,
        appliedFilters: [],
        defaultFilters: [{ name: 'Not Revoked', query: ['Revoked', '=', false], selected: true }],
      } as any,
    },
  };
  ensureTokenDefaultFilters(store, _t, { relatedCollectionEntry: true });
  expect(store.state.queryState.userClearedDefaultFilters).toBeUndefined();
  expect(store.state.queryState.appliedFilters?.length).toBe(1);
  expect(store.state.queryState.appliedFilters[0].name).toBe('Not Revoked');
});

test('ensureTokenDefaultFilters keeps existing appliedFilters on menu entry', () => {
  const custom = [{ id: 'g1', logic: 'And', children: [], name: 'Custom' }];
  const store = {
    state: {
      queryState: {
        appliedFilters: custom,
        defaultFilters: [],
      } as any,
    },
  };
  ensureTokenDefaultFilters(store, _t);
  expect(store.state.queryState.appliedFilters).toBe(custom);
  expect(store.state.queryState.defaultFilters.some((f: any) => f.query?.[0] === 'Revoked')).toBe(true);
});

test('appliedIncludesNotRevoked reads Revoked=false condition groups', () => {
  expect(appliedIncludesNotRevoked({ appliedFilters: [] })).toBe(false);
  expect(
    appliedIncludesNotRevoked({
      appliedFilters: [
        {
          id: 'g1',
          logic: 'And',
          name: 'Not Revoked',
          children: [{ id: 'c1', field: 'Revoked', operator: '=', value: false }],
        },
      ],
    }),
  ).toBe(true);
  expect(
    appliedIncludesNotRevoked({
      appliedFilters: [
        {
          id: 'g1',
          logic: 'And',
          children: [{ id: 'c1', field: 'Revoked', operator: '=', value: true }],
        },
      ],
    }),
  ).toBe(false);
});

test('tokenRelatedDefaultsNeedUiRemount when cleared or missing Not Revoked', () => {
  expect(tokenRelatedDefaultsNeedUiRemount(undefined)).toBe(true);
  expect(
    tokenRelatedDefaultsNeedUiRemount({
      userClearedDefaultFilters: true,
      appliedFilters: [],
    }),
  ).toBe(true);
  expect(
    tokenRelatedDefaultsNeedUiRemount({
      appliedFilters: [
        {
          id: 'g1',
          logic: 'And',
          children: [{ id: 'c1', field: 'Revoked', operator: '=', value: false }],
        },
      ],
    }),
  ).toBe(false);
});

test('ensureTokenDefaultFilters refreshes Not Revoked preset labels on existing defaultFilters', () => {
  const store = {
    state: {
      queryState: {
        defaultFilters: [{ name: 'stale label', query: ['Revoked', '=', false], selected: true }],
        appliedFilters: [],
      } as any,
    },
  };
  ensureTokenDefaultFilters(store, _t);
  expect(store.state.queryState.defaultFilters[0].name).toBe('Not Revoked');
});

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

test('useTokenCollectionSearchDefaults syncs related entry and bumps remount key', async () => {
  const store = {
    state: {
      queryState: {
        userClearedDefaultFilters: true,
        appliedFilters: [],
        defaultFilters: [{ name: 'Not Revoked', query: ['Revoked', '=', false], selected: true }],
      } as any,
    },
  };
  const cond = encodeForcedCondition(['UserId', '=', 'u1'] as any)!;
  const { router, route } = createFeStubRouter({
    route: {
      path: '/auth/tokens',
      fullPath: '/auth/tokens',
      query: { [FORCED_QUERY_KEY]: cond },
    },
  });

  let remountKey = -1;
  const Host = defineComponent({
    name: 'TokenDefaultsHarness',
    setup() {
      const { searchRemountKey } = useTokenCollectionSearchDefaults(store, _t);
      return () => {
        remountKey = searchRemountKey.value;
        return h('motionless', String(remountKey));
      };
    },
  });
  const mounted = mountApp(Host as any, { plugins: [router] });
  await flushPromises();
  expect(remountKey).toBe(1);
  expect(store.state.queryState.appliedFilters?.length).toBe(1);

  store.state.queryState.userClearedDefaultFilters = true;
  store.state.queryState.appliedFilters = [];
  const keyBefore = remountKey;
  route.query = { [FORCED_QUERY_KEY]: encodeForcedCondition(['UserId', '=', 'u2'] as any)! };
  await flushPromises();
  expect(store.state.queryState.userClearedDefaultFilters).toBeUndefined();
  expect(store.state.queryState.appliedFilters?.length).toBe(1);
  expect(remountKey).toBeGreaterThan(keyBefore);

  mounted.unmount();
});

test('useTokenCollectionSearchDefaults onActivated re-syncs defaults', async () => {
  const store = {
    state: {
      queryState: {
        appliedFilters: [],
        defaultFilters: [{ name: 'Not Revoked', query: ['Revoked', '=', false], selected: true }],
      } as any,
    },
  };
  const cond = encodeForcedCondition(['UserId', '=', 'u1'] as any)!;
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/tokens',
      fullPath: '/auth/tokens',
      query: { [FORCED_QUERY_KEY]: cond },
    },
  });
  const showList = ref(true);
  const Cached = defineComponent({
    name: 'TokenDefaultsCached',
    setup() {
      useTokenCollectionSearchDefaults(store, _t);
      return () => h('div', { 'data-test': 'cached' });
    },
  });
  const Host = defineComponent({
    name: 'TokenDefaultsKeepAliveHost',
    setup() {
      return () =>
        h(KeepAlive, null, {
          default: () => (showList.value ? h(Cached) : h('div', { 'data-test': 'away' }, 'away')),
        });
    },
  });
  const mounted = mountApp(Host as any, { plugins: [router] });
  await flushPromises();
  store.state.queryState.appliedFilters = [];
  showList.value = false;
  await nextTick();
  showList.value = true;
  await flushPromises();
  await nextTick();
  expect(store.state.queryState.appliedFilters?.length).toBe(1);
  mounted.unmount();
});
