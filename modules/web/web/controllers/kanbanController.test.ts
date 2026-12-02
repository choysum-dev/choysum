// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createKanbanController } from './kanbanController';
import { asyncFnRecorder, flushPromises } from '@/web/web/__tests__/mountApp';
import { clearMetricsByStore } from '@/web/web/query/utils/registry/metric';

function makeStore(extra: Record<string, unknown> = {}) {
  const Search = asyncFnRecorder(async () => []);
  const ReadGroup = asyncFnRecorder(async () => ({ groups: [] }));
  const UpdateById = asyncFnRecorder(async (id: string, vals: Record<string, unknown>) => ({
    Id: id,
    ...vals,
  }));
  return {
    storeId: 'demo.KanbanD5',
    fullModelName: 'demo.KanbanD5',
    metadata: {
      fields: {
        Stage: { type: 'varchar' },
        Amount: { type: 'float' },
        Name: { type: 'varchar' },
      },
    },
    state: {
      result: null,
      queryState: {
        appliedGroups: ['Stage'],
        appliedFilters: [],
        keyword: '',
        keywordFields: [],
        forcedCondition: null,
        pagination: { limit: 80, offset: 0 },
        orderBy: [],
      },
      planCache: new Map(),
    },
    getContext: () => ({}),
    Search,
    ReadGroup,
    Count: asyncFnRecorder(async () => 0),
    UpdateById,
    ...extra,
    __Search: Search,
    __ReadGroup: ReadGroup,
  } as any;
}

function seedLanes(controller: ReturnType<typeof createKanbanController>) {
  controller.vm.result = {
    kind: 'group',
    rows: [
      {
        kind: 'group',
        key: 'todo',
        depth: 0,
        label: 'Todo',
        count: 2,
        __condition: { And: [['Stage', '=', 'todo']] },
        raw: {
          key: 'todo',
          __condition: { And: [['Stage', '=', 'todo']] },
          labels: { Stage: 'Todo Lane' },
        },
      },
      {
        kind: 'group',
        key: 'done',
        depth: 0,
        label: 'Done',
        count: 1,
        __condition: [['Stage', 'eq', 'done']],
        raw: { key: 'done', __condition: [['Stage', 'eq', 'done']], labels: {} },
      },
      {
        kind: 'group',
        key: 'nested',
        depth: 1,
        label: 'Nested',
        count: 9,
        __condition: { Stage: 'x' },
        raw: { key: 'nested' },
      },
    ],
    total: 3,
    ts: Date.now(),
    groupRecords: new Map(),
  } as any;
}

describe('createKanbanController lanes and lane value helpers', () => {
  // Residual coverage for createKanbanController lane mapping helpers.
  test('lanes maps depth-0 groups with label aliases and ignores nested depth', () => {
    const store = makeStore();
    const controller = createKanbanController(store);
    expect(controller.lanes.value).toEqual([]);
    seedLanes(controller);
    const lanes = controller.lanes.value;
    expect(lanes.map(l => l.key)).toEqual(['todo', 'done']);
    expect(lanes[0]?.label).toBe('Todo Lane');
    expect(lanes[0]?.count).toBe(2);
    expect(lanes[1]?.label).toBe('Done');
  });

  test('getLaneField strips temporal suffix; getLaneValue reads conditions and key fallbacks', () => {
    const store = makeStore();
    store.state.queryState.appliedGroups = ['Stage:week'];
    const controller = createKanbanController(store);
    seedLanes(controller);
    expect(controller.getLaneField()).toBe('Stage');
    expect(controller.getLaneValue(controller.lanes.value[0]!)).toBe('todo');
    expect(controller.getLaneValue(controller.lanes.value[1]!)).toBe('done');

    store.state.queryState.appliedGroups = [];
    expect(controller.getLaneField()).toBeNull();
    expect(controller.getLaneValue({ key: 'orphan', label: '', count: 0 } as any)).toBe('orphan');

    store.state.queryState.appliedGroups = ['Stage'];
    expect(
      controller.getLaneValue({
        key: 'Stage=__null__#0',
        label: '',
        count: 0,
        condition: null,
      } as any)
    ).toBeNull();
    expect(
      controller.getLaneValue({
        key: 'Stage=open#1',
        label: '',
        count: 0,
        condition: { Or: [['Other', '=', 1]] },
      } as any)
    ).toBe('open');
  });
});

describe('createKanbanController moveCard', () => {
  afterEach(() => {
    clearMetricsByStore('demo.KanbanD5');
  });

  test('early-returns without UpdateById when field/from/to are invalid', async () => {
    const store = makeStore();
    store.state.queryState.appliedGroups = [];
    const controller = createKanbanController(store);
    seedLanes(controller);
    await controller.moveCard('1', 'todo', 'done', 0);
    expect(store.UpdateById.calls.length).toBe(0);

    store.state.queryState.appliedGroups = ['Stage'];
    await controller.moveCard('1', '', 'done', 0);
    await controller.moveCard('1', 'todo', 'todo', 0);
    await controller.moveCard('1', 'todo', 'missing', 0);
    expect(store.UpdateById.calls.length).toBe(0);
  });

});

describe('createKanbanController refresh and cache reset', () => {
  test('refreshLaneAggregates no-ops without group snapshot or appliedGroups', async () => {
    const store = makeStore();
    const controller = createKanbanController(store);
    await controller.refreshLaneAggregates(['todo']);
    expect(store.__ReadGroup.calls.length).toBe(0);

    seedLanes(controller);
    store.state.queryState.appliedGroups = [];
    await controller.refreshLaneAggregates(['todo']);
    expect(store.__ReadGroup.calls.length).toBe(0);
  });

  test('refreshLaneAggregates zeros unmatched lanes when ReadGroup returns empty', async () => {
    const store = makeStore();
    const controller = createKanbanController(store);
    seedLanes(controller);
    await controller.refreshLaneAggregates(['todo', 'done']);
    await flushPromises();
    expect(store.__ReadGroup.calls.length).toBe(1);
    const rows = (controller.vm.result as any).rows as Array<{ key: string; count?: number }>;
    expect(rows.find(r => r.key === 'todo')?.count).toBe(0);
    expect(rows.find(r => r.key === 'done')?.count).toBe(0);
  });

  test('preloadLane is idempotent once laneRecords are populated', async () => {
    let fetches = 0;
    const store = makeStore({
      Search: async () => {
        fetches += 1;
        return [{ Id: '1' }];
      },
    });
    const controller = createKanbanController(store);
    seedLanes(controller);
    controller.laneRecords.value = {
      todo: [{ kind: 'record', key: '1', payload: { Id: '1' } }],
    } as any;
    await controller.preloadLane('todo');
    expect(fetches).toBe(0);
    expect(controller.laneRecords.value.todo?.map(r => r.key)).toEqual(['1']);
  });

  test('preloadLane fetches and stores records when lane cache is empty', async () => {
    let fetches = 0;
    const store = makeStore({
      Search: async () => {
        fetches += 1;
        return [{ Id: '42', Name: 'Card' }];
      },
    });
    const controller = createKanbanController(store);
    seedLanes(controller);
    expect(controller.laneRecords.value.todo).toBeUndefined();
    await controller.preloadLane('todo');
    await flushPromises();
    expect(fetches).toBeGreaterThan(0);
    const keys = (controller.laneRecords.value.todo || []).map(r => r.key || r.payload?.Id);
    expect(keys).toContain('42');
  });
});
