// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, nextTick } from 'vue';
import * as VueRouter from 'vue-router';
import type { RouteLocationRaw } from 'vue-router';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import {
  clearModelRouteIndex,
  rebuildModelRouteIndex,
} from '@/web/web/navigation/modelRouteIndex';
import {
  applyChoyViewRouteGroups,
  locationToViewSwitchProbe,
  normalizeChoyViewRoutePath,
  resetChoyViewRoutePaginationOffset,
  resolveChoyViewRouteDefaultGroups,
  resolveChoyViewRouteKind,
  resolveChoyViewRoutePath,
  routeShouldKeepAlive,
  tryChoyViewRouter,
  useChoyViewRouteSwitch,
} from './useChoyViewRouteSwitch';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

test('resolveChoyViewRouteKind reads meta.viewKind with list fallback', () => {
  expect(resolveChoyViewRouteKind({ viewKind: 'kanban' })).toBe('kanban');
  expect(resolveChoyViewRouteKind({ viewKind: '  chart  ' })).toBe('chart');
  expect(resolveChoyViewRouteKind({ viewKind: '   ' })).toBe('list');
  expect(resolveChoyViewRouteKind({})).toBe('list');
  expect(resolveChoyViewRouteKind(null)).toBe('list');
  expect(resolveChoyViewRouteKind(undefined, 'board')).toBe('board');
});

test('resolveChoyViewRouteDefaultGroups copies string groups only', () => {
  expect(resolveChoyViewRouteDefaultGroups({ defaultGroups: ['State', 'IsActive'] })).toEqual([
    'State',
    'IsActive',
  ]);
  expect(resolveChoyViewRouteDefaultGroups({ defaultGroups: ['A', 1 as unknown as string] })).toEqual([
    'A',
  ]);
  expect(resolveChoyViewRouteDefaultGroups({ defaultGroups: 'State' })).toEqual([]);
  expect(resolveChoyViewRouteDefaultGroups(null)).toEqual([]);
});

test('resolveChoyViewRoutePath uses model-route index only', () => {
  clearModelRouteIndex();
  rebuildModelRouteIndex([
    {
      path: '/sandbox/records',
      name: 'SandboxRecordList',
      meta: { model: 'sandbox.SandboxRecord', pageKind: 'collection', viewKind: 'list' },
      children: [],
      components: {},
      instances: {},
    },
    {
      path: '/sandbox/records/kanban',
      name: 'SandboxRecordKanban',
      meta: { model: 'sandbox.SandboxRecord', pageKind: 'collection', viewKind: 'kanban' },
      children: [],
      components: {},
      instances: {},
    },
  ] as any);

  expect(
    resolveChoyViewRoutePath(
      { model: 'sandbox.SandboxRecord', pageKind: 'collection', viewKind: 'list' },
      'kanban',
    ),
  ).toBe('SandboxRecordKanban');
  expect(resolveChoyViewRoutePath({}, 'list')).toBe('');
  expect(resolveChoyViewRoutePath({ model: 'sandbox.SandboxRecord' }, 'settings')).toBe('');
  clearModelRouteIndex();
});

test('locationToViewSwitchProbe covers string/object/empty shapes', () => {
  expect(locationToViewSwitchProbe('/x')).toBe('/x');
  expect(locationToViewSwitchProbe('  /z  ')).toBe('/z');
  expect(locationToViewSwitchProbe({ path: '/y' })).toBe('/y');
  expect(
    locationToViewSwitchProbe({ path: '  ', name: 'Named' } as RouteLocationRaw),
  ).toBe('Named');
  expect(locationToViewSwitchProbe({ name: 'Named' })).toBe('Named');
  expect(locationToViewSwitchProbe({ name: '   ' })).toBe('');
  expect(locationToViewSwitchProbe({} as RouteLocationRaw)).toBe('');
  expect(locationToViewSwitchProbe(null)).toBe('');
  expect(locationToViewSwitchProbe(undefined)).toBe('');
  expect(locationToViewSwitchProbe(42 as unknown as RouteLocationRaw)).toBe('');
});

test('tryChoyViewRouter returns null outside a routed setup', () => {
  expect(tryChoyViewRouter()).toBeNull();
});

