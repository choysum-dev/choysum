// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { execute } from './executor';
import { asyncFnRecorder } from '@/web/web/__tests__/mountApp';
import { registerFieldPath, unregisterFieldPath } from './utils/registry/field';

test('execute hydrates ManyToManyIds id lists via createModelStore', async () => {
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
      Tags: { type: 'ManyToManyIds', relationModel: 'demo.Tag' },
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

test('execute skips ManyToManyIds hydrate when entries already carry labels', async () => {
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
      Tags: { type: 'ManyToManyIds', relationModel: 'demo.Tag' },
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

test('execute skips ManyToManyIds hydrate when host did not register nested leaves', async () => {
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
        Tags: { type: 'ManyToManyIds', relationModel: 'demo.Tag' },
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

test('execute skips ManyToOneId hydrate without host nested registration', async () => {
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
        PartnerId: { type: 'ManyToOneId', relationModel: 'partner.Partner' },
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

test('execute hydrates partial ManyToManyIds maps and keeps unknown ids', async () => {
  const tagSearch = asyncFnRecorder(async () => [{ Id: 't1', DisplayName: 'Only' }]);
  const createModelStore = (modelName: string) => {
    if (modelName === 'demo.Tag') {
      return { storeId: 'demo.Tag', Search: tagSearch } as any;
    }
    throw new Error(`unexpected model: ${modelName}`);
  };

  const store = {
    storeId: 'demo.ItemPartial',
    fullModelName: 'demo.ItemPartial',
    metadata: {
      fields: {
        Tags: { type: 'ManyToManyIds', relationModel: 'demo.Tag' },
      },
    },
    Search: asyncFnRecorder(async () => [{ Id: 'i1', Tags: ['t1', 't2'] }]),
  } as any;

  registerFieldPath(store.storeId, 'Tags.DisplayName', { companion: true });
  try {
    const snapshot = await execute(
      {
        main: { kind: 'search', params: {}, hash: 'search-m2m-partial' },
        auxiliary: [],
      } as any,
      store,
      'list',
      { createModelStore },
    );
    const tags = (snapshot.rows[0] as any)?.payload?.Tags;
    expect(tags[0]).toMatchObject({ Id: 't1', DisplayName: 'Only' });
    expect(tags[1]).toBe('t2');
  } finally {
    unregisterFieldPath(store.storeId, 'Tags.DisplayName');
  }
});

test('execute skips blank and already-labeled ManyToManyIds entries', async () => {
  const tagSearch = asyncFnRecorder(async () => [{ Id: 't9', DisplayName: 'Nine' }]);
  const createModelStore = (modelName: string) => {
    if (modelName === 'demo.Tag') {
      return { storeId: 'demo.Tag', Search: tagSearch } as any;
    }
    throw new Error(`unexpected model: ${modelName}`);
  };

  const store = {
    storeId: 'demo.ItemSkip',
    fullModelName: 'demo.ItemSkip',
    metadata: {
      fields: {
        Tags: { type: 'ManyToManyIds', relationModel: 'demo.Tag' },
      },
    },
    Search: asyncFnRecorder(async () => [
      {
        Id: 'i1',
        Tags: ['  ', { Id: '' }, { Id: 't0', DisplayName: 'Labeled' }, { Id: 't9' }],
      },
    ]),
  } as any;

  registerFieldPath(store.storeId, 'Tags.DisplayName', { companion: true });
  try {
    const snapshot = await execute(
      {
        main: { kind: 'search', params: {}, hash: 'search-m2m-skip-entries' },
        auxiliary: [],
      } as any,
      store,
      'list',
      { createModelStore },
    );
    expect(tagSearch.calls[0]?.[0]).toEqual(['Id', 'in', ['t9']]);
    const tags = (snapshot.rows[0] as any)?.payload?.Tags;
    expect(tags[2]).toMatchObject({ Id: 't0', DisplayName: 'Labeled' });
    expect(tags[3]).toMatchObject({ Id: 't9', DisplayName: 'Nine' });
  } finally {
    unregisterFieldPath(store.storeId, 'Tags.DisplayName');
  }
});

test('execute tolerates failed ManyToManyIds target Search', async () => {
  const tagSearch = asyncFnRecorder(async () => {
    throw new Error('tag search down');
  });
  const createModelStore = (modelName: string) => {
    if (modelName === 'demo.Tag') {
      return { storeId: 'demo.Tag', Search: tagSearch } as any;
    }
    throw new Error(`unexpected model: ${modelName}`);
  };

  const store = {
    storeId: 'demo.ItemFail',
    fullModelName: 'demo.ItemFail',
    metadata: {
      fields: {
        Tags: { type: 'ManyToManyIds', relationModel: 'demo.Tag' },
      },
    },
    Search: asyncFnRecorder(async () => [{ Id: 'i1', Tags: ['t1'] }]),
  } as any;

  registerFieldPath(store.storeId, 'Tags.DisplayName', { companion: true });
  try {
    const snapshot = await execute(
      {
        main: { kind: 'search', params: {}, hash: 'search-m2m-fail' },
        auxiliary: [],
      } as any,
      store,
      'list',
      { createModelStore },
    );
    expect(tagSearch.calls.length).toBe(1);
    expect((snapshot.rows[0] as any)?.payload?.Tags).toEqual(['t1']);
  } finally {
    unregisterFieldPath(store.storeId, 'Tags.DisplayName');
  }
});

test('execute swallows outer ManyToManyIds hydrate errors when row set throws', async () => {
  const tagSearch = asyncFnRecorder(async () => [{ Id: 't1', DisplayName: 'Red' }]);
  const createModelStore = (modelName: string) => {
    if (modelName === 'demo.Tag') {
      return { storeId: 'demo.Tag', Search: tagSearch } as any;
    }
    throw new Error(`unexpected model: ${modelName}`);
  };

  const row: any = { Id: 'i1' };
  Object.defineProperty(row, 'Tags', {
    configurable: true,
    enumerable: true,
    get: () => ['t1'],
    set: () => {
      throw new Error('tags set boom');
    },
  });

  const store = {
    storeId: 'demo.ItemSetBoom',
    fullModelName: 'demo.ItemSetBoom',
    metadata: {
      fields: {
        Tags: { type: 'ManyToManyIds', relationModel: 'demo.Tag' },
      },
    },
    Search: asyncFnRecorder(async () => [row]),
  } as any;

  registerFieldPath(store.storeId, 'Tags.DisplayName', { companion: true });
  try {
    const snapshot = await execute(
      {
        main: { kind: 'search', params: {}, hash: 'search-m2m-set-boom' },
        auxiliary: [],
      } as any,
      store,
      'list',
      { createModelStore },
    );
    expect((snapshot.rows[0] as any)?.payload?.Id).toBe('i1');
    expect(tagSearch.calls.length).toBe(1);
  } finally {
    unregisterFieldPath(store.storeId, 'Tags.DisplayName');
  }
});

test('execute swallows outer ManyToOneId hydrate errors when row set throws', async () => {
  const partnerSearch = asyncFnRecorder(async () => [{ Id: 'p1', DisplayName: 'Acme' }]);
  const createModelStore = (modelName: string) => {
    if (modelName === 'partner.Partner') {
      return { storeId: 'partner.Partner', Search: partnerSearch } as any;
    }
    throw new Error(`unexpected model: ${modelName}`);
  };

  const row: any = { Id: 'o1' };
  Object.defineProperty(row, 'PartnerId', {
    configurable: true,
    enumerable: true,
    get: () => 'p1',
    set: () => {
      throw new Error('partner set boom');
    },
  });

  const store = {
    storeId: 'demo.OrderSetBoom',
    fullModelName: 'demo.OrderSetBoom',
    metadata: {
      fields: {
        PartnerId: { type: 'ManyToOneId', relationModel: 'partner.Partner' },
      },
    },
    Search: asyncFnRecorder(async () => [row]),
  } as any;

  registerFieldPath(store.storeId, 'PartnerId.DisplayName', { companion: true });
  try {
    const snapshot = await execute(
      {
        main: { kind: 'search', params: {}, hash: 'search-m2o-set-boom' },
        auxiliary: [],
      } as any,
      store,
      'list',
      { createModelStore },
    );
    expect((snapshot.rows[0] as any)?.payload?.Id).toBe('o1');
    expect(partnerSearch.calls.length).toBe(1);
  } finally {
    unregisterFieldPath(store.storeId, 'PartnerId.DisplayName');
  }
});
