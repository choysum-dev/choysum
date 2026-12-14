// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { execute } from './executor';
import type { PlanBundle } from './planner';

function makeStore(spies: {
  Search?: (...args: any[]) => Promise<any>;
  Count?: (...args: any[]) => Promise<any>;
  ReadGroup?: (...args: any[]) => Promise<any>;
  ReadGroupCount?: (...args: any[]) => Promise<any>;
  Browse?: (...args: any[]) => Promise<any>;
}) {
  return {
    storeId: 'auth:User',
    metadata: { fields: {} },
    state: { result: null },
    Search: spies.Search,
    Count: spies.Count,
    ReadGroup: spies.ReadGroup,
    ReadGroupCount: spies.ReadGroupCount,
    Browse: spies.Browse,
  } as any;
}

test('execute search/count inject withDeleted when condition mentions DeletedAt', async () => {
  const searchCalls: any[] = [];
  const countCalls: any[] = [];
  const store = makeStore({
    Search: async (condition: any, options: any) => {
      searchCalls.push({ condition, options });
      return [{ Id: '1', DeletedAt: '2026-01-01' }];
    },
    Count: async (condition: any, options: any) => {
      countCalls.push({ condition, options });
      return 1;
    },
  });
  const bundle: PlanBundle = {
    main: {
      kind: 'search',
      params: { condition: ['DeletedAt', 'is not', null], fields: { Id: true }, limit: 20, offset: 0 },
      hash: 's',
    },
    auxiliary: [
      {
        kind: 'count',
        params: { condition: ['DeletedAt', 'is not', null] },
        hash: 'c',
      },
    ],
  };
  await execute(bundle, store, 'list');
  expect(searchCalls[0]?.options?.withDeleted).toBe(true);
  expect(countCalls[0]?.options?.withDeleted).toBe(true);
});

test('execute search omits withDeleted when DeletedAt is not referenced', async () => {
  const searchCalls: any[] = [];
  const store = makeStore({
    Search: async (_c: any, options: any) => {
      searchCalls.push(options);
      return [];
    },
    Count: async () => 0,
  });
  const bundle: PlanBundle = {
    main: {
      kind: 'search',
      params: { condition: ['Username', '=', 'ada'], fields: { Id: true }, limit: 20, offset: 0 },
      hash: 's',
    },
    auxiliary: [],
  };
  await execute(bundle, store, 'list');
  expect(searchCalls[0]?.withDeleted).toBeUndefined();
});

test('execute readGroup inject withDeleted when grouping by DeletedAt', async () => {
  const rgCalls: any[] = [];
  const store = makeStore({
    ReadGroup: async (groupby: any, condition: any, options: any) => {
      rgCalls.push({ groupby, condition, options });
      return [];
    },
    ReadGroupCount: async () => 0,
  });
  const bundle: PlanBundle = {
    main: {
      kind: 'readGroup',
      params: {
        groupby: ['DeletedAt:day'],
        condition: ['IsActive', '=', true],
        fields: [],
      },
      hash: 'rg',
    },
    auxiliary: [],
  };
  await execute(bundle, store, 'list');
  expect(rgCalls[0]?.options?.withDeleted).toBe(true);
});

test('execute readGroup honors plan withDeleted when reduced groupby omits DeletedAt', async () => {
  const rgCalls: any[] = [];
  const rgcCalls: any[] = [];
  const store = makeStore({
    ReadGroup: async (groupby: any, condition: any, options: any) => {
      rgCalls.push({ groupby, condition, options });
      return [];
    },
    ReadGroupCount: async (groupby: any, condition: any, options: any) => {
      rgcCalls.push({ groupby, condition, options });
      return 0;
    },
  });
  const bundle: PlanBundle = {
    main: {
      kind: 'readGroup',
      params: {
        groupby: [{ field: 'Status' }],
        condition: [],
        fields: [],
        withDeleted: true,
      },
      hash: 'rg',
    },
    auxiliary: [
      {
        kind: 'readGroupCount',
        params: {
          groupby: [{ field: 'Status' }],
          condition: [],
          fields: [],
          withDeleted: true,
        },
        hash: 'rgc',
      },
    ],
  };
  await execute(bundle, store, 'list');
  expect(rgCalls[0]?.options?.withDeleted).toBe(true);
  expect(rgcCalls[0]?.options?.withDeleted).toBe(true);
});

test('execute browse passes withDeleted from plan params', async () => {
  const browseCalls: any[] = [];
  const store = makeStore({
    Browse: async (id: any, fields: any, options: any) => {
      browseCalls.push({ id, fields, options });
      return { Id: id, DeletedAt: '2026-01-01' };
    },
  });
  const bundle: PlanBundle = {
    main: {
      kind: 'browse',
      params: { id: 'u-del', fields: undefined, withDeleted: true },
      hash: 'b',
    },
    auxiliary: [],
  };
  await execute(bundle, store, 'form');
  expect(browseCalls[0]?.options).toEqual({ withDeleted: true });
});
