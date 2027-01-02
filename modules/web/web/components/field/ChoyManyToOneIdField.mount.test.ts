// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, defineComponent, h, nextTick, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';

import type { UseField } from '@/web/web/composables/useField';
import { useAuthStore } from '@/auth/web/stores/auth';
import { flushPromises, fnRecorder, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ChoyFieldBase from './ChoyFieldBase.vue';
import ChoyManyToOneIdField from './ChoyManyToOneIdField.vue';
import RelationCombobox from '@/web/web/components/internal/RelationCombobox.vue';
import ChoyManyToOneNestedForm from './ChoyManyToOneNestedForm.vue';

function makeBinding(opts?: {
  value?: any;
  prop?: string;
  relationStore?: any;
  meta?: Record<string, unknown>;
  env?: Record<string, unknown>;
}): { binding: UseField; value: any } {
  const value = ref(opts?.value ?? null);
  const record = ref({ Id: '1' });
  const binding = {
    env: {
      isForm: true,
      isEditMode: false,
      viewMode: 'display',
      fieldPrefix: null,
      ...(opts?.env ?? {}),
    },
    prop: opts?.prop || 'CurrencyId',
    meta: (opts?.meta ?? { type: 'ManyToOneId', relationModel: 'base.Currency' }) as any,
    fieldRef: () => value as any,
    fieldRefOf: () => value as any,
    recordRef: () => computed(() => record.value) as any,
    registerFields: () => {},
    relationStore: opts?.relationStore,
    store: undefined,
    asView: () => ({ fieldValue: () => value }) as any,
  } as any;
  return { binding, value };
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
      labelForControl: { type: Boolean, default: true },
    },
    setup(p: any, { slots }: any) {
      const fieldValue = () => (p.binding as UseField).fieldRef();
      const rootRef = (p.binding as UseField).recordRef() as any;
      const record = rootRef && typeof rootRef === 'object' && 'value' in rootRef ? rootRef.value : rootRef;
      return () =>
        h('div', { class: 'ob', 'data-label-for-control': p.labelForControl === false ? '0' : '1' }, [
          slots.edit?.({
            fieldValue,
            record,
            inputId: 'f1',
            labelId: 'fld-PartnerId-label',
            describedBy: '',
            invalid: false,
          }),
          slots.display?.({ fieldValue, record }),
        ]);
    },
  });
  stubSfc(RelationCombobox as any, {
    name: 'RelationComboboxStub',
    inheritAttrs: false,
    props: {
      modelValue: { type: [String, null] as any, default: null },
      selectedOption: { type: Object, default: null },
      search: { type: Function, default: undefined },
      searchKey: { type: String, default: '' },
      clearable: { type: Boolean, default: true },
      placeholder: { type: String, default: '' },
      pageSize: { type: Number, default: 20 },
      searchMore: { type: Boolean, default: false },
    },
    setup(props: any, { slots }: any) {
      return () =>
        h('div', {
          class: 'select-stub',
          'data-selected-label': String(props.selectedOption?.label ?? ''),
        }, [
          slots.footer?.(),
        ]);
    },
  });
}

function mountRef(binding: UseField) {
  return mountApp(ChoyManyToOneIdField as any, {
    props: { binding, renderMode: 'form' },
  });
}

