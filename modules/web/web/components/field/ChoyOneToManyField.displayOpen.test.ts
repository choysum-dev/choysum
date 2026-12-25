// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * ChoyOneToManyField: display-mode row click opens the related record.
 */

import { computed, h, nextTick, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import type { UseField } from '@/web/web/composables/useField';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import { clearModelRouteIndex, rebuildModelRouteIndex } from '@/web/web/navigation/modelRouteIndex';
import ChoyFieldBase from './ChoyFieldBase.vue';
import ChoyOneToManyField from './ChoyOneToManyField.vue';
import ChoyTableColumn from '@/web/web/components/table/ChoyTableColumn.vue';
import ChoyTableHost from '@/web/web/components/internal/ChoyTableHost.vue';
import ChoyViewScope from '@/web/web/components/view/ChoyViewScope.vue';
import ChoyButton from '@/web/web/components/button/ChoyButton.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const sessionRoutes = [
  {
    path: '/auth/sessions/:id',
    name: 'SessionDetail',
    meta: { model: 'auth.Session', pageKind: 'record' },
  },
];

function makeBinding(opts: { items?: any[]; isEditMode?: boolean; relationModel?: string }) {
  const items = ref((opts.items ?? [{ Id: 's1', DisplayName: 'Session' }]).slice());
  const fieldValue = ref(items.value.slice());
  const binding: UseField = {
    env: {
      isForm: true,
      isEditMode: opts.isEditMode ?? false,
      viewMode: opts.isEditMode ? 'edit' : 'display',
      fieldPrefix: null,
    },
    prop: 'Sessions',
    meta: { type: 'oneToMany', typeAnnotation: '', relationModel: opts.relationModel } as any,
    fieldRef: () => fieldValue as any,
    fieldRefOf: () => fieldValue as any,
    recordRef: () => computed(() => ({ Id: 'parent' })) as any,
    registerFields: () => {},
    relationStore: opts.relationModel
      ? ({ metadata: { fields: {} }, fullModelName: opts.relationModel } as any)
      : ({ metadata: { fields: {} } } as any),
    asMutableArray: () => ({
      getItems: () => items.value,
      insertItem: () => {},
      removeItemAt: () => {},
    }),
    store: undefined,
    asView: () => ({ fieldValue: () => fieldValue }) as any,
  } as any;
  return { binding, items };
}

function installStubs() {
  stubSfc(ChoyFieldBase as any, {
    name: 'ChoyFieldBase',
    props: { binding: { type: Object, required: true } },
    setup(props: any, { slots }: any) {
      return () =>
        h('div', { class: 'field-base-stub' }, [
          props.binding.env.isEditMode ? slots.edit?.({}) : slots.display?.({}),
        ]);
    },
  });
  stubSfc(ChoyTableColumn as any, {
    name: 'ChoyTableColumn',
    props: { type: String },
    setup(props: any, { slots }: any) {
      return () => h('div', { class: 'ov-column-stub', 'data-type': props.type }, slots.default?.({ $index: 0 }));
    },
  });
  stubSfc(ChoyTableHost as any, {
    name: 'ChoyTableHost',
    props: { data: Array },
    emits: ['row-click'],
    setup(props: any, { slots, emit }: any) {
      return () =>
        h('div', { class: 'ov-table-stub', 'data-rows': String(Array.isArray(props.data) ? props.data.length : 0) }, [
          h(
            'button',
            {
              type: 'button',
              'data-testid': 'stub-row-click',
              onClick: () => emit('row-click', { rowIndex: 0, rowData: props.data?.[0] }),
            },
            'row',
          ),
          slots.default?.(),
          slots.footer?.(),
        ]);
    },
  });
  stubSfc(ChoyViewScope as any, {
    name: 'ChoyViewScope',
    props: ['viewMode'],
    setup(props: any, { slots }: any) {
      return () => h('div', { class: 'view-scope-stub', 'data-view-mode': props.viewMode }, slots.default?.());
    },
  });
  stubSfc(ChoyButton as any, {
    name: 'ChoyButton',
    emits: ['click'],
    setup(_: any, { slots, attrs, emit }: any) {
      return () =>
        h(
          'button',
          {
            ...attrs,
            type: 'button',
            onClick: (e: MouseEvent) => emit('click', e),
          },
          slots.default?.(),
        );
    },
  });
}

function restoreStubs() {
  restoreSfc(ChoyFieldBase as any);
  restoreSfc(ChoyTableColumn as any);
  restoreSfc(ChoyTableHost as any);
  restoreSfc(ChoyViewScope as any);
  restoreSfc(ChoyButton as any);
}

