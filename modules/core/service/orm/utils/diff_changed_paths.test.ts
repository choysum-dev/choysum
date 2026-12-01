// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { collectChangedPaths, normalizeForDiff } from '@/core/utils/diff';

test('normalizeForDiff: primitives, bigint, and invalid Date markers', () => {
  expect(normalizeForDiff(null)).toBeNull();
  expect(normalizeForDiff(3)).toBe(3);
  expect(normalizeForDiff('x')).toBe('x');
  expect(normalizeForDiff(10n)).toBe('__bigint:10');

  const valid = new Date('2026-03-01T00:00:00.000Z');
  expect(normalizeForDiff(valid)).toBe('__date:2026-03-01T00:00:00.000Z');
  expect(normalizeForDiff(new Date('not-a-date'))).toBe('__date:invalid');
});

test('normalizeForDiff: Decimal-like duck types and cycle / depth guards', () => {
  const decimalLike = {
    sd: 2,
    decimalPlaces: 2,
    toString() {
      return '1.50';
    },
  };
  expect(normalizeForDiff(decimalLike)).toBe('__decimal:1.50');

  const broken = {
    sd: 1,
    decimalPlaces: 2,
    toString() {
      throw new Error('boom');
    },
  };
  expect(normalizeForDiff(broken)).toBe('__decimal:err');

  const cycle: Record<string, unknown> = { a: 1 };
  cycle.self = cycle;
  const cycleNorm = normalizeForDiff(cycle) as Record<string, unknown>;
  expect(cycleNorm.self).toBe('__cycle');

  // depth > 6 collapses the deep nest to __cycle.
  let deep: unknown = { leaf: true };
  for (let i = 0; i < 8; i++) deep = { nested: deep };
  const deepNorm = normalizeForDiff(deep) as Record<string, unknown>;
  let cursor: unknown = deepNorm;
  let sawCycle = false;
  for (let i = 0; i < 10; i++) {
    if (cursor === '__cycle') {
      sawCycle = true;
      break;
    }
    if (!cursor || typeof cursor !== 'object') break;
    cursor = (cursor as Record<string, unknown>).nested;
  }
  expect(sawCycle).toBe(true);
});

test('normalizeForDiff: sorts object keys and walks arrays', () => {
  expect(normalizeForDiff({ b: 2, a: 1 })).toEqual({ a: 1, b: 2 });
  expect(normalizeForDiff([{ z: 1 }, 2n])).toEqual([{ z: 1 }, '__bigint:2']);
});

test('collectChangedPaths: top-level and nested scalar changes', () => {
  const paths = collectChangedPaths({ Name: 'A', Qty: 1 }, { Name: 'B', Qty: 1 });
  expect(paths.has('Name')).toBe(true);
  expect(paths.has('Qty')).toBe(false);
});

test('collectChangedPaths: relation meta keeps only the top-level path', () => {
  const paths = collectChangedPaths(
    { Lines: [{ Id: '1', Name: 'A' }] },
    { Lines: [{ Id: '1', Name: 'B' }] },
    {
      fieldsMeta: { Lines: { relation: 'OneToMany' } },
      pruneRelationChildren: true,
    },
  );
  expect([...paths]).toEqual(['Lines']);
});

test('collectChangedPaths: collapseFinal false keeps parent and child paths', () => {
  const paths = collectChangedPaths(
    { Props: { a: 1, b: 2 } },
    { Props: { a: 9, b: 2 } },
    { collapseFinal: false, includeTopLevel: true, includeFullPath: true },
  );
  expect(paths.has('Props')).toBe(true);
  expect(paths.has('Props.a')).toBe(true);
});

test('collectChangedPaths: array index normalization emits field-level path', () => {
  const paths = collectChangedPaths(
    { Tags: [{ Name: 'a' }, { Name: 'b' }] },
    { Tags: [{ Name: 'a' }, { Name: 'c' }] },
    {
      normalizeArrayIndex: true,
      collapseFinal: false,
      pruneRelationChildren: false,
    },
  );
  expect(paths.has('Tags')).toBe(true);
  expect(paths.has('Tags.Name')).toBe(true);

  // Default collapseFinal keeps only the top-level array field.
  const collapsed = collectChangedPaths(
    { Tags: [{ Name: 'a' }, { Name: 'b' }] },
    { Tags: [{ Name: 'a' }, { Name: 'c' }] },
    { normalizeArrayIndex: true },
  );
  expect([...collapsed]).toEqual(['Tags']);
});

test('collectChangedPaths: empty objects and identical values yield no paths', () => {
  expect([...collectChangedPaths({}, {})]).toEqual([]);
  expect([...collectChangedPaths({ Name: 'same' }, { Name: 'same' })]).toEqual([]);
});

test('collectChangedPaths: disable includeFullPath keeps only top-level', () => {
  const paths = collectChangedPaths(
    { Nested: { x: 1 } },
    { Nested: { x: 2 } },
    { includeFullPath: false, includeTopLevel: true, collapseFinal: false },
  );
  expect([...paths]).toEqual(['Nested']);
});
