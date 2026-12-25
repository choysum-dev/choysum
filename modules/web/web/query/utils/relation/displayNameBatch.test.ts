// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { batchLoadRefRecordsByModel, baseFieldFromGroupAlias } from './displayNameBatch';

test('batchLoadRefRecordsByModel maps Id to records and skips empty sets', async () => {
  const searches: Array<{ model: string; ids: string[] }> = [];
  const createModelStore = (modelName: string) =>
    ({
      Search: async (cond: any) => {
        const ids = Array.isArray(cond?.[2]) ? cond[2].map(String) : [];
        searches.push({ model: modelName, ids });
        if (modelName === 'base.Company') {
          return ids.filter((id: string) => id === 'c1').map((Id: string) => ({ Id, DisplayName: 'Acme' }));
        }
        return [];
      },
    }) as any;

  const batch = new Map<string, Set<string>>([
    ['base.Company', new Set(['c1', 'c2'])],
    ['base.Language', new Set()],
  ]);

  const lookups = await batchLoadRefRecordsByModel(batch, createModelStore);
  expect(searches).toEqual([{ model: 'base.Company', ids: ['c1', 'c2'] }]);
  expect(lookups.get('base.Company')?.get('c1')).toEqual({ Id: 'c1', DisplayName: 'Acme' });
  expect(lookups.get('base.Company')?.has('c2')).toBe(false);
  expect(lookups.has('base.Language')).toBe(false);
});

test('batchLoadRefRecordsByModel BrowseMany fills ids that Search omits', async () => {
  const browsed: string[][] = [];
  const createModelStore = () =>
    ({
      Search: async () => [],
      BrowseMany: async (ids: string[]) => {
        browsed.push(ids);
        return ids.map(Id => ({ Id, DisplayName: 'choybot' }));
      },
    }) as any;

  const lookups = await batchLoadRefRecordsByModel(
    new Map([['auth.User', new Set(['sys-1'])]]),
    createModelStore
  );
  expect(browsed).toEqual([['sys-1']]);
  expect(lookups.get('auth.User')?.get('sys-1')).toEqual({ Id: 'sys-1', DisplayName: 'choybot' });
});

test('batchLoadRefRecordsByModel tolerates target Search failures', async () => {
  const createModelStore = () =>
    ({
      Search: async () => {
        throw new Error('boom');
      },
    }) as any;

  const batch = new Map<string, Set<string>>([['base.Company', new Set(['c1'])]]);
  const lookups = await batchLoadRefRecordsByModel(batch, createModelStore);
  // Per-chunk catch keeps the target entry with an empty map (callers fall back to raw ids).
  expect(lookups.get('base.Company')?.size).toBe(0);
});

test('batchLoadRefRecordsByModel chunks large id sets', async () => {
  const searches: string[][] = [];
  const createModelStore = () =>
    ({
      Search: async (cond: any) => {
        const ids = Array.isArray(cond?.[2]) ? cond[2].map(String) : [];
        searches.push(ids);
        return ids.map((Id: string) => ({ Id, DisplayName: Id }));
      },
    }) as any;

  const ids = Array.from({ length: 201 }, (_, i) => `id-${i}`);
  const batch = new Map<string, Set<string>>([['base.Company', new Set(ids)]]);
  const lookups = await batchLoadRefRecordsByModel(batch, createModelStore);
  expect(searches.length).toBe(2);
  expect(searches[0]?.length).toBe(200);
  expect(searches[1]?.length).toBe(1);
  expect(lookups.get('base.Company')?.size).toBe(201);
});

test('batchLoadRefRecordsByModel keeps earlier chunk results when a later chunk fails', async () => {
  let calls = 0;
  const createModelStore = () =>
    ({
      Search: async (cond: any) => {
        calls += 1;
        const ids = Array.isArray(cond?.[2]) ? cond[2].map(String) : [];
        if (calls === 2) throw new Error('chunk boom');
        return ids.map((Id: string) => ({ Id, DisplayName: `N-${Id}` }));
      },
    }) as any;

  const ids = Array.from({ length: 201 }, (_, i) => `id-${i}`);
  const lookups = await batchLoadRefRecordsByModel(
    new Map([['base.Company', new Set(ids)]]),
    createModelStore
  );
  const map = lookups.get('base.Company');
  expect(map?.size).toBe(200);
  expect(map?.get('id-0')?.DisplayName).toBe('N-id-0');
  expect(map?.has('id-200')).toBe(false);
});

test('batchLoadRefRecordsByModel BrowseMany failure keeps Search hits', async () => {
  const createModelStore = () =>
    ({
      Search: async () => [],
      BrowseMany: async () => {
        throw new Error('browse boom');
      },
    }) as any;
  const lookups = await batchLoadRefRecordsByModel(
    new Map([['auth.User', new Set(['sys-1'])]]),
    createModelStore,
  );
  expect(lookups.get('auth.User')?.size).toBe(0);
});

test('batchLoadRefRecordsByModel skips stores without Search', async () => {
  const lookups = await batchLoadRefRecordsByModel(
    new Map([['base.Company', new Set(['c1'])]]),
    () => ({}) as any
  );
  expect(lookups.get('base.Company')?.size).toBe(0);
});

test('batchLoadRefRecordsByModel records empty map when createModelStore throws', async () => {
  const lookups = await batchLoadRefRecordsByModel(
    new Map([['base.Company', new Set(['c1'])]]),
    () => {
      throw new Error('no store');
    }
  );
  expect(lookups.get('base.Company')?.size).toBe(0);
});

test('batchLoadRefRecordsByModel outer catch records empty map on unexpected errors', async () => {
  // Throw after store creation (outside per-chunk try) so the outer catch runs.
  const badIds = {
    size: 1,
    [Symbol.iterator]() {
      throw new Error('iterate boom');
    },
  } as unknown as Set<string>;

  const lookups = await batchLoadRefRecordsByModel(
    new Map([['base.Company', badIds]]),
    () => ({ Search: async () => [] }) as any
  );
  expect(lookups.get('base.Company')?.size).toBe(0);
});

test('baseFieldFromGroupAlias', () => {
  expect(baseFieldFromGroupAlias('LanguageId__day')).toBe('LanguageId');
  expect(baseFieldFromGroupAlias('')).toBe('');
});
