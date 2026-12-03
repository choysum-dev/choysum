// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  buildSelectedDefaultFilterGroups,
  computeAppliedGroups,
  computeInitialAppliedFilters,
  userClearedDefaultFilters,
  userClearedDefaultGroups,
} from './initialQueryState';
import type { NamedFilter } from '@/web/web/query/types';

test('userCleared flags read boolean from query state', () => {
  expect(userClearedDefaultFilters({ userClearedDefaultFilters: true })).toBe(true);
  expect(userClearedDefaultGroups({})).toBe(false);
});

test('buildSelectedDefaultFilterGroups: tuple query becomes single-condition group', () => {
  const defs: NamedFilter[] = [
    { name: 'Open', selected: true, query: ['Status', '=', 'open'] } as any,
  ];
  const groups = buildSelectedDefaultFilterGroups(defs);
  expect(groups).toHaveLength(1);
  expect(groups[0].name).toBe('Open');
  expect(groups[0].logic).toBe('And');
  expect(groups[0].children?.[0]).toMatchObject({ field: 'Status', operator: '=', value: 'open' });
});

test('computeInitialAppliedFilters: explicit filters win', () => {
  const explicit = [{ id: 'g1', logic: 'And' as const, children: [] }];
  expect(
    computeInitialAppliedFilters({
      qs: { appliedFilters: [] },
      mounted: false,
      initialEmit: true,
      explicitFilters: explicit,
    })
  ).toBe(explicit);
});

test('computeInitialAppliedFilters: injects selected defaults on first emit when empty', () => {
  const defaults: NamedFilter[] = [{ name: 'Mine', selected: true, query: ['OwnerId', '=', 'u1'] } as any];
  const out = computeInitialAppliedFilters({
    qs: { appliedFilters: [] },
    mounted: false,
    initialEmit: true,
    defaultFilters: defaults,
  });
  expect(out).toHaveLength(1);
  expect(out[0].name).toBe('Mine');
});

test('computeInitialAppliedFilters: userClearedDefaultFilters skips defaults', () => {
  const defaults: NamedFilter[] = [{ name: 'Mine', selected: true, query: ['OwnerId', '=', 'u1'] } as any];
  expect(
    computeInitialAppliedFilters({
      qs: { userClearedDefaultFilters: true },
      mounted: false,
      initialEmit: true,
      defaultFilters: defaults,
    })
  ).toEqual([]);
});

test('computeAppliedGroups: explicit groups and default injection', () => {
  expect(computeAppliedGroups({ appliedGroups: ['A'] }, ['B'])).toEqual(['B']);
  const defs = ['Status'];
  expect(
    computeAppliedGroups(
      { appliedGroups: [] },
      undefined,
      { mounted: false, initialEmit: true, defaultGroups: defs }
    )
  ).toEqual(defs);
  expect(
    computeAppliedGroups(
      { appliedGroups: [], userClearedDefaultGroups: true },
      undefined,
      { mounted: false, initialEmit: true, defaultGroups: defs }
    )
  ).toEqual([]);
});