function wrapPush(router: { push: (to: unknown) => Promise<unknown> }) {
  const pushes: unknown[] = [];
  const orig = router.push.bind(router);
  router.push = (to: unknown) => {
    pushes.push(to);
    return orig(to);
  };
  return pushes;
}

describe('ChoyOneToManyField display detailTo', () => {
  afterEach(() => {
    restoreStubs();
    clearModelRouteIndex();
  });

  test('display row click navigates when detailTo is declared', async () => {
    installStubs();
    const pinia = createPinia();
    setActivePinia(pinia);
    const { router } = createFeStubRouter({
      route: { path: '/auth/tokens/t1', fullPath: '/auth/tokens/t1' },
    });
    const pushes = wrapPush(router);
    const { binding } = makeBinding({ isEditMode: false });
    const m = mountApp(ChoyOneToManyField as any, {
      props: { binding, detailTo: '/auth/sessions/:id' },
      plugins: [pinia, router as any],
    });
    await nextTick();
    m.click('[data-testid=stub-row-click]');
    await flushPromises();
    expect(pushes.some((p) => String(p).includes('/auth/sessions/s1'))).toBe(true);
    m.unmount();
  });

  test('display row click uses the relation model-route index when detailTo is omitted', async () => {
    installStubs();
    const pinia = createPinia();
    setActivePinia(pinia);
    const { router } = createFeStubRouter({
      route: { path: '/auth/tokens/t1', fullPath: '/auth/tokens/t1' },
    });
    (router as any).getRoutes = () => sessionRoutes;
    rebuildModelRouteIndex(sessionRoutes as any);
    const pushes = wrapPush(router);
    const { binding } = makeBinding({ isEditMode: false, relationModel: 'auth.Session' });
    const m = mountApp(ChoyOneToManyField as any, {
      props: { binding },
      plugins: [pinia, router as any],
    });
    await nextTick();
    m.click('[data-testid=stub-row-click]');
    await flushPromises();
    expect(pushes.some((p) => String(p).includes('/auth/sessions/s1'))).toBe(true);
    m.unmount();
  });

  test('edit-mode row click does not navigate', async () => {
    installStubs();
    const pinia = createPinia();
    setActivePinia(pinia);
    const { router } = createFeStubRouter({
      route: { path: '/auth/tokens/t1', fullPath: '/auth/tokens/t1' },
    });
    (router as any).getRoutes = () => sessionRoutes;
    rebuildModelRouteIndex(sessionRoutes as any);
    const pushes = wrapPush(router);
    const { binding } = makeBinding({ isEditMode: true, relationModel: 'auth.Session' });
    const m = mountApp(ChoyOneToManyField as any, {
      props: { binding },
      plugins: [pinia, router as any],
    });
    await nextTick();
    m.click('[data-testid=stub-row-click]');
    await flushPromises();
    expect(pushes.length).toBe(0);
    m.unmount();
  });

  test('display row click without a model index stays on the form', async () => {
    installStubs();
    const pinia = createPinia();
    setActivePinia(pinia);
    const { router } = createFeStubRouter({
      route: { path: '/auth/tokens/t1', fullPath: '/auth/tokens/t1' },
    });
    (router as any).getRoutes = () => [];
    const pushes = wrapPush(router);
    const { binding } = makeBinding({ isEditMode: false });
    const m = mountApp(ChoyOneToManyField as any, {
      props: { binding },
      plugins: [pinia, router as any],
    });
    await nextTick();
    m.click('[data-testid=stub-row-click]');
    await flushPromises();
    expect(pushes.length).toBe(0);
    m.unmount();
  });

  test('display row click stays on the form when detailTo is false', async () => {
    installStubs();
    const pinia = createPinia();
    setActivePinia(pinia);
    const { router } = createFeStubRouter({
      route: { path: '/auth/tokens/t1', fullPath: '/auth/tokens/t1' },
    });
    (router as any).getRoutes = () => sessionRoutes;
    rebuildModelRouteIndex(sessionRoutes as any);
    const pushes = wrapPush(router);
    const { binding } = makeBinding({ isEditMode: false, relationModel: 'auth.Session' });
    const m = mountApp(ChoyOneToManyField as any, {
      props: { binding, detailTo: false },
      plugins: [pinia, router as any],
    });
    await nextTick();
    m.click('[data-testid=stub-row-click]');
    await flushPromises();
    expect(pushes.length).toBe(0);
    m.unmount();
  });
});
