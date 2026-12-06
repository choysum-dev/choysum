// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, h, nextTick, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';

import type { UseField } from '@/web/web/composables/useField';
import { flushPromises, fnRecorder, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ChoyFieldBase from './ChoyFieldBase.vue';
import ChoyDynamicRecordField from './ChoyDynamicRecordField.vue';
import RelationCombobox from '@/web/web/components/internal/RelationCombobox.vue';

function makeBinding(opts?: {
  resId?: string | null;
  model?: string;
  edit?: boolean;
  selectionModels?: string[];
}): { binding: UseField; value: any; record: any } {
  const initialId = opts && 'resId' in opts ? opts.resId ?? null : 'rec1';
  const value = ref(initialId);
  const record = ref({
    Id: 'evt1',
    Model: opts?.model ?? 'sandbox.SandboxRecord',
    ResId: initialId,
  });
  const fieldRef = computed({
    get: () => value.value,
    set: (v: any) => {
      value.value = v;
      record.value = { ...record.value, ResId: v };
    },
  });
  const binding = {
    env: {
      isForm: true,
      isEditMode: opts?.edit === true,
      viewMode: opts?.edit ? 'edit' : 'display',
      fieldPrefix: null,
    },
    prop: 'ResId',
    meta: {
      type: 'DynamicRecord',
      size: 20,
      modelField: 'Model',
      selectionModels: opts?.selectionModels,
    } as any,
    fieldRef: () => fieldRef as any,
    fieldRefOf: () => fieldRef as any,
    recordRef: () => computed(() => record.value) as any,
    registerFields: () => {},
    store: undefined,
    asView: () => ({ fieldValue: () => fieldRef }) as any,
  } as any;
  return { binding, value, record };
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
      const editMode = Boolean((p.binding as any)?.env?.isEditMode);
      return () =>
        h('div', { class: 'ob' }, [
          editMode
            ? slots.edit?.({
                fieldValue,
                record,
                inputId: 'dr-id',
                inputName: 'ResId',
                describedBy: '',
                invalid: false,
              })
            : null,
          slots.display?.({ fieldValue, record }),
        ]);
    },
  });

  stubSfc(RelationCombobox as any, {
    name: 'RelationComboboxStub',
    inheritAttrs: false,
    props: {
      modelValue: { type: [String, Number, Object], default: null },
      selectedOption: { type: Object, default: null },
      search: { type: Function, default: undefined },
      searchKey: { type: String, default: undefined },
      clearable: { type: Boolean, default: false },
      placeholder: { type: String, default: undefined },
      disabled: { type: Boolean, default: false },
      pageSize: { type: Number, default: 20 },
      id: { type: String, default: undefined },
      name: { type: String, default: undefined },
    },
    emits: ['select', 'update:modelValue'],
    setup(p: any, { emit }: any) {
      return () =>
        h('div', { class: 'select-stub', 'data-disabled': p.disabled ? '1' : '0' }, [
          h(
            'button',
            {
              type: 'button',
              'data-testid': 'choy-dynamic-record-combobox',
              onClick: () => {
                const opt = { id: 'picked1', label: 'Picked One', raw: { Id: 'picked1', DisplayName: 'Picked One' } };
                emit('update:modelValue', 'picked1');
                emit('select', opt);
              },
            },
            String(p.modelValue ?? ''),
          ),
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
    restoreSfc(RelationCombobox as any);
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

  test('edit: changing model clears id', async () => {
    const Browse = fnRecorder(async (id: string) => ({ Id: id, DisplayName: 'Virt seed' }));
    const { binding, value, record } = makeBinding({
      edit: true,
      resId: 'rec1',
      model: 'sandbox.SandboxRecord',
      selectionModels: ['sandbox.SandboxRecord', 'sandbox.Other'],
    });
    const m = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding,
        renderMode: 'form',
        createTargetStore: (model: string) => ({
          Browse,
          NameSearch: async () => [{ Id: 'picked1', DisplayName: 'Picked One' }],
          fullModelName: model,
        }),
      },
    });
    await flushPromises();
    await nextTick();
    const sel = m.q('[data-testid="choy-dynamic-record-model"]') as HTMLSelectElement;
    expect(sel).toBeTruthy();
    sel.value = 'sandbox.Other';
    sel.dispatchEvent(new Event('change'));
    await nextTick();
    expect(String(record.value.Model)).toBe('sandbox.Other');
    expect(value.value == null || value.value === '').toBe(true);
    m.unmount();
  });

  test('edit: combobox select writes id', async () => {
    const Browse = fnRecorder(async (id: string) => ({ Id: id, DisplayName: 'Virt seed' }));
    const { binding, value } = makeBinding({
      edit: true,
      resId: null,
      model: 'sandbox.SandboxRecord',
      selectionModels: ['sandbox.SandboxRecord'],
    });
    const m = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding,
        renderMode: 'form',
        createTargetStore: (model: string) => ({
          Browse,
          NameSearch: async () => [{ Id: 'picked1', DisplayName: 'Picked One' }],
          fullModelName: model,
        }),
      },
    });
    await flushPromises();
    await nextTick();
    const combo = m.q('[data-testid="choy-dynamic-record-combobox"]') as HTMLButtonElement;
    expect(combo).toBeTruthy();
    combo.click();
    await flushPromises();
    await nextTick();
    expect(String(value.value)).toBe('picked1');
    m.unmount();
  });
});
