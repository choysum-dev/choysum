// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { execute } from './executor';
import { asyncFnRecorder } from '@/web/web/__tests__/mountApp';
import { registerFieldPath, unregisterFieldPath } from './utils/registry/field';

test('execute hydrates ManyToManyRef id lists via createModelStore', async () => {
  const tagSearch = asyncFnRecorder(async () => [
    { Id: 't1', DisplayName: 'Red' },
    { Id: 't2', DisplayName: 'Blue' },
  ]);
  const createModelStore = (modelName: string) => {
    if (modelName === 'demo.Tag') {
      return { storeId: 'demo.Tag', Search: tagSearch } as any;
    }
    throw new Error(`unexpected model: ${modelName}`);
  };

  const store = {
    storeId: 'demo.Item',
    fullModelName: 'demo.Item',
    metadata: { fields: {
      Tags: { type: 'ManyToManyRef', relationModel: 'demo.Tag' },
    } },
    Search: asyncFnRecorder(async () => [{ Id: 'i1', Tags: ['t1', 't2'] }]),
  } as any;

  registerFieldPath(store.storeId, 'Tags.DisplayName', { companion: true });
  try {
    const snapshot = await execute(
      {
        main: { kind: 'search', params: {}, hash: 'search-m2m' },
        auxiliary: [],
      } as any,
      store,
      'list',
      { createModelStore }
    );

    expect(tagSearch.calls.length).toBe(1);
    expect(store.Search.calls.length).toBe(1);
    expect(tagSearch.calls[0]?.[0]).toEqual(['Id', 'in', ['t1', 't2']]);

    const row = snapshot.rows[0] as any;
    expect(row?.payload?.Tags).toEqual([
      { Id: 't1', DisplayName: 'Red' },
      { Id: 't2', DisplayName: 'Blue' },
    ]);
  } finally {
    unregisterFieldPath(store.storeId, 'Tags.DisplayName');
  }
});

test('execute skips ManyToManyRef hydrate when entries already carry labels', async () => {
  const tagSearch = asyncFnRecorder(async () => [{ Id: 't1', DisplayName: 'ShouldNotRun' }]);
  const createModelStore = (modelName: string) => {
    if (modelName === 'demo.Tag') {
      return { storeId: 'demo.Tag', Search: tagSearch } as any;
    }
    throw new Error(`unexpected model: ${modelName}`);
  };

  const store = {
    storeId: 'demo.ItemLabeled',
    fullModelName: 'demo.ItemLabeled',
    metadata: { fields: {
      Tags: { type: 'ManyToManyRef', relationModel: 'demo.Tag' },
    } },
    Search: asyncFnRecorder(async () => [
      {
        Id: 'i1',
        Tags: [
          { Id: 't1', DisplayName: 'Red' },
          { Id: 't2', DisplayName: 'Blue' },
        ],
      },
    ]),
  } as any;

  registerFieldPath(store.storeId, 'Tags.DisplayName', { companion: true });
  try {
    const snapshot = await execute(
      {
        main: { kind: 'search', params: {}, hash: 'search-m2m-labeled' },
        auxiliary: [],
      } as any,
      store,
      'list',
      { createModelStore }
    );

    expect(tagSearch.calls.length).toBe(0);
    const row = snapshot.rows[0] as any;
    expect(row?.payload?.Tags).toEqual([
      { Id: 't1', DisplayName: 'Red' },
      { Id: 't2', DisplayName: 'Blue' },
    ]);
  } finally {
    unregisterFieldPath(store.storeId, 'Tags.DisplayName');
  }
});

test('execute skips ManyToManyRef hydrate when host did not register nested leaves', async () => {
  const tagSearch = asyncFnRecorder(async () => [{ Id: 't1', DisplayName: 'Red' }]);
  const createModelStore = (modelName: string) => {
    if (modelName === 'demo.Tag') {
      return { storeId: 'demo.Tag', Search: tagSearch } as any;
    }
    throw new Error(`unexpected model: ${modelName}`);
  };

  const store = {
    storeId: 'demo.ItemBare',
    fullModelName: 'demo.ItemBare',
    metadata: {
      fields: {
        Tags: { type: 'ManyToManyRef', relationModel: 'demo.Tag' },
      },
    },
    Search: asyncFnRecorder(async () => [{ Id: 'i1', Tags: ['t1'] }]),
  } as any;

  const snapshot = await execute(
    {
      main: { kind: 'search', params: {}, hash: 'search-m2m-skip' },
      auxiliary: [],
    } as any,
    store,
    'list',
    { createModelStore },
  );

  expect(tagSearch.calls.length).toBe(0);
  expect((snapshot.rows[0] as any)?.payload?.Tags).toEqual(['t1']);
});

test('execute skips ManyToOneRef hydrate without host nested registration', async () => {
  const partnerSearch = asyncFnRecorder(async () => [{ Id: 'p1', DisplayName: 'Acme' }]);
  const createModelStore = (modelName: string) => {
    if (modelName === 'partner.Partner') {
      return { storeId: 'partner.Partner', Search: partnerSearch } as any;
    }
    throw new Error(`unexpected model: ${modelName}`);
  };

  const store = {
    storeId: 'sale.Order',
    fullModelName: 'sale.Order',
    metadata: {
      fields: {
        PartnerId: { type: 'ManyToOneRef', relationModel: 'partner.Partner' },
      },
    },
    Search: asyncFnRecorder(async () => [{ Id: 'o1', PartnerId: 'p1' }]),
  } as any;

  const snapshot = await execute(
    {
      main: { kind: 'search', params: {}, hash: 'search-m2o-skip' },
      auxiliary: [],
    } as any,
    store,
    'list',
    { createModelStore },
  );

  expect(partnerSearch.calls.length).toBe(0);
  expect((snapshot.rows[0] as any)?.payload?.PartnerId).toBe('p1');
});