test('useChoyViewRouteSwitch selectView syncs index and pushes collection target', async () => {
  clearModelRouteIndex();
  const pushes: unknown[] = [];
  const { router } = createFeStubRouter({
    route: {
      path: '/sandbox/records',
      fullPath: '/sandbox/records',
      params: {},
      meta: {
        model: 'sandbox.SandboxRecord',
        pageKind: 'collection',
        viewKind: 'list',
        defaultGroups: [] as string[],
      },
    },
  });
  (router as any).getRoutes = () => [
    {
      path: '/sandbox/records',
      name: 'SandboxRecordList',
      meta: { model: 'sandbox.SandboxRecord', pageKind: 'collection', viewKind: 'list' },
    },
    {
      path: '/sandbox/records/kanban',
      name: 'SandboxRecordKanban',
      meta: { model: 'sandbox.SandboxRecord', pageKind: 'collection', viewKind: 'kanban' },
    },
  ];
  const origPush = router.push.bind(router);
  router.push = (to: unknown) => {
    pushes.push(to);
    return origPush(to);
  };

  let api: ReturnType<typeof useChoyViewRouteSwitch> | null = null;
  let routerInSetup: ReturnType<typeof tryChoyViewRouter> = null;
  const Host = defineComponent({
    name: 'ViewSwitchSelectHost',
    setup() {
      routerInSetup = tryChoyViewRouter();
      api = useChoyViewRouteSwitch();
      return () => h('div', 'ok');
    },
  });
  const mounted = mountApp(Host as any, { plugins: [router] });
  await flushPromises();
  expect(api).not.toBeNull();
  expect(routerInSetup).not.toBeNull();
  api!.selectView('kanban');
  await flushPromises();
  expect(pushes.length).toBe(1);
  expect(pushes[0]).toEqual({ name: 'SandboxRecordKanban', params: {}, query: {} });
  // Unknown kind: resolveViewSwitchTo returns null — no extra push.
  api!.selectView('settings');
  await flushPromises();
  expect(pushes.length).toBe(1);
  mounted.unmount();
  clearModelRouteIndex();
});

test('useChoyViewRouteSwitch selectView preserves route.query including condition', async () => {
  clearModelRouteIndex();
  const pushes: unknown[] = [];
  const { router } = createFeStubRouter({
    route: {
      path: '/sandbox/records',
      fullPath: '/sandbox/records?condition=x',
      params: {},
      query: { condition: 'kept', other: '1' },
      meta: {
        model: 'sandbox.SandboxRecord',
        pageKind: 'collection',
        viewKind: 'list',
        defaultGroups: [] as string[],
      },
    },
  });
  (router as any).getRoutes = () => [
    {
      path: '/sandbox/records',
      name: 'SandboxRecordList',
      meta: { model: 'sandbox.SandboxRecord', pageKind: 'collection', viewKind: 'list' },
    },
    {
      path: '/sandbox/records/kanban',
      name: 'SandboxRecordKanban',
      meta: { model: 'sandbox.SandboxRecord', pageKind: 'collection', viewKind: 'kanban' },
    },
  ];
  const origPush = router.push.bind(router);
  router.push = (to: unknown) => {
    pushes.push(to);
    return origPush(to);
  };

  let api: ReturnType<typeof useChoyViewRouteSwitch> | null = null;
  const Host = defineComponent({
    name: 'ViewSwitchPreserveQueryHost',
    setup() {
      api = useChoyViewRouteSwitch();
      return () => h('div', 'ok');
    },
  });
  const mounted = mountApp(Host as any, { plugins: [router] });
  await flushPromises();
  api!.selectView('kanban');
  await flushPromises();
  expect(pushes).toEqual([
    {
      name: 'SandboxRecordKanban',
      params: {},
      query: { condition: 'kept', other: '1' },
    },
  ]);
  mounted.unmount();
  clearModelRouteIndex();
});

