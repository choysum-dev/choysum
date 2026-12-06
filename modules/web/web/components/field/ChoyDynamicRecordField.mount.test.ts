// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, h, nextTick, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';

import type { UseField } from '@/web/web/composables/useField';
import { flushPromises, fnRecorder, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ChoyFieldBase from './ChoyFieldBase.vue';
import ChoyDynamicRecordField from './ChoyDynamicRecordField.vue';

function makeBinding(opts?: { resId?: string; model?: string }): { binding: UseField } {
  const value = ref(opts?.resId ?? 'rec1');
  const record = ref({
    Id: 'evt1',
    Model: opts?.model ?? 'sandbox.SandboxRecord',
    ResId: opts?.resId ?? 'rec1',
  });
  const binding = {
    env: {
      isForm: true,
      isEditMode: false,
      viewMode: 'display',
      fieldPrefix: null,
    },
    prop: 'ResId',
    meta: { type: 'char', size: 20 } as any,
    fieldRef: () => value as any,
    fieldRefOf: () => value as any,
    recordRef: () => computed(() => record.value) as any,
    registerFields: () => {},
    store: undefined,
    asView: () => ({ fieldValue: () => value }) as any,
  } as any;
  return { binding };
}

function installStubs() {
  stubSfc(ChoyFieldBase as any, {
    name: 'ChoyFieldBase',
    inheritAttrs: false,
    props: {
      binding: { type: Object, required: true },
      toView: { type: Function, default: undefined },
      fromView: { type: Function, default: undefined },
      rules: { type: Array, default: undefined },
      label: { type: String, default: undefined },
      formItemProps: { type: Object, default: undefined },
      orientation: { type: String, default: undefined },
      vColumnProps: { type: Object, default: undefined },
      required: { type: [Boolean, Function, Object], default: undefined },
      readonly: { type: [Boolean, Function, Object], default: undefined },
      visible: { type: [Boolean, Function, Object], default: undefined },
      cellVisible: { type: [Boolean, Function, Object], default: undefined },
      renderMode: { type: String, default: undefined },
      showInlineError: { type: Boolean, default: undefined },
    },
    setup(p: any, { slots }: any) {
      const fieldValue = () => (p.binding as UseField).fieldRef();
      const rootRef = (p.binding as UseField).recordRef() as any;
      const record = rootRef && typeof rootRef === 'object' && 'value' in rootRef ? rootRef.value : rootRef;
      return () =>
        h('div', { class: 'ob' }, [
          slots.edit?.({ fieldValue, record }),
          slots.display?.({ fieldValue, record }),
        ]);
    },
  });
}

describe('ChoyDynamicRecordField', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    installStubs();
  });
  afterEach(() => {
    restoreSfc(ChoyFieldBase as any);
  });

  test('Browses target model and shows DisplayName', async () => {
    const Browse = fnRecorder(async (id: string) => ({ Id: id, DisplayName: 'Virt seed' }));
    const { binding } = makeBinding({ resId: 'rec1', model: 'sandbox.SandboxRecord' });
    const m = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding,
        modelProp: 'Model',
        renderMode: 'form',
        createTargetStore: (model: string) => ({ Browse, fullModelName: model }),
      },
    });
    await flushPromises();
    await nextTick();
    const el = m.q('[data-anchor="choy.dynamic-record"]') as HTMLElement | null;
    expect(el).toBeTruthy();
    expect((el!.textContent || '').includes('Virt seed')).toBe(true);
    expect(Browse.calls.length).toBeGreaterThan(0);
    expect(String(Browse.calls[0]?.[0] || '')).toBe('rec1');
    m.unmount();
  });

  test('click opens related record via model route index', async () => {
    const VueRouter = await import('vue-router');
    const routes = [
      {
        path: '/sandbox/records/:id',
        name: 'SandboxRecordDetail',
        meta: { model: 'sandbox.SandboxRecord', pageKind: 'record' },
        children: [],
        components: {},
        instances: {},
      },
    ];
    const { router } = (VueRouter as any).createFeStubRouter({
      route: { path: '/audit/record-events/1', fullPath: '/audit/record-events/1' },
      router: { getRoutes: () => routes },
    });
    const pushes: unknown[] = [];
    const orig = router.push.bind(router);
    router.push = (to: unknown) => {
      pushes.push(to);
      return orig(to);
    };
    const { rebuildModelRouteIndex } = await import('@/web/web/navigation/modelRouteIndex');
    rebuildModelRouteIndex(routes as any);

    const Browse = fnRecorder(async (id: string) => ({ Id: id, DisplayName: 'Virt seed' }));
    const { binding } = makeBinding();
    const m = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding,
        modelProp: 'Model',
        renderMode: 'form',
        valueClickable: 'auto',
        createTargetStore: (model: string) => ({ Browse, fullModelName: model }),
      },
      plugins: [createPinia(), router as any],
    });
    await flushPromises();
    await nextTick();
    const display = m.q('[data-anchor="choy.dynamic-record"]') as HTMLElement;
    expect(display.getAttribute('role')).toBe('button');
    display.click();
    await flushPromises();
    expect(
      pushes.some(p => String(p).includes('rec1') || JSON.stringify(p).includes('rec1')),
    ).toBe(true);
    m.unmount();
  });
});
