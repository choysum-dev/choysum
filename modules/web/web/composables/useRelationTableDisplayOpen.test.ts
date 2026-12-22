// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { clearModelRouteIndex, rebuildModelRouteIndex } from '@/web/web/navigation/modelRouteIndex';
import {
  hasDeclaredDetailTo,
  relationTableRowRecord,
  useRelationTableDisplayOpen,
} from './useRelationTableDisplayOpen';

const createFeStubRouter = (VueRouter as any).createFeStubRouter as (overrides?: object) => {
  router: {
    push: (to: unknown) => Promise<unknown>;
    getRoutes?: () => unknown[];
  };
};

const sessionRoutes = [
  {
    path: '/auth/sessions/:id',
    name: 'SessionDetail',
    meta: { model: 'auth.Session', pageKind: 'record' },
  },
];

function wrapPush(router: { push: (to: unknown) => Promise<unknown> }) {
  const pushes: unknown[] = [];
  const orig = router.push.bind(router);
  router.push = (to: unknown) => {
    pushes.push(to);
    return orig(to);
  };
  return pushes;
}

describe('useRelationTableDisplayOpen', () => {
  afterEach(() => {
    clearModelRouteIndex();
  });

  test('hasDeclaredDetailTo treats omit and false as no override', () => {
    expect(hasDeclaredDetailTo(undefined)).toBe(false);
    expect(hasDeclaredDetailTo(null)).toBe(false);
    expect(hasDeclaredDetailTo(false)).toBe(false);
    expect(hasDeclaredDetailTo('')).toBe(false);
    expect(hasDeclaredDetailTo('/auth/users/:id')).toBe(true);
    expect(hasDeclaredDetailTo(() => '/auth/users/u1')).toBe(true);
  });

  test('relationTableRowRecord unwraps payload / raw wrappers', () => {
    expect(relationTableRowRecord(null)).toBeNull();
    expect(relationTableRowRecord({ rowData: { Id: 'a' } })).toEqual({ Id: 'a' });
    expect(relationTableRowRecord({ rowData: { payload: { Id: 'b' } } })).toEqual({ Id: 'b' });
    expect(relationTableRowRecord({ rowData: { raw: { Id: 'c' } } })).toEqual({ Id: 'c' });
  });

  test('display open pushes the declared path; edit mode stays closed', async () => {
    setActivePinia(createPinia());
    const { router } = createFeStubRouter({
      route: { path: '/auth/tokens/t1', fullPath: '/auth/tokens/t1' },
    });
    const pushes = wrapPush(router);

    let api: ReturnType<typeof useRelationTableDisplayOpen> | null = null;
    const Host = defineComponent({
      setup() {
        api = useRelationTableDisplayOpen({
          detailTo: '/auth/sessions/:id',
          targetModel: '',
          enabled: true,
        });
        return () => h('div');
      },
    });
    const mounted = mountApp(Host as any, { plugins: [createPinia(), router as any] });
    await flushPromises();
    await nextTick();

    expect(api!.isOpenable.value).toBe(true);
    expect(api!.tryOpenRow({ Id: '' })).toBe(false);
    expect(api!.tryOpenRow({ Id: 's1' })).toBe(true);
    await flushPromises();
    expect(pushes.some((p) => String(p).includes('/auth/sessions/s1'))).toBe(true);
    mounted.unmount();

    let off: ReturnType<typeof useRelationTableDisplayOpen> | null = null;
    const HostOff = defineComponent({
      setup() {
        off = useRelationTableDisplayOpen({
          detailTo: '/auth/sessions/:id',
          targetModel: '',
          enabled: false,
        });
        return () => h('div');
      },
    });
    const m2 = mountApp(HostOff as any, { plugins: [createPinia(), router as any] });
    await flushPromises();
    expect(off!.isOpenable.value).toBe(false);
    expect(off!.tryOpenRow({ Id: 's2' })).toBe(false);
    m2.unmount();
  });

  test('omitted detailTo uses the relation model-route index', async () => {
    setActivePinia(createPinia());
    const { router } = createFeStubRouter({
      route: { path: '/auth/tokens/t1', fullPath: '/auth/tokens/t1' },
    });
    (router as any).getRoutes = () => sessionRoutes;
    rebuildModelRouteIndex(sessionRoutes as any);
    const pushes = wrapPush(router);

    let api: ReturnType<typeof useRelationTableDisplayOpen> | null = null;
    const Host = defineComponent({
      setup() {
        api = useRelationTableDisplayOpen({
          detailTo: undefined,
          targetModel: 'auth.Session',
          enabled: true,
        });
        return () => h('div');
      },
    });
    const mounted = mountApp(Host as any, { plugins: [createPinia(), router as any] });
    await flushPromises();
    expect(api!.isOpenable.value).toBe(true);
    expect(api!.tryOpenRow({ Id: 's1' })).toBe(true);
    await flushPromises();
    expect(pushes.some((p) => String(p).includes('/auth/sessions/s1'))).toBe(true);
    mounted.unmount();
  });

  test('omitted detailTo stays closed without a model index hit', async () => {
    setActivePinia(createPinia());
    const { router } = createFeStubRouter({
      route: { path: '/auth/tokens/t1', fullPath: '/auth/tokens/t1' },
    });
    (router as any).getRoutes = () => [];
    const pushes = wrapPush(router);

    let api: ReturnType<typeof useRelationTableDisplayOpen> | null = null;
    const Host = defineComponent({
      setup() {
        api = useRelationTableDisplayOpen({
          detailTo: undefined,
          targetModel: 'auth.Session',
          enabled: true,
        });
        return () => h('div');
      },
    });
    const mounted = mountApp(Host as any, { plugins: [createPinia(), router as any] });
    await flushPromises();
    expect(api!.isOpenable.value).toBe(false);
    expect(api!.tryOpenRow({ Id: 's1' })).toBe(false);
    expect(pushes.length).toBe(0);
    mounted.unmount();
  });

  test('detailTo false stays closed even when the model is indexed', async () => {
    setActivePinia(createPinia());
    const { router } = createFeStubRouter({
      route: { path: '/auth/roles/r1', fullPath: '/auth/roles/r1' },
    });
    (router as any).getRoutes = () => sessionRoutes;
    rebuildModelRouteIndex(sessionRoutes as any);
    const pushes = wrapPush(router);

    let api: ReturnType<typeof useRelationTableDisplayOpen> | null = null;
    const Host = defineComponent({
      setup() {
        api = useRelationTableDisplayOpen({
          detailTo: false,
          targetModel: 'auth.Session',
          enabled: true,
        });
        return () => h('div');
      },
    });
    const mounted = mountApp(Host as any, { plugins: [createPinia(), router as any] });
    await flushPromises();
    expect(api!.isOpenable.value).toBe(false);
    expect(api!.tryOpenRow({ Id: 's1' })).toBe(false);
    expect(pushes.length).toBe(0);
    mounted.unmount();
  });

  test('host row-click listener takes over navigation', async () => {
    setActivePinia(createPinia());
    const { router } = createFeStubRouter({
      route: { path: '/auth/tokens/t1', fullPath: '/auth/tokens/t1' },
    });
    (router as any).getRoutes = () => sessionRoutes;
    rebuildModelRouteIndex(sessionRoutes as any);
    const pushes = wrapPush(router);

    let api: ReturnType<typeof useRelationTableDisplayOpen> | null = null;
    const Host = defineComponent({
      emits: ['row-click'],
      setup() {
        api = useRelationTableDisplayOpen({
          detailTo: undefined,
          targetModel: 'auth.Session',
          enabled: true,
        });
        return () => h('div');
      },
    });
    const Parent = defineComponent({
      setup() {
        return () => h(Host as any, { onRowClick: () => {} });
      },
    });
    const mounted = mountApp(Parent as any, { plugins: [createPinia(), router as any] });
    await flushPromises();
    expect(api!.hasRowClickListener.value).toBe(true);
    expect(api!.isOpenable.value).toBe(true);
    expect(api!.tryOpenRow({ Id: 's1' })).toBe(false);
    expect(pushes.length).toBe(0);
    mounted.unmount();
  });
});