test('useChoyViewRouteSwitch selectView pushes path string targets', async () => {
  clearModelRouteIndex();
  const pushes: unknown[] = [];
  rebuildModelRouteIndex([
    {
      path: '/sandbox/records/kanban',
      meta: { model: 'sandbox.SandboxRecord', pageKind: 'collection', viewKind: 'kanban' },
    },
  ] as any);
  const { router } = createFeStubRouter({
    route: {
      path: '/sandbox/records',
      fullPath: '/sandbox/records',
      params: {},
      query: { keep: '1' },
      meta: {
        model: 'sandbox.SandboxRecord',
        pageKind: 'collection',
        viewKind: 'list',
        defaultGroups: [] as string[],
      },
    },
  });
  const origPush = router.push.bind(router);
  router.push = (to: unknown) => {
    pushes.push(to);
    return origPush(to);
  };

  let api: ReturnType<typeof useChoyViewRouteSwitch> | null = null;
  const Host = defineComponent({
    name: 'ViewSwitchPathHost',
    setup() {
      api = useChoyViewRouteSwitch();
      return () => h('div', 'ok');
    },
  });
  const mounted = mountApp(Host as any, { plugins: [router] });
  await flushPromises();
  api!.selectView('kanban');
  await flushPromises();
  expect(pushes).toEqual([{ path: '/sandbox/records/kanban', query: { keep: '1' } }]);
  mounted.unmount();
  clearModelRouteIndex();
});

test('useChoyViewRouteSwitch selectView no-ops when target is missing', async () => {
  clearModelRouteIndex();
  const pushes: unknown[] = [];
  const { router } = createFeStubRouter({
    route: {
      path: '/sandbox/records',
      fullPath: '/sandbox/records',
      meta: { model: 'sandbox.Unknown', pageKind: 'collection', viewKind: 'list' },
    },
  });
  const origPush = router.push.bind(router);
  router.push = (to: unknown) => {
    pushes.push(to);
    return origPush(to);
  };
  let api: ReturnType<typeof useChoyViewRouteSwitch> | null = null;
  const Host = defineComponent({
    name: 'ViewSwitchNoTargetHost',
    setup() {
      api = useChoyViewRouteSwitch();
      return () => h('div', 'ok');
    },
  });
  const mounted = mountApp(Host as any, { plugins: [router] });
  await flushPromises();
  api!.selectView('kanban');
  await flushPromises();
  expect(pushes).toEqual([]);
  mounted.unmount();
  clearModelRouteIndex();
});

test('applyChoyViewRouteGroups overwrites appliedGroups and preserves siblings', () => {
  const store = {
    state: { queryState: { appliedGroups: ['Revoked'], keyword: 'keep-me' } },
  };
  applyChoyViewRouteGroups(store, ['TokenType', 'Revoked']);
  expect(store.state.queryState.appliedGroups).toEqual(['TokenType', 'Revoked']);
  expect(store.state.queryState.keyword).toBe('keep-me');

  applyChoyViewRouteGroups(store, []);
  expect(store.state.queryState.appliedGroups).toEqual([]);
});

test('applyChoyViewRouteGroups creates queryState when missing', () => {
  const store: { state?: { queryState?: { appliedGroups?: unknown } } } = {};
  applyChoyViewRouteGroups(store, ['State']);
  expect(store.state?.queryState?.appliedGroups).toEqual(['State']);
});

test('applyChoyViewRouteGroups ignores nullish or non-object store', () => {
  applyChoyViewRouteGroups(null, ['State']);
  applyChoyViewRouteGroups(undefined, ['State']);
  applyChoyViewRouteGroups('nope', ['State']);
});

test('resetChoyViewRoutePaginationOffset clears offset and keeps limit', () => {
  const store = {
    state: { queryState: { pagination: { limit: 40, offset: 80 }, keyword: 'x' } },
  };
  resetChoyViewRoutePaginationOffset(store);
  expect(store.state.queryState.pagination).toEqual({ limit: 40, offset: 0 });
  expect(store.state.queryState.keyword).toBe('x');

  resetChoyViewRoutePaginationOffset(store);
  expect(store.state.queryState.pagination.offset).toBe(0);

  resetChoyViewRoutePaginationOffset(null);
  resetChoyViewRoutePaginationOffset({ state: {} });
});

test('routeShouldKeepAlive honors keepAlive and pageKind collection', () => {
  expect(routeShouldKeepAlive({ keepAlive: true })).toBe(true);
  expect(routeShouldKeepAlive({ keepAlive: false, pageKind: 'collection' })).toBe(false);
  expect(routeShouldKeepAlive({ pageKind: 'collection' })).toBe(true);
  expect(routeShouldKeepAlive({ pageKind: '  collection  ' })).toBe(true);
  expect(routeShouldKeepAlive({ pageKind: 'record' })).toBe(false);
  expect(routeShouldKeepAlive({})).toBe(false);
  expect(routeShouldKeepAlive(null)).toBe(false);
  expect(normalizeChoyViewRoutePath('/x/')).toBe('/x');
  expect(normalizeChoyViewRoutePath('/x///')).toBe('/x');
  expect(normalizeChoyViewRoutePath('/')).toBe('/');
});

