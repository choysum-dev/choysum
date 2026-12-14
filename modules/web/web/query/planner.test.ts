// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { buildPlan, stableHash, stableStringify } from './planner';
import type { QueryContext } from './context';

test('stableStringify: sorts object keys for deterministic output', () => {
  expect(stableStringify({ b: 1, a: 2 })).toBe(stableStringify({ a: 2, b: 1 }));
  expect(stableStringify({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
});

test('stableHash: same logical value yields same hash regardless of key order', () => {
  const h1 = stableHash({ z: 1, a: 2 });
  const h2 = stableHash({ a: 2, z: 1 });
  expect(h1).toBe(h2);
  expect(h1).toMatch(/^[0-9a-f]{8}$/);
});

test('stableHash: different payloads yield different hashes', () => {
  expect(stableHash(['s', 'Task', { condition: { A: 1 } }])).not.toBe(
    stableHash(['s', 'Task', { condition: { A: 2 } }])
  );
});

function baseCtx(partial: Partial<QueryContext> = {}): QueryContext {
  return {
    shape: 'collection',
    model: 'Task',
    queryState: { pagination: { limit: 40, offset: 0 } },
    filters: undefined,
    range: { limit: 40, offset: 0 },
    ...partial,
  };
}

test('buildPlan: recordId produces browse plan without auxiliary', () => {
  const bundle = buildPlan(baseCtx({ recordId: 'rec-1' }));
  expect(bundle.main.kind).toBe('browse');
  expect(bundle.main.params).toEqual({ id: 'rec-1', fields: undefined });
  expect(bundle.auxiliary).toEqual([]);
});

test('buildPlan: browse plan carries withDeleted when context requests it', () => {
  const bundle = buildPlan(baseCtx({ recordId: 'rec-del', options: { withDeleted: true } }));
  expect(bundle.main.kind).toBe('browse');
  expect(bundle.main.params).toEqual({ id: 'rec-del', fields: undefined, withDeleted: true });
});

test('buildPlan: collection search includes count auxiliary by default', () => {
  const bundle = buildPlan(baseCtx({ filters: { Status: 'open' } }));
  expect(bundle.main.kind).toBe('search');
  expect(bundle.main.params.condition).toEqual({ Status: 'open' });
  expect(bundle.auxiliary.map(p => p.kind)).toEqual(['count']);
  expect(bundle.auxiliary[0].params.condition).toEqual({ Status: 'open' });
});

test('buildPlan: skipCount omits count plan', () => {
  const bundle = buildPlan(baseCtx({ options: { skipCount: true } }));
  expect(bundle.auxiliary).toEqual([]);
});

test('buildPlan: groups shape uses top-level groupby unless fullGroupHierarchy', () => {
  const bundle = buildPlan(
    baseCtx({
      shape: 'groups',
      queryState: {
        pagination: { limit: 40, offset: 0 },
        appliedGroups: [{ field: 'Status' }, { field: 'Priority' }],
        orderBy: [{ field: 'Id', direction: 'asc' }],
      },
      filters: [],
    })
  );
  expect(bundle.main.kind).toBe('readGroup');
  expect(bundle.main.params.groupby).toEqual([{ field: 'Status' }]);
  expect(bundle.auxiliary[0].kind).toBe('readGroupCount');
});

test('buildPlan: fullGroupHierarchy keeps all groupby levels', () => {
  const groups = [{ field: 'Status' }, { field: 'Priority' }];
  const bundle = buildPlan(
    baseCtx({
      shape: 'groups',
      options: { fullGroupHierarchy: true },
      queryState: { pagination: { limit: 40, offset: 0 }, appliedGroups: groups },
    })
  );
  expect(bundle.main.params.groupby).toEqual(groups);
});

test('buildPlan: reduced root groupby still stamps withDeleted when later level is DeletedAt', () => {
  const bundle = buildPlan(
    baseCtx({
      shape: 'groups',
      queryState: {
        pagination: { limit: 40, offset: 0 },
        appliedGroups: [{ field: 'Status' }, { field: 'DeletedAt' }],
      },
      filters: [],
    })
  );
  expect(bundle.main.params.groupby).toEqual([{ field: 'Status' }]);
  expect(bundle.main.params.withDeleted).toBe(true);
  expect(bundle.auxiliary[0].params.groupby).toEqual([{ field: 'Status' }]);
  expect(bundle.auxiliary[0].params.withDeleted).toBe(true);
});

test('buildPlan: ordinary multi-level groups stay live-only', () => {
  const bundle = buildPlan(
    baseCtx({
      shape: 'groups',
      queryState: {
        pagination: { limit: 40, offset: 0 },
        appliedGroups: [{ field: 'Status' }, { field: 'Priority' }],
      },
      filters: [],
    })
  );
  expect(bundle.main.params.withDeleted).toBeUndefined();
  expect(bundle.auxiliary[0].params.withDeleted).toBeUndefined();
});

test('buildPlan: skipPagination clears limit and offset on readGroup', () => {
  const bundle = buildPlan(
    baseCtx({
      shape: 'groups',
      options: { skipPagination: true },
      queryState: {
        pagination: { limit: 40, offset: 0 },
        appliedGroups: ['CreatedAt:month'],
      },
    })
  );
  expect(bundle.main.params.limit).toBeUndefined();
  expect(bundle.main.params.offset).toBeUndefined();
});