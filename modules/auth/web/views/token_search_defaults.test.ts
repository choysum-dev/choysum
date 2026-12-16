// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { encodeForcedCondition, FORCED_QUERY_KEY } from '@/web/web/navigation/forcedConditionQuery';
import {
  appliedIncludesNotRevoked,
  ensureTokenDefaultFilters,
  isTokenRelatedCollectionEntry,
  tokenNotRevokedDefaultFilter,
  tokenRelatedDefaultsNeedUiRemount,
} from './token_search_defaults';

const _t = (s: string) => s;

test('tokenNotRevokedDefaultFilter is selected Revoked=false', () => {
  expect(tokenNotRevokedDefaultFilter(_t)).toEqual({
    name: 'Not Revoked',
    query: ['Revoked', '=', false],
    selected: true,
  });
});

test('isTokenRelatedCollectionEntry reads platform condition query', () => {
  expect(isTokenRelatedCollectionEntry({})).toBe(false);
  expect(
    isTokenRelatedCollectionEntry({
      [FORCED_QUERY_KEY]: encodeForcedCondition(['UserId', '=', 'u1'] as any)!,
    }),
  ).toBe(true);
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