test('useChoyViewRouteSwitch: equal defaultGroups arrays do not reset selection', async () => {
  const store = {
    state: { queryState: { appliedGroups: [] as string[] } },
  };
  const { router, route } = createFeStubRouter({
    route: {
      path: '/sandbox/records',
      fullPath: '/sandbox/records',
      meta: { viewKind: 'list', defaultGroups: [] as string[] },
    },
  });

  const Host = defineComponent({
    name: 'ViewSwitchHost',
    setup() {
      useChoyViewRouteSwitch({ store });
      return () => h('div', 'ok');
    },
  });
  const mounted = mountApp(Host as any, { plugins: [router] });
  await flushPromises();
  expect(store.state.queryState.appliedGroups).toEqual([]);

  store.state.queryState.appliedGroups = ['State'];
  // Fresh equal array (query-only navigation) must not wipe the selection.
  route.meta = { viewKind: 'list', defaultGroups: [] };
  await nextTick();
  await flushPromises();
  expect(store.state.queryState.appliedGroups).toEqual(['State']);

  route.meta = { viewKind: 'kanban', defaultGroups: ['Revoked'] };
  await nextTick();
  await flushPromises();
  expect(store.state.queryState.appliedGroups).toEqual(['Revoked']);

  mounted.unmount();
});

test('useChoyViewRouteSwitch: viewKind change clears pagination offset and keeps limit', async () => {
  const store = {
    state: {
      queryState: {
        appliedGroups: [] as string[],
        pagination: { limit: 40, offset: 80 },
      },
    },
  };
  const { router: listRouter } = createFeStubRouter({
    route: {
      path: '/sandbox/records',
      fullPath: '/sandbox/records',
      meta: { viewKind: 'list', defaultGroups: [] as string[] },
    },
  });
  const ListHost = defineComponent({
    name: 'ViewSwitchListHost',
    setup() {
      useChoyViewRouteSwitch({ store });
      return () => h('div', 'list');
    },
  });
  const listMounted = mountApp(ListHost as any, { plugins: [listRouter] });
  await flushPromises();
  expect(store.state.queryState.pagination).toEqual({ limit: 40, offset: 80 });

  const { router: kanbanRouter } = createFeStubRouter({
    route: {
      path: '/sandbox/records/kanban',
      fullPath: '/sandbox/records/kanban',
      meta: { viewKind: 'kanban', defaultGroups: ['Revoked'] },
    },
  });
  const KanbanHost = defineComponent({
    name: 'ViewSwitchKanbanHost',
    setup() {
      useChoyViewRouteSwitch({ store });
      return () => h('div', 'kanban');
    },
  });
  const kanbanMounted = mountApp(KanbanHost as any, { plugins: [kanbanRouter] });
  await flushPromises();
  expect(store.state.queryState.appliedGroups).toEqual(['Revoked']);
  expect(store.state.queryState.pagination).toEqual({ limit: 40, offset: 0 });

  listMounted.unmount();
  kanbanMounted.unmount();
});

test('useChoyViewRouteSwitch: same viewKind does not clear offset', async () => {
  const store = {
    state: {
      queryState: {
        appliedGroups: ['State'] as string[],
        pagination: { limit: 40, offset: 80 },
      },
    },
  };
  const { router, route } = createFeStubRouter({
    route: {
      path: '/sandbox/records',
      fullPath: '/sandbox/records',
      meta: { viewKind: 'list', defaultGroups: ['State'] },
    },
  });
  const Host = defineComponent({
    name: 'ViewSwitchSameKindHost',
    setup() {
      useChoyViewRouteSwitch({ store });
      return () => h('div', 'ok');
    },
  });
  const mounted = mountApp(Host as any, { plugins: [router] });
  await flushPromises();
  expect(store.state.queryState.pagination.offset).toBe(80);

  // Same kind, different groups content → applyGroups runs but kind latch unchanged → keep offset.
  route.meta = { viewKind: 'list', defaultGroups: ['Other'] };
  await nextTick();
  await flushPromises();
  expect(store.state.queryState.appliedGroups).toEqual(['Other']);
  expect(store.state.queryState.pagination).toEqual({ limit: 40, offset: 80 });

  mounted.unmount();
});
