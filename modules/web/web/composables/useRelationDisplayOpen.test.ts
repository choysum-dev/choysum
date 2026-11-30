// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import {
  clearModelRouteIndex,
  rebuildModelRouteIndex,
} from '@/web/web/navigation/modelRouteIndex';
import { useRelationDisplayOpen } from './useRelationDisplayOpen';

const createFeStubRouter = (VueRouter as any).createFeStubRouter as (overrides?: object) => {
  router: {
    push: (to: unknown) => Promise<unknown>;
    getRoutes?: () => unknown[];
    currentRoute: { value: { path: string; meta?: unknown; params?: Record<string, unknown> } };
  };
};

describe('useRelationDisplayOpen', () => {
  afterEach(() => {
    clearModelRouteIndex();
  });

  test('indexes detail route and opens related via tryOpenRelated', async () => {
    setActivePinia(createPinia());
    const routes = [
      {
        path: '/partner/partners/:id',
        name: 'PartnerDetail',
        meta: { model: 'partner.Partner', pageKind: 'record' },
        children: [],
        components: {},
        instances: {},
      },
    ];
    rebuildModelRouteIndex(routes as any);
    const { router } = createFeStubRouter({
      route: { path: '/partner/partners', meta: {}, params: {} },
      router: { getRoutes: () => routes },
    });
    const pushes: unknown[] = [];
    const orig = router.push.bind(router);
    router.push = (to: unknown) => {
      pushes.push(to);
      return orig(to);
    };

    let api: ReturnType<typeof useRelationDisplayOpen> | null = null;
    const Host = defineComponent({
      setup() {
        api = useRelationDisplayOpen({ targetModel: 'partner.Partner' });
        return () => h('div');
      },
    });
    const mounted = mountApp(Host as any, { plugins: [createPinia(), router as any] });
    await flushPromises();
    await nextTick();

    expect(api!.isValueClickable.value).toBe(true);
    expect(api!.tryOpenRelated('')).toBe(false);
    expect(api!.tryOpenRelated('p1', { Id: 'p1', DisplayName: 'P' })).toBe(true);
    await flushPromises();
    expect(pushes.some((p) => String(p).includes('p1') || JSON.stringify(p).includes('p1'))).toBe(
      true,
    );
    mounted.unmount();
  });

  test('forced valueClickable overrides index', async () => {
    setActivePinia(createPinia());
    const { router } = createFeStubRouter({
      router: { getRoutes: () => [] },
    });
    let api: ReturnType<typeof useRelationDisplayOpen> | null = null;
    const Host = defineComponent({
      setup() {
        api = useRelationDisplayOpen({
          targetModel: 'partner.Partner',
          valueClickable: true,
        });
        return () => h('div');
      },
    });
    const mounted = mountApp(Host as any, { plugins: [router as any] });
    await flushPromises();
    expect(api!.isValueClickable.value).toBe(true);
    mounted.unmount();

    let off: ReturnType<typeof useRelationDisplayOpen> | null = null;
    const HostOff = defineComponent({
      setup() {
        off = useRelationDisplayOpen({
          targetModel: 'partner.Partner',
          valueClickable: false,
        });
        return () => h('div');
      },
    });
    const m2 = mountApp(HostOff as any, { plugins: [router as any] });
    await flushPromises();
    expect(off!.isValueClickable.value).toBe(false);
    m2.unmount();
  });
});