describe('ChoyManyToOneIdField display hydrate', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useAuthStore().identity = { metadata: { activeCompanyId: 'c1' } } as any;
    installStubs();
  });
  afterEach(() => {
    restoreSfc(ChoyFieldBase as any);
    restoreSfc(RelationCombobox as any);
  });

  test('bare currency id stays blank until Browse fills DisplayName', async () => {
    let resolveBrowse: ((row: { Id: string; DisplayName: string }) => void) | undefined;
    const Browse = fnRecorder(
      (id: string) =>
        new Promise<{ Id: string; DisplayName: string }>((resolve) => {
          resolveBrowse = resolve;
        }),
    );
    const { binding } = makeBinding({
      value: 'cur-cny-1',
      relationStore: { Browse, fullModelName: 'base.Currency', storeId: 'base.Currency:1' },
    });

    const m = mountRef(binding);
    await nextTick();
    expect(Browse.calls.length).toBe(1);
    expect(m.text()).not.toContain('cur-cny-1');

    resolveBrowse?.({ Id: 'cur-cny-1', DisplayName: '人民币' });
    await flushPromises();
    await nextTick();
    expect(m.text()).toContain('人民币');
    m.unmount();
  });

  test('bare currency id Browses relation store and shows DisplayName', async () => {
    const Browse = fnRecorder(async (id: string) => ({ Id: id, DisplayName: '人民币', Code: 'CNY' }));
    const { binding } = makeBinding({
      value: 'cur-cny-1',
      relationStore: { Browse, fullModelName: 'base.Currency', storeId: 'base.Currency:1' },
    });

    const m = mountRef(binding);
    await flushPromises();
    await nextTick();

    expect(Browse.calls.length).toBe(1);
    expect(Browse.calls[0]?.[0]).toBe('cur-cny-1');
    expect(Browse.calls[0]?.[1]).toEqual(['Id', 'DisplayName']);
    expect(m.text()).toContain('人民币');
    m.unmount();
  });

  test('Browse retries when the relation store appears after mount', async () => {
    const Browse = fnRecorder(async (id: string) => ({ Id: id, DisplayName: '人民币', Code: 'CNY' }));
    const storeRef = ref<any>(undefined);
    const { binding } = makeBinding({
      value: 'cur-cny-1',
      meta: { type: 'ManyToOneId' },
    });
    Object.defineProperty(binding, 'relationStore', {
      configurable: true,
      enumerable: true,
      get: () => storeRef.value,
    });

    const m = mountRef(binding);
    await flushPromises();
    expect(Browse.calls.length).toBe(0);

    storeRef.value = { Browse, fullModelName: 'base.Currency', storeId: 'base.Currency:1' };
    await flushPromises();
    await nextTick();

    expect(Browse.calls.length).toBe(1);
    expect(Browse.calls[0]?.[0]).toBe('cur-cny-1');
    expect(m.text()).toContain('人民币');
    m.unmount();
  });

  test('id object without DisplayName Browses and fills label via local options', async () => {
    const Browse = fnRecorder(async (id: string) => ({ Id: id, DisplayName: 'US Dollar' }));
    const { binding } = makeBinding({
      value: { Id: 'cur-usd-1' },
      relationStore: { Browse, fullModelName: 'base.Currency', storeId: 'base.Currency:1' },
    });

    const m = mountRef(binding);
    await flushPromises();
    await nextTick();

    expect(Browse.calls.length).toBe(1);
    expect(Browse.calls[0]?.[0]).toBe('cur-usd-1');
    expect(m.text()).toContain('US Dollar');
    m.unmount();
  });

  test('id-less currency shell does not Browse (no FK to resolve)', async () => {
    const Browse = fnRecorder(async () => ({ Id: 'x', DisplayName: 'X' }));
    const { binding } = makeBinding({
      // Failure mode before field-selection fix: nested companions left only DecimalDigits.
      value: { DecimalDigits: 2 },
      relationStore: { Browse, fullModelName: 'base.Currency', storeId: 'base.Currency:1' },
    });

    const m = mountRef(binding);
    await flushPromises();
    await nextTick();

    expect(Browse.calls.length).toBe(0);
    expect(m.text()).not.toContain('X');
    m.unmount();
  });

  test('NameCreate entry renders inside Combobox footer when allowCreate and keyword', async () => {
    const auth = useAuthStore();
    auth.identity = {
      metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] },
    } as any;
    auth.permissionState = {
      permStateVersion: 1,
      byCompany: {
        '*': { ui: { routes: [], menus: [], actions: ['base.action.currency_create'] } },
      },
    } as any;

    const NameSearch = fnRecorder(async () => []);
    const { binding } = makeBinding({
      value: null,
      meta: { type: 'ManyToOneId', relationModel: 'base.Currency' },
      relationStore: {
        NameSearch,
        NameCreate: async () => ({ Id: 'n1', DisplayName: 'New' }),
        fullModelName: 'base.Currency',
        storeId: 'base.Currency:1',
      },
    });

    const m = mountApp(ChoyManyToOneIdField as any, {
      props: {
        binding,
        renderMode: 'form',
        allowCreate: true,
        createActionId: 'base.action.currency_create',
      },
    });
    await nextTick();

    // Drive keyword via NameSearch so showNameCreateEntry becomes true.
    const state = m.setupState() as { searchQuery?: string } | undefined;
    state!.searchQuery = 'yen';
    await nextTick();

    const create = m.q('[data-testid="choy-m2o-name-create"]') as HTMLElement | null;
    expect(create).toBeTruthy();
    expect(create!.closest('.select-stub')).toBeTruthy();
    expect((create!.textContent || '').includes('yen')).toBe(true);
    m.unmount();
  });

  test('display openRelated without value-click listener uses model route index', async () => {
    const VueRouter = await import('vue-router');
    const routes = [
      {
        path: '/base/currencies/:id',
        name: 'CurrencyDetail',
        meta: { model: 'base.Currency', pageKind: 'record' },
        children: [],
        components: {},
        instances: {},
      },
    ];
    const { router } = (VueRouter as any).createFeStubRouter({
      route: { path: '/form', fullPath: '/form' },
      router: { getRoutes: () => routes },
    });
    const pushes: unknown[] = [];
    const orig = router.push.bind(router);
    router.push = (to: unknown) => {
      pushes.push(to);
      return orig(to);
    };
    const { rebuildModelRouteIndex, clearModelRouteIndex } = await import(
      '@/web/web/navigation/modelRouteIndex'
    );
    rebuildModelRouteIndex(routes as any);
    const { binding } = makeBinding({
      value: { Id: 'cur-1', DisplayName: 'CNY' },
      relationStore: {
        NameSearch: fnRecorder(async () => []),
        fullModelName: 'base.Currency',
        storeId: 'base.Currency:1',
      },
    });
    const m = mountApp(ChoyManyToOneIdField as any, {
      props: { binding, renderMode: 'form', valueClickable: 'auto' },
      plugins: [createPinia(), router as any],
    });
    await nextTick();
    const display = m.q('.choy-field-display-text') as HTMLElement;
    expect(display.getAttribute('role')).toBe('button');
    display.click();
    await flushPromises();
    expect(pushes.some((p) => String(p).includes('cur-1') || JSON.stringify(p).includes('cur-1'))).toBe(
      true,
    );
    const ss = m.setupState() as {
      onDisplayValueKeydown: (val: unknown, evt: { key: string; preventDefault: () => void }) => void;
      onDisplayValueClick: (val: unknown, evt: unknown) => void;
    };
    ss.onDisplayValueKeydown(
      { Id: 'cur-1', DisplayName: 'CNY' },
      { key: 'Enter', preventDefault: () => {} },
    );
    await flushPromises();
    // String id resolves via options / resolveDisplayItem.
    ss.onDisplayValueClick('cur-1', { type: 'click' });
    await flushPromises();
    m.unmount();
    clearModelRouteIndex();
  });

  test('Browse rejection is swallowed; resolveDisplayItem / openable residuals', async () => {
    const Browse = fnRecorder(async () => {
      throw new Error('browse-fail');
    });
    const { binding, value } = makeBinding({
      value: 'cur-missing',
      relationStore: { Browse, fullModelName: 'base.Currency', storeId: 'base.Currency:1' },
    });
    const m = mountRef(binding);
    await flushPromises();
    await nextTick();
    expect(Browse.calls.length).toBe(1);
    // Rejection is swallowed by .catch(() => {}); display stays on the bare id fallback.
    expect(m.text()).toContain('cur-missing');

    const ss = m.setupState() as any;
    expect(ss.resolveDisplayItem(null)).toBeNull();
    expect(ss.resolveDisplayItem(42)).toBeNull();
    expect(ss.resolveDisplayItem({ Id: 'x', DisplayName: 'X' })).toEqual({ Id: 'x', DisplayName: 'X' });
    expect(ss.isDisplayOpenable(null)).toBe(false);
    expect(ss.isDisplayOpenable({ Id: '' })).toBe(false);

    ss.onDisplayValueClick(null, { type: 'click' });
    ss.onDisplayValueKeydown({ Id: 'cur-1' }, { key: 'Tab', preventDefault: () => {} });
    value.value = null;
    await nextTick();
    m.unmount();
  });

  test('table cell hydrates DisplayName from fieldRefOf when form fieldRef is empty', async () => {
    const Browse = fnRecorder(async (id: string) => ({ Id: id, DisplayName: 'Role' }));
    const formValue = ref<any>(null);
    const rowValue = ref<any>('model-role');
    const { binding } = makeBinding({
      value: null,
      prop: 'RecordRules.MetaModelId',
      relationStore: { Browse, fullModelName: 'meta.MetaModel', storeId: 'meta.MetaModel:1' },
    });
    binding.fieldRef = () => formValue as any;
    binding.fieldRefOf = () => rowValue as any;
    binding.env = { ...binding.env, isForm: false, fieldPresentation: 'cell' };

    restoreSfc(ChoyFieldBase as any);
    stubSfc(ChoyFieldBase as any, {
      name: 'ChoyFieldBase',
      inheritAttrs: false,
      props: { binding: { type: Object, required: true } },
      setup(p: any, { slots }: any) {
        const fieldValue = () => (p.binding as UseField).fieldRefOf({ Id: 'row' } as any);
        return () =>
          h('div', { class: 'ob' }, [
            slots.display?.({ fieldValue, record: { Id: 'row' } }),
          ]);
      },
    });

    const m = mountApp(ChoyManyToOneIdField as any, {
      props: { binding, renderMode: 'table' },
    });
    await flushPromises();
    await nextTick();
    expect(Browse.calls.length).toBe(1);
    expect(Browse.calls[0]?.[0]).toBe('model-role');
    expect(m.text()).toContain('Role');
    m.unmount();
  });

  test('emptyDisplay shows when the relation id is unset', async () => {
    const Browse = fnRecorder(async () => ({ Id: 'x', DisplayName: 'X' }));
    const { binding } = makeBinding({
      value: null,
      relationStore: { Browse, fullModelName: 'base.Currency', storeId: 'base.Currency:1' },
    });
    const m = mountApp(ChoyManyToOneIdField as any, {
      props: { binding, renderMode: 'form', emptyDisplay: 'System' },
    });
    await flushPromises();
    await nextTick();
    expect(Browse.calls.length).toBe(0);
    expect(m.text()).toContain('System');
    const display = m.q('.choy-field-display-text') as HTMLElement;
    expect(display.className).toContain('text-muted-foreground');
    expect(display.getAttribute('role')).toBeNull();
    const ss = m.setupState() as any;
    expect(typeof ss.unresolvedIdLabel).toBe('function');
    expect(ss.unresolvedIdLabel('cur-pending')).toBe('');
    m.unmount();
  });

  test('nested parent-value writes back onto the id field', async () => {
    const DummyForm = defineComponent({
      name: 'DummyForm',
      setup: () => () => h('div'),
    });
    stubSfc(ChoyManyToOneNestedForm as any, {
      name: 'ChoyManyToOneNestedForm',
      emits: ['update:parentValue'],
      setup(_: unknown, { emit }: any) {
        return () =>
          h('button', {
            type: 'button',
            'data-test': 'nested-write',
            onClick: () => emit('update:parentValue', null),
          });
      },
    });
    try {
      const { binding, value } = makeBinding({
        value: 'addr-1',
        relationStore: { Browse: fnRecorder(async () => null), fullModelName: 'base.Address' },
        env: { isEditMode: true, viewMode: 'edit' },
      });
      const m = mountApp(ChoyManyToOneIdField as any, {
        props: { binding, renderMode: 'form', formView: DummyForm, formPresentation: 'inline' },
        plugins: [createPinia()],
      });
      await flushPromises();
      await nextTick();
      m.click('[data-test="nested-write"]');
      await flushPromises();
      expect(value.value).toBeNull();
      m.unmount();
    } finally {
      restoreSfc(ChoyManyToOneNestedForm as any);
    }
  });

  test('inline formView hides the relation picker', async () => {
    const DummyForm = defineComponent({
      name: 'DummyForm',
      setup: () => () => h('div'),
    });
    stubSfc(ChoyManyToOneNestedForm as any, {
      name: 'ChoyManyToOneNestedForm',
      setup: () => () => h('div', { 'data-testid': 'choy-m2o-nested-form' }),
    });
    try {
      const { binding } = makeBinding({
        value: 'addr-1',
        relationStore: { Browse: fnRecorder(async () => null), fullModelName: 'base.Address' },
      });
      const m = mountApp(ChoyManyToOneIdField as any, {
        props: { binding, renderMode: 'form', formView: DummyForm, formPresentation: 'inline' },
      });
      await flushPromises();
      await nextTick();
      expect(m.q('.select-stub')).toBeNull();
      expect(m.q('.choy-field-display-text')).toBeNull();
      expect(m.q('[data-testid="choy-m2o-nested-form"]')).not.toBeNull();
      expect(m.q('.ob')?.getAttribute('data-label-for-control')).toBe('0');
      expect(m.q('[aria-labelledby="fld-PartnerId-label"]')).not.toBeNull();
      m.unmount();
    } finally {
      restoreSfc(ChoyManyToOneNestedForm as any);
    }
  });
});
