// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  decodeForcedCondition,
  encodeForcedCondition,
  FORCED_QUERY_KEY,
  FORCED_QUERY_MAX_CHARS,
  isQueryConditionShape,
  mergeForcedIntoQuery,
} from './forcedConditionQuery';

test('FORCED_QUERY_KEY is condition (singular QueryCondition)', () => {
  expect(FORCED_QUERY_KEY).toBe('condition');
});

test('isQueryConditionShape accepts leaf and And/Or trees', () => {
  expect(isQueryConditionShape(['UserId', '=', 'u1'])).toBe(true);
  expect(isQueryConditionShape({ And: [['UserId', '=', 'u1'], ['Revoked', '=', false]] })).toBe(true);
  expect(isQueryConditionShape({ Or: [['A', '=', 1]] })).toBe(true);
  expect(isQueryConditionShape([])).toBe(false);
  expect(isQueryConditionShape({ And: 'x' })).toBe(false);
  expect(isQueryConditionShape({ Foo: [] })).toBe(false);
});

test('encodeForcedCondition returns plain JSON without URI encoding', () => {
  const leaf = ['UserId', '=', 'u1'] as any;
  const encoded = encodeForcedCondition(leaf);
  expect(encoded).toBe(JSON.stringify(leaf));
  expect(encoded).toContain('[');
  expect(encoded).not.toContain('%');
  expect(decodeForcedCondition({ [FORCED_QUERY_KEY]: encoded! })).toEqual(leaf);
});

test('encodeForcedCondition rejects nullish and oversized payloads', () => {
  expect(encodeForcedCondition(null)).toBeNull();
  expect(encodeForcedCondition(undefined)).toBeNull();
  expect(encodeForcedCondition([] as any)).toBeNull();
  const huge = ['Name', 'ilike', 'x'.repeat(FORCED_QUERY_MAX_CHARS)] as any;
  expect(encodeForcedCondition(huge)).toBeNull();
});

test('encodeForcedCondition returns null when JSON.stringify throws', () => {
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  expect(encodeForcedCondition(['Meta', '=', circular] as any)).toBeNull();
});

test('decodeForcedCondition ignores invalid legacy URI escapes', () => {
  const leaf = ['UserId', '=', 'u3'] as any;
  const legacy = encodeURIComponent(JSON.stringify(leaf));
  const mangled = `${legacy.slice(0, -2)}%`;
  expect(decodeForcedCondition({ [FORCED_QUERY_KEY]: mangled })).toBeUndefined();
});

test('decodeForcedCondition ignores missing illegal and oversized values', () => {
  expect(decodeForcedCondition(undefined)).toBeUndefined();
  expect(decodeForcedCondition({})).toBeUndefined();
  expect(decodeForcedCondition({ [FORCED_QUERY_KEY]: 'not-json' })).toBeUndefined();
  expect(decodeForcedCondition({ [FORCED_QUERY_KEY]: '"just-a-string"' })).toBeUndefined();
  expect(
    decodeForcedCondition({
      [FORCED_QUERY_KEY]: 'x'.repeat(FORCED_QUERY_MAX_CHARS * 3 + 1),
    }),
  ).toBeUndefined();
});

test('mergeForcedIntoQuery drops legacy forced and skips invalid conditions', () => {
  const merged = mergeForcedIntoQuery({ forced: 'legacy', keep: 1 }, [] as any);
  expect(merged).toEqual({ keep: 1 });
});

test('decodeForcedCondition accepts legacy URI-encoded JSON', () => {
  const leaf = ['UserId', '=', 'u2'] as any;
  const legacy = encodeURIComponent(JSON.stringify(leaf));
  expect(decodeForcedCondition({ [FORCED_QUERY_KEY]: legacy })).toEqual(leaf);
});

test('decodeForcedCondition reads first array entry', () => {
  const leaf = ['UserId', '=', 'u2'] as any;
  const encoded = encodeForcedCondition(leaf)!;
  expect(decodeForcedCondition({ [FORCED_QUERY_KEY]: [encoded, 'ignore'] })).toEqual(leaf);
});

test('mergeForcedIntoQuery replaces condition and drops legacy forced key', () => {
  const leaf = ['UserId', '=', 'u1'] as any;
  const merged = mergeForcedIntoQuery(
    { other: 'keep', [FORCED_QUERY_KEY]: 'stale', forced: 'legacy' },
    leaf,
  );
  expect(merged.other).toBe('keep');
  expect(merged.forced).toBeUndefined();
  expect(decodeForcedCondition(merged)).toEqual(leaf);
  const cleared = mergeForcedIntoQuery({ other: 'keep', [FORCED_QUERY_KEY]: 'stale', forced: 'x' }, null);
  expect(cleared).toEqual({ other: 'keep' });
});
