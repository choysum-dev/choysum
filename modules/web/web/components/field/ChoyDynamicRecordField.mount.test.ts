// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, h, nextTick, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';

import type { UseField } from '@/web/web/composables/useField';
import { flushPromises, fnRecorder, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ChoyFieldBase from './ChoyFieldBase.vue';
import ChoyDynamicRecordField from './ChoyDynamicRecordField.vue';
import RelationCombobox from '@/web/web/components/internal/RelationCombobox.vue';
import Input from '../vendor/ui/input/Input.vue';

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
          h(
            'button',
            {
              type: 'button',
              'data-testid': 'choy-dynamic-record-clear',
              onClick: () => {
                emit('update:modelValue', null);
                emit('select', null);
              },
            },
            'clear',
          ),
          h(
            'button',
            {
              type: 'button',
              'data-testid': 'choy-dynamic-record-search',
              onClick: async () => {
                await p.search?.('x', { limit: p.pageSize || 20 });
              },
            },
            'search',
          ),
        ]);
    },
  });

  stubSfc(Input as any, {
    name: 'InputStub',
    props: {
      modelValue: { type: [String, Number], default: '' },
      placeholder: { type: String, default: undefined },
      class: { type: String, default: undefined },
    },
    emits: ['update:modelValue'],
    setup(p: any, { emit }: any) {
      return () =>
        h('input', {
          'data-testid': 'choy-dynamic-record-model',
          value: p.modelValue,
          onInput: (e: any) => emit('update:modelValue', e?.target?.value ?? ''),
        });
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
    restoreSfc(Input as any);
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

  test('when DisplayName equals id, falls back to Title/NameChar', async () => {
    const Browse = fnRecorder(async (id: string) => ({
      Id: id,
      DisplayName: id,
      Title: '记录-10',
      NameChar: 'nc',
    }));
    const { binding } = makeBinding({ resId: 'rec1', model: 'sandbox.SandboxRecord' });
    const m = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding,
        renderMode: 'form',
        createTargetStore: (model: string) => ({ Browse, fullModelName: model }),
      },
    });
    await flushPromises();
    await nextTick();
    const el = m.q('[data-anchor="choy.dynamic-record"]') as HTMLElement;
    expect((el.textContent || '').includes('记录-10')).toBe(true);
    expect((el.textContent || '').includes('rec1')).toBe(false);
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
    // QuickJS host may lack KeyboardEvent; synthesize a minimal keydown payload.
    display.dispatchEvent(new Event('keydown'));
    await flushPromises();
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

  test('edit: free-text model change clears id', async () => {
    const Browse = fnRecorder(async (id: string) => ({ Id: id, DisplayName: 'Virt seed' }));
    const { binding, value, record } = makeBinding({
      edit: true,
      resId: 'rec1',
      model: 'sandbox.SandboxRecord',
    });
    const m = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding,
        renderMode: 'form',
        createTargetStore: (model: string) => ({ Browse, fullModelName: model }),
      },
    });
    await flushPromises();
    await nextTick();
    const input = m.q('[data-testid="choy-dynamic-record-model"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    input.value = 'sandbox.Other';
    input.dispatchEvent(new Event('input'));
    await nextTick();
    expect(String(record.value.Model)).toBe('sandbox.Other');
    expect(value.value == null || value.value === '').toBe(true);
    m.unmount();
  });

  test('edit: combobox select writes id and clear empties it', async () => {
    const Browse = fnRecorder(async (id: string) => ({ Id: id, DisplayName: 'Virt seed' }));
    const NameSearch = fnRecorder(async () => [{ Id: 'picked1', DisplayName: 'Picked One' }]);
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
          NameSearch,
          fullModelName: model,
        }),
      },
    });
    await flushPromises();
    await nextTick();
    const combo = m.q('[data-testid="choy-dynamic-record-combobox"]') as HTMLButtonElement;
    combo.click();
    await flushPromises();
    await nextTick();
    expect(String(value.value)).toBe('picked1');
    const searchBtn = m.q('[data-testid="choy-dynamic-record-search"]') as HTMLButtonElement;
    searchBtn.click();
    await flushPromises();
    expect(NameSearch.calls.length).toBeGreaterThan(0);
    const clear = m.q('[data-testid="choy-dynamic-record-clear"]') as HTMLButtonElement;
    clear.click();
    await nextTick();
    expect(value.value == null || value.value === '').toBe(true);
    m.unmount();
  });

  test('edit: NameSearch missing / store create failure degrades safely', async () => {
    const Browse = fnRecorder(async (id: string) => ({ Id: id, DisplayName: 'Virt seed' }));
    const { binding } = makeBinding({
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
          // No NameSearch: search path should return [].
          fullModelName: model,
        }),
      },
    });
    await flushPromises();
    await nextTick();
    const searchBtn = m.q('[data-testid="choy-dynamic-record-search"]') as HTMLButtonElement;
    searchBtn.click();
    await flushPromises();
    m.unmount();

    const { binding: binding2 } = makeBinding({
      edit: true,
      resId: null,
      model: '',
      selectionModels: ['sandbox.SandboxRecord'],
    });
    const m2 = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding: binding2,
        renderMode: 'form',
        createTargetStore: () => {
          throw new Error('no store');
        },
      },
    });
    await flushPromises();
    // Disabled combobox when model is blank; search should no-op.
    const searchBtn2 = m2.q('[data-testid="choy-dynamic-record-search"]') as HTMLButtonElement;
    searchBtn2.click();
    await flushPromises();
    m2.unmount();
  });

  test('Browse failure leaves id visible and can retry', async () => {
    let fail = true;
    const Browse = fnRecorder(async (id: string) => {
      if (fail) throw new Error('transient');
      return { Id: id, DisplayName: 'Recovered' };
    });
    const { binding, record } = makeBinding({ resId: 'rec1', model: 'sandbox.SandboxRecord' });
    const m = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding,
        renderMode: 'form',
        createTargetStore: (model: string) => ({ Browse, fullModelName: model }),
      },
    });
    await flushPromises();
    await nextTick();
    const el = m.q('[data-anchor="choy.dynamic-record"]') as HTMLElement;
    expect((el.textContent || '').includes('rec1')).toBe(true);
    fail = false;
    record.value = { ...record.value, Model: 'sandbox.SandboxRecord', ResId: 'rec1' };
    // Force re-hydrate by clearing and remounting key path via model tweak
    record.value = { ...record.value, Model: 'sandbox.Other' };
    await nextTick();
    record.value = { ...record.value, Model: 'sandbox.SandboxRecord' };
    await flushPromises();
    await nextTick();
    m.unmount();
  });

  test('modelProp fallback, resolveRecord fn, NameSearch reject, keydown, hydrate recovery', async () => {
    const Browse = fnRecorder(async (id: string) => ({ Id: id, Title: 'FromTitle' }));
    let nameSearchCalls = 0;
    const NameSearch = async () => {
      nameSearchCalls += 1;
      throw new Error('search boom');
    };
    const { binding, value, record } = makeBinding({
      edit: true,
      resId: 'rec1',
      model: 'sandbox.SandboxRecord',
      selectionModels: ['sandbox.SandboxRecord', 'sandbox.Other'],
    });
    // Drop meta.modelField so resolvedModelProp falls through to props.modelProp.
    (binding as any).meta = {
      type: 'DynamicRecord',
      size: 20,
      selectionModels: ['sandbox.SandboxRecord', 'sandbox.Other'],
    };

    const m = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding,
        modelProp: 'Model',
        renderMode: 'form',
        valueClickable: true,
        createTargetStore: (model: string) => ({ Browse, NameSearch, fullModelName: model }),
      },
    });
    await flushPromises();
    await nextTick();

    const ss = m.setupState() as any;
    expect(ss?.resolveRecord).toBeTruthy();
    expect(ss.resolveRecord(() => record.value)?.Model).toBe('sandbox.SandboxRecord');
    // Throwing getter falls back to binding.recordRef root (catch only clears the arg).
    expect(
      ss.resolveRecord(() => {
        throw new Error('nope');
      })?.Model,
    ).toBe('sandbox.SandboxRecord');
    expect(ss.resolveRecord(() => ({ value: record.value }))?.Model).toBe('sandbox.SandboxRecord');

    ss.onModelSelectChange('sandbox.SandboxRecord', () => binding.fieldRef(), record.value);
    expect(value.value).toBe('rec1');
    const opts = await ss.makeRelationSearch('q', { limit: 5 }, record.value);
    expect(Array.isArray(opts) && opts.length === 0).toBe(true);
    expect(nameSearchCalls).toBeGreaterThan(0);

    const fakeEnter = { key: 'Enter', preventDefault: fnRecorder() };
    ss.onDisplayValueKeydown('rec1', record.value, fakeEnter);
    expect(fakeEnter.preventDefault.calls.length).toBe(1);
    const fakeSpace = { key: ' ', preventDefault: fnRecorder() };
    ss.onDisplayValueKeydown('rec1', record.value, fakeSpace);
    expect(fakeSpace.preventDefault.calls.length).toBe(1);
    ss.onDisplayValueKeydown('rec1', record.value, { key: 'a', preventDefault: fnRecorder() });
    m.unmount();

    const throwBinding = makeBinding({
      edit: true,
      resId: 'keep',
      model: 'sandbox.SandboxRecord',
      selectionModels: ['sandbox.SandboxRecord'],
    }).binding;
    const mThrow = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding: throwBinding,
        renderMode: 'form',
        createTargetStore: () => {
          throw new Error('no store');
        },
      },
    });
    await flushPromises();
    const ssThrow = mThrow.setupState() as any;
    expect(await ssThrow.makeRelationSearch('q', { limit: 5 }, undefined)).toEqual([]);
    // setupState unwraps refs; assign Sets directly.
    ssThrow.hydrateFailedKeys = new Set();
    ssThrow.hydrateInflightKeys = new Set();
    ssThrow.scheduleHydrate('sandbox.SandboxRecord', 'x1');
    await flushPromises();
    expect(ssThrow.hydrateFailedKeys.has('sandbox.SandboxRecord|x1')).toBe(true);
    mThrow.unmount();

    // Mark key failed while Browse is in-flight so success clears hydrateFailedKeys.
    let release!: (row: any) => void;
    const pending = new Promise<any>(resolve => {
      release = resolve;
    });
    const Browse2 = fnRecorder(async (_id: string) => pending);
    const { binding: b2 } = makeBinding({ resId: 'rec9', model: 'sandbox.SandboxRecord' });
    const m2 = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding: b2,
        renderMode: 'form',
        createTargetStore: (model: string) => ({ Browse: Browse2, fullModelName: model }),
      },
    });
    await nextTick();
    const ss2 = m2.setupState() as any;
    ss2.hydrateFailedKeys = new Set(['sandbox.SandboxRecord|rec9']);
    release({ Id: 'rec9', Name: 'RecoveredName' });
    await flushPromises();
    await nextTick();
    expect(String(ss2.hydratedLabels.get('sandbox.SandboxRecord|rec9'))).toBe('RecoveredName');
    expect(ss2.hydrateFailedKeys.has('sandbox.SandboxRecord|rec9')).toBe(false);
    m2.unmount();
  });

  test('list: multiple row keys hydrate into a shared cache without thrashing', async () => {
    const Browse = fnRecorder(async (id: string) => ({ Id: id, DisplayName: `Label-${id}` }));
    const { binding } = makeBinding({ resId: null, model: '' });
    const m = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding,
        renderMode: 'table',
        createTargetStore: (model: string) => ({ Browse, fullModelName: model }),
      },
    });
    await flushPromises();
    const ss = m.setupState() as any;
    const rowA = { Model: 'sandbox.A', ResId: 'a1' };
    const rowB = { Model: 'sandbox.B', ResId: 'b1' };
    expect(ss.labelFor(rowA, 'a1')).toBe('a1');
    expect(ss.labelFor(rowB, 'b1')).toBe('b1');
    await flushPromises();
    await nextTick();
    expect(ss.labelFor(rowA, 'a1')).toBe('Label-a1');
    expect(ss.labelFor(rowB, 'b1')).toBe('Label-b1');
    const callsAfter = Browse.calls.length;
    // Re-read both keys: cache hits must not schedule more Browse.
    expect(ss.labelFor(rowA, 'a1')).toBe('Label-a1');
    expect(ss.labelFor(rowB, 'b1')).toBe('Label-b1');
    expect(Browse.calls.length).toBe(callsAfter);
    m.unmount();
  });

  test('hydrate: DisplayName===id with no better field; stale/failed race branches', async () => {
    // All label candidates empty or === id → keep DisplayName (even when it equals id).
    const BrowseDn = fnRecorder(async (id: string) => ({
      Id: id,
      DisplayName: id,
      Name: id,
      Title: '',
      NameChar: null,
    }));
    const { binding: bDn } = makeBinding({ resId: 'only-id', model: 'sandbox.SandboxRecord' });
    const mDn = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding: bDn,
        renderMode: 'form',
        createTargetStore: (model: string) => ({ Browse: BrowseDn, fullModelName: model }),
      },
    });
    await flushPromises();
    await nextTick();
    const elDn = mDn.q('[data-anchor="choy.dynamic-record"]') as HTMLElement;
    expect((elDn.textContent || '').includes('only-id')).toBe(true);
    mDn.unmount();

    // Blank DisplayName and no other fields → fall back to id.
    const BrowseBlank = fnRecorder(async (id: string) => ({ Id: id }));
    const { binding: bBlank } = makeBinding({ resId: 'blank-dn', model: 'sandbox.SandboxRecord' });
    const mBlank = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding: bBlank,
        renderMode: 'form',
        createTargetStore: (model: string) => ({ Browse: BrowseBlank, fullModelName: model }),
      },
    });
    await flushPromises();
    await nextTick();
    const ssBlank = mBlank.setupState() as any;
    expect(String(ssBlank.hydratedLabels.get('sandbox.SandboxRecord|blank-dn'))).toBe('blank-dn');
    mBlank.unmount();

    // runHydrate early-return when key already hydrated or already failed.
    const BrowseLate = fnRecorder(async () => ({ Id: 'late', DisplayName: 'Late' }));
    const { binding: bLate } = makeBinding({ resId: 'late', model: 'sandbox.SandboxRecord' });
    const mLate = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding: bLate,
        renderMode: 'form',
        createTargetStore: (model: string) => ({ Browse: BrowseLate, fullModelName: model }),
      },
    });
    await flushPromises();
    const ssLate = mLate.setupState() as any;
    const keyLate = 'sandbox.SandboxRecord|late';
    expect(ssLate.hydratedLabels.has(keyLate)).toBe(true);
    // Already hydrated: scheduleHydrate no-ops; force runHydrate early exit.
    ssLate.scheduleHydrate('sandbox.SandboxRecord', 'late');
    await ssLate.runHydrate('sandbox.SandboxRecord', 'late', keyLate);
    expect(BrowseLate.calls.length).toBe(1);

    ssLate.hydrateFailedKeys = new Set(['sandbox.SandboxRecord|fail-early']);
    ssLate.hydrateInflightKeys = new Set(['sandbox.SandboxRecord|fail-early']);
    await ssLate.runHydrate('sandbox.SandboxRecord', 'fail-early', 'sandbox.SandboxRecord|fail-early');
    expect(ssLate.hydrateInflightKeys.has('sandbox.SandboxRecord|fail-early')).toBe(false);
    mLate.unmount();

    // Stale success: label already present when Browse resolves → drop completion.
    let releaseOk!: (row: any) => void;
    const pendingOk = new Promise<any>(resolve => {
      releaseOk = resolve;
    });
    const BrowseStaleOk = fnRecorder(async () => pendingOk);
    const { binding: bOk } = makeBinding({ resId: 'stale-ok', model: 'sandbox.SandboxRecord' });
    const mOk = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding: bOk,
        renderMode: 'form',
        createTargetStore: (model: string) => ({ Browse: BrowseStaleOk, fullModelName: model }),
      },
    });
    await nextTick();
    const ssOk = mOk.setupState() as any;
    const keyOk = 'sandbox.SandboxRecord|stale-ok';
    ssOk.hydratedLabels = new Map([[keyOk, 'Prefilled']]);
    releaseOk({ Id: 'stale-ok', DisplayName: 'ShouldNotWin' });
    await flushPromises();
    await nextTick();
    expect(String(ssOk.hydratedLabels.get(keyOk))).toBe('Prefilled');
    mOk.unmount();

    // Stale failure: label already present when Browse rejects → keep cache, skip fail mark.
    let rejectBrowse!: (err: Error) => void;
    const pendingFail = new Promise<any>((_resolve, reject) => {
      rejectBrowse = reject;
    });
    const BrowseStaleFail = fnRecorder(async () => pendingFail);
    const { binding: bFail } = makeBinding({ resId: 'stale-fail', model: 'sandbox.SandboxRecord' });
    const mFail = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding: bFail,
        renderMode: 'form',
        createTargetStore: (model: string) => ({ Browse: BrowseStaleFail, fullModelName: model }),
      },
    });
    await nextTick();
    const ssFail = mFail.setupState() as any;
    const keyFail = 'sandbox.SandboxRecord|stale-fail';
    ssFail.hydratedLabels = new Map([[keyFail, 'KeepMe']]);
    ssFail.hydrateFailedKeys = new Set();
    rejectBrowse(new Error('browse boom'));
    await flushPromises();
    await nextTick();
    expect(String(ssFail.hydratedLabels.get(keyFail))).toBe('KeepMe');
    expect(ssFail.hydrateFailedKeys.has(keyFail)).toBe(false);
    mFail.unmount();
  });

  test('edit: readonly companion model renders fixed text', async () => {
    const Browse = fnRecorder(async (id: string) => ({ Id: id, DisplayName: 'Virt seed' }));
    const { binding } = makeBinding({
      edit: true,
      resId: 'rec1',
      model: 'sandbox.SandboxRecord',
      selectionModels: ['sandbox.SandboxRecord', 'sandbox.Other'],
    });
    (binding as any).store = {
      getFieldMeta: (name: string) => (name === 'Model' ? { isReadonly: true } : undefined),
      metadata: { fields: { Model: { isReadonly: true }, ResId: { type: 'DynamicRecord' } } },
    };
    const m = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding,
        store: (binding as any).store,
        renderMode: 'form',
        createTargetStore: (model: string) => ({ Browse, fullModelName: model }),
      },
    });
    await flushPromises();
    await nextTick();
    const modelEl = m.q('[data-testid="choy-dynamic-record-model"]') as HTMLElement;
    expect(modelEl.tagName.toLowerCase()).toBe('span');
    expect((modelEl.textContent || '').includes('sandbox.SandboxRecord')).toBe(true);
    // Readonly path must not mount the editable select/input (same testid).
    expect(m.setupState().isModelFieldReadonly).toBe(true);
    m.unmount();
  });

  test('hydrate: Browse requests only fields present on target metadata', async () => {
    const Browse = fnRecorder(async (id: string, fields?: string[]) => {
      expect(fields).toEqual(['Id', 'DisplayName']);
      return { Id: id, DisplayName: 'DN-only' };
    });
    const { binding } = makeBinding({ resId: 'meta1', model: 'sandbox.SandboxRecord' });
    const m = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding,
        renderMode: 'form',
        createTargetStore: (model: string) => ({
          Browse,
          fullModelName: model,
          metadata: { fields: { Id: {}, DisplayName: {} } },
        }),
      },
    });
    await flushPromises();
    await nextTick();
    expect(Browse.calls.length).toBeGreaterThan(0);
    const el = m.q('[data-anchor="choy.dynamic-record"]') as HTMLElement;
    expect((el.textContent || '').includes('DN-only')).toBe(true);
    m.unmount();
  });

  test('hydrate: returning to a failed target clears fail marker and retries', async () => {
    // Fail lands after leaving the target so prevKey cleanup does not clear it.
    let releaseFail!: (err: Error) => void;
    const pendingFail = new Promise<any>((_resolve, reject) => {
      releaseFail = reject;
    });
    let phase: 'pending' | 'ok' = 'pending';
    const Browse = fnRecorder(async (id: string) => {
      if (phase === 'pending' && id === 'retry1') return pendingFail;
      return { Id: id, DisplayName: `Label-${id}` };
    });
    const { binding, record, value } = makeBinding({ resId: 'retry1', model: 'sandbox.SandboxRecord' });
    const m = mountApp(ChoyDynamicRecordField as any, {
      props: {
        binding,
        renderMode: 'form',
        createTargetStore: (model: string) => ({ Browse, fullModelName: model }),
      },
    });
    await nextTick();
    const ss = m.setupState() as any;

    // Leave before the first Browse rejects.
    value.value = 'other';
    record.value = { ...record.value, ResId: 'other', Model: 'sandbox.Other' };
    await nextTick();
    releaseFail(new Error('late fail'));
    await flushPromises();
    expect(ss.hydrateFailedKeys.has('sandbox.SandboxRecord|retry1')).toBe(true);

    phase = 'ok';
    value.value = 'retry1';
    record.value = { ...record.value, ResId: 'retry1', Model: 'sandbox.SandboxRecord' };
    await flushPromises();
    await nextTick();
    expect(String(ss.hydratedLabels.get('sandbox.SandboxRecord|retry1'))).toBe('Label-retry1');
    expect(ss.hydrateFailedKeys.has('sandbox.SandboxRecord|retry1')).toBe(false);
    m.unmount();
  });
});
