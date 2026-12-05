// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, h, nextTick, ref } from 'vue';

import type { UseField } from '@/web/web/composables/useField';
import { createFieldsGetHelpers } from '@/web/web/stores/fieldsGet';
import type { WebFieldMetadata } from '@/web/web/stores/modelStore';
import { flushPromises, fnRecorder, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ChoyFieldBase from './ChoyFieldBase.vue';
import SelectionField from './ChoySelectionField.vue';

function makeBinding(opts: {
  prop?: string;
  isEditMode?: boolean;
  meta?: WebFieldMetadata;
  store?: any;
}): UseField {
  const value = ref<string | null>('active');
  const record = ref({ Id: '1', Status: 'active' });
  return {
    env: {
      isForm: true,
      isEditMode: opts.isEditMode !== false,
      viewMode: opts.isEditMode === false ? 'display' : 'edit',
      fieldPrefix: null,
    },
    prop: opts.prop || 'Status',
    meta: opts.meta as any,
    fieldRef: () => value as any,
    fieldRefOf: () => value as any,
    recordRef: () => computed(() => record.value) as any,
    registerFields: () => {},
    store: opts.store,
    asView: () => ({ fieldValue: () => value }) as any,
  } as any;
}

function installFieldBaseStub(slot: 'edit' | 'both' = 'edit') {
  stubSfc(ChoyFieldBase as any, {
    name: 'ChoyFieldBase',
    props: ['binding'],
    setup(_: any, { slots }: any) {
      const editSlot = () =>
        slots.edit?.({ fieldValue: () => ({ value: 'active' }), record: { Id: '1' } });
      const displaySlot = () =>
        slots.display?.({ fieldValue: () => ({ value: 'active' }), record: {} });
      return () =>
        h('div', { class: 'ob' }, slot === 'both' ? [editSlot(), displaySlot()] : [editSlot()]);
    },
  });
}

function valuedOptions(setupState: () => any, record?: unknown): Array<{ value: string; label: string; disabled: boolean }> {
  const fn = setupState()?.optionsFor as ((row?: unknown) => Array<{ value: string; label: string; disabled: boolean }>) | undefined;
  if (typeof fn !== 'function') return [];
  return fn(record).filter(o => o.value !== '');
}

function isDisabled(opt: { disabled?: boolean } | null | undefined): boolean {
  return !!opt?.disabled;
}

describe('SelectionField FieldsGet wiring', () => {
  const staticMeta: WebFieldMetadata = {
    id: '1',
    type: 'selection',
    typeAnnotation: 'string',
    string: 'Status',
    selection: [
      { value: 'active', label: 'Active' },
      { value: 'archived', label: 'Archived' },
    ],
  };

  afterEach(() => {
    restoreSfc(ChoyFieldBase as any);
  });

  test('edit onMounted calls ensureFieldsGet and shows loading', async () => {
    installFieldBaseStub('edit');

    const FieldsGet = fnRecorder(
      async () =>
        ({
          Status: {
            ...staticMeta,
            string: '状态',
            selection: [
              { value: 'active', label: '启用' },
              { value: 'archived', label: '归档' },
            ],
          },
        }) as any
    );
    let resolveEnsure!: () => void;
    const gate = new Promise<void>(r => {
      resolveEnsure = r;
    });
    const helpers = createFieldsGetHelpers(
      {
        metadata: { fields: { Status: staticMeta } },
        FieldsGet: async (...args: any[]) => {
          await gate;
          return FieldsGet(...(args as []));
        },
      },
      { getLang: () => 'zh_CN' }
    );
    const ensureCalls: unknown[][] = [];
    const ensureFieldsGet = async (...args: any[]) => {
      ensureCalls.push(args);
      return helpers.ensureFieldsGet(...(args as [string[], string[]?]));
    };
    const store = {
      metadata: { fields: { Status: staticMeta } },
      FieldsGet,
      ensureFieldsGet,
      getFieldMeta: helpers.getFieldMeta,
      getFieldsGetTranslatedString: helpers.getFieldsGetTranslatedString,
      clearFieldsGetCache: helpers.clearFieldsGetCache,
    };

    const m = mountApp(SelectionField as any, {
      props: {
        binding: makeBinding({ meta: staticMeta, store, isEditMode: true }),
        renderMode: 'form',
      },
    });

    await nextTick();
    expect(ensureCalls.length).toBe(1);
    expect(ensureCalls[0]![0]).toEqual(['Status']);
    expect(m.q('.choy-selection-field')?.getAttribute('data-loading')).toBe('true');

    resolveEnsure();
    await flushPromises();
    await nextTick();
    expect(m.q('.choy-selection-field')?.getAttribute('data-loading')).toBe('false');
    expect(FieldsGet.calls.length).toBe(1);
    expect(helpers.getFieldMeta('Status')?.selection?.[0]?.label).toBe('启用');
    m.unmount();
  });

  test('two instances share one RPC via ensureFieldsGet cache', async () => {
    installFieldBaseStub('both');

    const FieldsGet = fnRecorder(async () => ({
      Status: {
        ...staticMeta,
        selection: [{ value: 'active', label: '启用' }],
      },
    }));
    const helpers = createFieldsGetHelpers(
      { metadata: { fields: { Status: staticMeta } }, FieldsGet },
      { getLang: () => 'zh_CN' }
    );
    const store = { metadata: { fields: { Status: staticMeta } }, FieldsGet, ...helpers };

    const mountOne = (isEditMode: boolean) =>
      mountApp(SelectionField as any, {
        props: {
          binding: makeBinding({ meta: staticMeta, store, isEditMode }),
          renderMode: isEditMode ? 'form' : 'table',
        },
      });

    const a = mountOne(true);
    const b = mountOne(false);
    const c = mountOne(false);
    await flushPromises();
    expect(FieldsGet.calls.length).toBe(1);
    a.unmount();
    b.unmount();
    c.unmount();
  });

  test('merges FieldsGet options with props.selection filter', async () => {
    installFieldBaseStub('edit');

    const FieldsGet = fnRecorder(async () => ({
      Status: {
        ...staticMeta,
        selection: [
          { value: 'active', label: '启用' },
          { value: 'archived', label: '归档' },
        ],
      },
    }));
    const helpers = createFieldsGetHelpers(
      { metadata: { fields: { Status: staticMeta } }, FieldsGet },
      { getLang: () => 'zh_CN' }
    );
    const store = { metadata: { fields: { Status: staticMeta } }, FieldsGet, ...helpers };

    const m = mountApp(SelectionField as any, {
      props: {
        binding: makeBinding({ meta: staticMeta, store, isEditMode: true }),
        selection: ['archived'],
        renderMode: 'form',
      },
    });

    await flushPromises();
    await nextTick();
    const opts = valuedOptions(() => m.setupState());
    expect(opts).toHaveLength(1);
    expect(opts[0]!.value).toBe('archived');
    expect(opts[0]!.label).toBe('归档');
    m.unmount();
  });

  test('dynamic selectionKind loads options via ensureFieldsGet on mount', async () => {
    installFieldBaseStub('edit');

    const dynamicMeta: WebFieldMetadata = {
      id: '2',
      type: 'selection',
      typeAnnotation: 'string',
      selectionKind: 'dynamic',
    };
    const FieldsGet = fnRecorder(async () => ({
      Status: {
        ...dynamicMeta,
        selectionKind: 'dynamic' as const,
        selection: [
          { value: 'active', label: '启用' },
          { value: 'archived', label: '归档' },
        ],
      },
    }));
    const helpers = createFieldsGetHelpers(
      { metadata: { fields: { Status: dynamicMeta } }, FieldsGet },
      { getLang: () => 'zh_CN' }
    );
    const store = { metadata: { fields: { Status: dynamicMeta } }, FieldsGet, ...helpers };

    const m = mountApp(SelectionField as any, {
      props: {
        binding: makeBinding({ meta: dynamicMeta, store, isEditMode: true }),
        renderMode: 'form',
      },
    });

    await flushPromises();
    await nextTick();
    expect(FieldsGet.calls.length).toBeGreaterThan(0);
    const opts = valuedOptions(() => m.setupState());
    expect(opts.length).toBe(2);
    expect(opts[0]!.label).toBe('启用');
    m.unmount();
  });

  test('dotted O2M path uses leafStore selection, not parent-store leaf', async () => {
    installFieldBaseStub('edit');

    const lineStateMeta: WebFieldMetadata = {
      id: 'line-state',
      type: 'selection',
      typeAnnotation: 'string',
      string: 'Line state',
      selectionKind: 'dynamic',
    };
    const lineStateFieldsGet: WebFieldMetadata = {
      ...lineStateMeta,
      selection: [
        { value: 'todo', label: 'Todo' },
        { value: 'doing', label: 'Doing' },
        { value: 'done', label: 'Done' },
      ],
    };
    const parentStateMeta: WebFieldMetadata = {
      id: 'parent-state',
      type: 'selection',
      typeAnnotation: 'string',
      string: 'State',
      selection: [
        { value: 'draft', label: 'Draft' },
        { value: 'open', label: 'Open' },
        { value: 'done', label: 'Done' },
      ],
    };
    const parentEnsureCalls: unknown[][] = [];
    const leafEnsureCalls: unknown[][] = [];
    const store = {
      metadata: { fields: { State: parentStateMeta } },
      getFieldMeta: (name: string) => (name === 'State' ? parentStateMeta : undefined),
      ensureFieldsGet: async (...args: any[]) => {
        parentEnsureCalls.push(args);
        return {};
      },
    };
    const leafHelpers = createFieldsGetHelpers(
      {
        metadata: { fields: { State: lineStateMeta } },
        FieldsGet: async () => ({ State: lineStateFieldsGet }) as any,
      },
      { getLang: () => 'en_US' }
    );
    const leafStore = {
      metadata: { fields: { State: lineStateMeta } },
      FieldsGet: async () => ({ State: lineStateFieldsGet }) as any,
      ensureFieldsGet: async (...args: any[]) => {
        leafEnsureCalls.push(args);
        return leafHelpers.ensureFieldsGet(...(args as [string[], string[]?]));
      },
      getFieldMeta: leafHelpers.getFieldMeta,
    };
    const value = ref<string | null>('doing');
    const binding = {
      ...makeBinding({
        prop: 'Lines.State',
        meta: lineStateMeta,
        store,
        isEditMode: true,
      }),
      leafStore,
      fieldRef: () => value as any,
      fieldRefOf: () => value as any,
    };

    const m = mountApp(SelectionField as any, {
      props: { binding, renderMode: 'form' },
    });
    await flushPromises();
    await nextTick();

    expect(parentEnsureCalls).toEqual([]);
    expect(leafEnsureCalls.length).toBe(1);
    expect(leafEnsureCalls[0]![0]).toEqual(['State']);
    const opts = valuedOptions(() => m.setupState());
    expect(opts.map(o => o.value)).toEqual(['todo', 'doing', 'done']);

    let validatorError: Error | undefined;
    await new Promise<void>(resolve => {
      const rule = (m.setupState().mergedRules as Array<{ validator?: Function }>)?.find(r => typeof r.validator === 'function');
      rule!.validator!({}, 'doing', (err?: Error) => {
        validatorError = err;
        resolve();
      });
    });
    expect(validatorError).toBeUndefined();
    m.unmount();
  });

  test('dotted O2M path retries ensure when leafStore appears after mount', async () => {
    installFieldBaseStub('edit');

    const lineStateMeta: WebFieldMetadata = {
      id: 'line-state',
      type: 'selection',
      typeAnnotation: 'string',
      string: 'Line state',
      selectionKind: 'dynamic',
    };
    const lineStateFieldsGet: WebFieldMetadata = {
      ...lineStateMeta,
      selection: [
        { value: 'todo', label: 'Todo' },
        { value: 'done', label: 'Done' },
      ],
    };
    const leafEnsureCalls: unknown[][] = [];
    const store = {
      metadata: { fields: {} },
      getFieldMeta: () => undefined,
      ensureFieldsGet: async () => ({}),
    };
    const leafHelpers = createFieldsGetHelpers(
      {
        metadata: { fields: { State: lineStateMeta } },
        FieldsGet: async () => ({ State: lineStateFieldsGet }) as any,
      },
      { getLang: () => 'en_US' }
    );
    const leafStore = {
      metadata: { fields: { State: lineStateMeta } },
      FieldsGet: async () => ({ State: lineStateFieldsGet }) as any,
      ensureFieldsGet: async (...args: any[]) => {
        leafEnsureCalls.push(args);
        return leafHelpers.ensureFieldsGet(...(args as [string[], string[]?]));
      },
      getFieldMeta: leafHelpers.getFieldMeta,
    };
    const value = ref<string | null>('todo');
    const { reactive } = await import('vue');
    const binding = reactive({
      ...makeBinding({
        prop: 'Lines.State',
        meta: lineStateMeta,
        store,
        isEditMode: true,
      }),
      leafStore: undefined as any,
      fieldRef: () => value as any,
      fieldRefOf: () => value as any,
    });

    const m = mountApp(SelectionField as any, {
      props: { binding, renderMode: 'form' },
    });
    await flushPromises();
    await nextTick();
    expect(leafEnsureCalls.length).toBe(0);

    binding.leafStore = leafStore;
    await flushPromises();
    await nextTick();
    expect(leafEnsureCalls.length).toBe(1);
    expect(leafEnsureCalls[0]![0]).toEqual(['State']);
    m.unmount();
  });

  test('onchange selection narrows FieldsGet baseline options', async () => {
    installFieldBaseStub('edit');

    const FieldsGet = fnRecorder(async () => ({
      Status: {
        ...staticMeta,
        selection: [
          { value: 'active', label: '启用' },
          { value: 'archived', label: '归档' },
          { value: 'draft', label: '草稿' },
        ],
      },
    }));
    const helpers = createFieldsGetHelpers(
      { metadata: { fields: { Status: staticMeta } }, FieldsGet },
      { getLang: () => 'zh_CN' }
    );
    const store = { metadata: { fields: { Status: staticMeta } }, FieldsGet, ...helpers };
    const lastOnchangeResult = ref({
      selection: [{ field: 'Status', selection: ['archived', 'draft'], disabled: ['draft'] }],
    });

    const m = mountApp(SelectionField as any, {
      props: {
        binding: makeBinding({ meta: staticMeta, store, isEditMode: true }),
        renderMode: 'form',
      },
      provide: { lastOnchangeResult },
    });

    await flushPromises();
    await nextTick();
    const opts = valuedOptions(() => m.setupState());
    expect(opts.map(o => o.value)).toEqual(['archived', 'draft']);
    expect(opts[0]!.label).toBe('归档');
    expect(isDisabled(opts[1]!)).toBe(true);
    m.unmount();
  });

  // FW12: sample real ChoyFieldBase chrome (no Base stub) + Combobox.
  test('SelectionField real-chrome mounts FieldBase and combobox trigger', async () => {
    const value = ref<string | null>('active');
    const binding = {
      env: {
        isForm: true,
        fieldPresentation: 'form',
        isEditMode: true,
        viewMode: 'edit',
        fieldPrefix: null,
      },
      prop: 'Status',
      meta: staticMeta,
      fieldRef: () => value as any,
      fieldRefOf: () => value as any,
      recordRef: () => computed(() => ({ Id: '1', Status: 'active' })) as any,
      registerFields: () => {},
      store: { metadata: { fields: { Status: staticMeta } } },
      asView: () => ({ fieldValue: () => value }) as any,
    };
    const m = mountApp(SelectionField as any, {
      props: { binding, label: 'Status', renderMode: 'form' },
    });
    await flushPromises();
    await nextTick();
    expect(m.q('[data-anchor="choy.field-base"]')).toBeTruthy();
    expect(m.q('[data-slot="combobox-trigger"]') || m.q('button')).toBeTruthy();
    m.unmount();
  });

  test('SelectionField trigger is named by its field label, not the combobox default', async () => {
    const value = ref<string | null>('active');
    const binding = {
      env: { isForm: true, fieldPresentation: 'form', isEditMode: true, viewMode: 'edit', fieldPrefix: null },
      prop: 'Status',
      meta: staticMeta,
      fieldRef: () => value as any,
      fieldRefOf: () => value as any,
      recordRef: () => computed(() => ({ Id: '1', Status: 'active' })) as any,
      registerFields: () => {},
      store: { metadata: { fields: { Status: staticMeta } } },
      asView: () => ({ fieldValue: () => value }) as any,
    };
    const m = mountApp(SelectionField as any, {
      props: { binding, label: 'Status', renderMode: 'form' },
    });
    await flushPromises();
    await nextTick();
    const trigger = m.q('[data-slot="combobox-trigger"]');
    expect(trigger).toBeTruthy();
    expect(trigger!.getAttribute('aria-label')).toBe('Status');
    expect(trigger!.getAttribute('tabindex')).toBe('0');
    const labelledBy = String(trigger!.getAttribute('aria-labelledby') || '');
    expect(labelledBy.length > 0).toBe(true);
    const label = m.q(`[id="${labelledBy}"]`);
    expect(String(label?.textContent || '').includes('Status')).toBe(true);
    m.unmount();
  });

  function statusBinding() {
    const value = ref<string | null>('active');
    return {
      env: { isForm: true, fieldPresentation: 'form', isEditMode: true, viewMode: 'edit', fieldPrefix: null },
      prop: 'Status',
      meta: staticMeta,
      fieldRef: () => value as any,
      fieldRefOf: () => value as any,
      recordRef: () => computed(() => ({ Id: '1', Status: 'active' })) as any,
      registerFields: () => {},
      store: { metadata: { fields: { Status: staticMeta } } },
      asView: () => ({ fieldValue: () => value }) as any,
    };
  }

  test('SelectionField trigger falls back to a generic name without a label', async () => {
    const m = mountApp(SelectionField as any, { props: { binding: statusBinding(), renderMode: 'form' } });
    await flushPromises();
    await nextTick();
    const trigger = m.q('[data-slot="combobox-trigger"]');
    expect(trigger!.getAttribute('aria-label')).toBe('Show options');
    m.unmount();
  });

  test('SelectionField keeps a caller-provided accessible name from selectProps', async () => {
    const m = mountApp(SelectionField as any, {
      props: { binding: statusBinding(), label: 'Status', renderMode: 'form', selectProps: { 'aria-label': 'Billing status' } },
    });
    await flushPromises();
    await nextTick();
    const trigger = m.q('[data-slot="combobox-trigger"]');
    expect(trigger!.getAttribute('aria-label')).toBe('Billing status');
    expect(trigger!.getAttribute('aria-labelledby')).toBe(null);
    m.unmount();
  });

  test('SelectionField returns focus to the trigger when the popup closes', async () => {
    const m = mountApp(SelectionField as any, { props: { binding: statusBinding(), label: 'Status', renderMode: 'form' } });
    await flushPromises();
    await nextTick();
    const onOpenChange = m.setupState().onOpenChange as (open: boolean) => void;
    const trigger = m.q('[data-slot="combobox-trigger"]') as HTMLElement;
    const focused: string[] = [];
    trigger.focus = () => {
      focused.push('trigger');
    };
    onOpenChange(true);
    expect(focused).toEqual([]);
    onOpenChange(false);
    expect(focused).toEqual(['trigger']);
    m.unmount();
  });

  test('SelectionField leaves focus alone when it moved to another control', async () => {
    const m = mountApp(SelectionField as any, { props: { binding: statusBinding(), label: 'Status', renderMode: 'form' } });
    await flushPromises();
    await nextTick();
    const other = document.createElement('input');
    document.body.appendChild(other);
    other.focus();
    const trigger = m.q('[data-slot="combobox-trigger"]') as HTMLElement;
    const focused: string[] = [];
    trigger.focus = () => {
      focused.push('trigger');
    };
    (m.setupState().onOpenChange as (open: boolean) => void)(false);
    expect(focused).toEqual([]);
    other.remove();
    m.unmount();
  });

  test('selection whitelist drops empty/null values and unknown meta keys', async () => {
    installFieldBaseStub('edit');
    const FieldsGet = fnRecorder(async () => ({
      Status: {
        ...staticMeta,
        selection: [
          { value: 'active', label: '启用' },
          { value: 'archived', label: '归档' },
        ],
      },
    }));
    const helpers = createFieldsGetHelpers(
      { metadata: { fields: { Status: staticMeta } }, FieldsGet },
      { getLang: () => 'zh_CN' }
    );
    const store = { metadata: { fields: { Status: staticMeta } }, FieldsGet, ...helpers };

    const m = mountApp(SelectionField as any, {
      props: {
        binding: makeBinding({ meta: staticMeta, store, isEditMode: true }),
        selection: ['', null, 'archived', 'missing', ''],
        renderMode: 'form',
      },
    });
    await flushPromises();
    await nextTick();
    const raw = (m.setupState()?.optionsFor as (row?: unknown) => Array<{ value: string }>)?.() || [];
    expect(raw.every(o => o.value !== '')).toBe(true);
    expect(valuedOptions(() => m.setupState()).map(o => o.value)).toEqual(['archived']);
    m.unmount();
  });

  test('validator rejects non-string and unknown option values', async () => {
    installFieldBaseStub('edit');
    const m = mountApp(SelectionField as any, {
      props: {
        binding: makeBinding({ meta: staticMeta, store: { metadata: { fields: { Status: staticMeta } } } }),
        renderMode: 'form',
      },
    });
    await flushPromises();
    await nextTick();
    const rule = (m.setupState().mergedRules as Array<{ validator?: Function }>).find(
      r => typeof r.validator === 'function'
    )!;

    async function validate(value: unknown): Promise<Error | undefined> {
      return await new Promise(resolve => {
        rule.validator!({}, value, (err?: Error) => resolve(err));
      });
    }

    expect(await validate(null)).toBeUndefined();
    expect(await validate('')).toBeUndefined();
    expect(await validate('   ')).toBeUndefined();
    expect((await validate(12))?.message).toMatch(/string/i);
    expect((await validate('missing'))?.message).toMatch(/Invalid option/i);
    expect(await validate('active')).toBeUndefined();
    m.unmount();
  });

  test('validator skips invalid-option checks while selection options are empty', async () => {
    installFieldBaseStub('edit');
    const m = mountApp(SelectionField as any, {
      props: {
        binding: makeBinding({
          meta: { ...staticMeta, selection: [] },
          store: { metadata: { fields: { Status: { ...staticMeta, selection: [] } } } },
        }),
        renderMode: 'form',
      },
    });
    await flushPromises();
    await nextTick();
    const rule = (m.setupState().mergedRules as Array<{ validator?: Function }>).find(
      r => typeof r.validator === 'function'
    )!;
    const err = await new Promise<Error | undefined>(resolve => {
      rule.validator!({}, 'pending-id', (e?: Error) => resolve(e));
    });
    expect(err).toBeUndefined();
    m.unmount();
  });

  test('displayLabelFor prefers meta labels and falls back to the raw value', async () => {
    installFieldBaseStub('both');
    const m = mountApp(SelectionField as any, {
      props: {
        binding: makeBinding({
          meta: staticMeta,
          store: { metadata: { fields: { Status: staticMeta } } },
          isEditMode: false,
        }),
        renderMode: 'form',
      },
    });
    await flushPromises();
    await nextTick();
    const displayLabelFor = m.setupState().displayLabelFor as (
      row: unknown,
      value: string | null
    ) => string;
    expect(displayLabelFor({}, 'active')).toBe('Active');
    expect(displayLabelFor({}, 'ghost')).toBe('ghost');
    expect(displayLabelFor({}, null)).toBe('');
    m.unmount();
  });

  test('prop-only selection labels equal values when FieldsGet meta is empty', async () => {
    installFieldBaseStub('edit');
    const bareMeta: WebFieldMetadata = {
      id: 'bare',
      type: 'selection',
      typeAnnotation: 'string',
      string: 'Status',
    };
    const m = mountApp(SelectionField as any, {
      props: {
        binding: makeBinding({
          meta: bareMeta,
          store: { metadata: { fields: { Status: bareMeta } } },
        }),
        selection: ['alpha', 'beta'],
        renderMode: 'form',
      },
    });
    await flushPromises();
    await nextTick();
    const opts = valuedOptions(() => m.setupState());
    expect(opts).toEqual([
      { value: 'alpha', label: 'alpha', disabled: false },
      { value: 'beta', label: 'beta', disabled: false },
    ]);
    m.unmount();
  });

  test('nested onchange field keys narrow O2M selection options', async () => {
    installFieldBaseStub('edit');
    const lineStateMeta: WebFieldMetadata = {
      id: 'line-state',
      type: 'selection',
      typeAnnotation: 'string',
      string: 'Line state',
      selection: [
        { value: 'todo', label: 'Todo' },
        { value: 'doing', label: 'Doing' },
        { value: 'done', label: 'Done' },
      ],
    };
    const leafHelpers = createFieldsGetHelpers(
      {
        metadata: { fields: { State: lineStateMeta } },
        FieldsGet: async () => ({ State: lineStateMeta }) as any,
      },
      { getLang: () => 'en_US' }
    );
    const leafStore = {
      metadata: { fields: { State: lineStateMeta } },
      FieldsGet: async () => ({ State: lineStateMeta }) as any,
      ensureFieldsGet: leafHelpers.ensureFieldsGet,
      getFieldMeta: leafHelpers.getFieldMeta,
    };
    const line = { Id: 'L1', State: 'doing' };
    const root = { Id: 'parent', Lines: [line] };
    const value = ref<string | null>('doing');
    const binding = {
      env: { isForm: true, isEditMode: true, viewMode: 'edit', fieldPrefix: null },
      prop: 'Lines.State',
      meta: lineStateMeta,
      fieldRef: () => value as any,
      fieldRefOf: () => value as any,
      recordRef: () => computed(() => root) as any,
      registerFields: () => {},
      store: { metadata: { fields: {} }, getFieldMeta: () => undefined, ensureFieldsGet: async () => ({}) },
      leafStore,
      asView: () => ({ fieldValue: () => value }) as any,
    };
    const lastOnchangeResult = ref({
      selection: [
        {
          field: 'Lines(id=L1).State',
          selection: ['doing', 'done'],
          disabled: ['done'],
        },
      ],
    });

    const m = mountApp(SelectionField as any, {
      props: { binding, renderMode: 'form' },
      provide: { lastOnchangeResult },
    });
    await flushPromises();
    await nextTick();
    const opts = valuedOptions(() => m.setupState(), line);
    expect(opts.map(o => o.value)).toEqual(['doing', 'done']);
    expect(isDisabled(opts[1]!)).toBe(true);
    m.unmount();
  });

  test('clearable real-chrome clear sets the field value to null', async () => {
    const value = ref<string | null>('active');
    const binding = {
      env: { isForm: true, fieldPresentation: 'form', isEditMode: true, viewMode: 'edit', fieldPrefix: null },
      prop: 'Status',
      meta: staticMeta,
      fieldRef: () => value as any,
      fieldRefOf: () => value as any,
      recordRef: () => computed(() => ({ Id: '1', Status: 'active' })) as any,
      registerFields: () => {},
      store: { metadata: { fields: { Status: staticMeta } } },
      asView: () => ({ fieldValue: () => value }) as any,
    };
    const m = mountApp(SelectionField as any, {
      props: { binding, label: 'Status', renderMode: 'form', clearable: true },
    });
    await flushPromises();
    await nextTick();
    expect(m.q('[data-testid="choy-selection-clear"]')).toBeTruthy();
    m.click('[data-testid="choy-selection-clear"]');
    await nextTick();
    expect(value.value).toBeNull();
    m.unmount();
  });

  test('nine options expose a long list for the combobox search row', async () => {
    installFieldBaseStub('edit');
    const manyMeta: WebFieldMetadata = {
      id: 'many',
      type: 'selection',
      typeAnnotation: 'string',
      string: 'Status',
      selection: Array.from({ length: 9 }, (_, i) => ({
        value: `v${i}`,
        label: `Label ${i}`,
      })),
    };
    const m = mountApp(SelectionField as any, {
      props: {
        binding: makeBinding({
          meta: manyMeta,
          store: { metadata: { fields: { Status: manyMeta } } },
        }),
        renderMode: 'form',
      },
    });
    await flushPromises();
    await nextTick();
    expect(valuedOptions(() => m.setupState()).length).toBe(9);
    const displayLabelFor = m.setupState().displayLabelFor as (
      row: unknown,
      value: string | null
    ) => string;
    expect(displayLabelFor({}, 'v8')).toBe('Label 8');
    m.unmount();
  });

  test('toView normalizes empty strings to null for FieldBase binding', async () => {
    const toViewCalls: unknown[] = [];
    stubSfc(ChoyFieldBase as any, {
      name: 'ChoyFieldBaseToViewProbe',
      props: ['toView'],
      setup(props: { toView?: (raw: unknown) => unknown }) {
        toViewCalls.push(props.toView?.(null));
        toViewCalls.push(props.toView?.(''));
        toViewCalls.push(props.toView?.('draft'));
        return () => h('span');
      },
    });
    const m = mountApp(SelectionField as any, {
      props: {
        binding: makeBinding({ meta: staticMeta, store: { metadata: { fields: { Status: staticMeta } } } }),
        renderMode: 'form',
      },
    });
    await flushPromises();
    expect(toViewCalls).toEqual([null, null, 'draft']);
    m.unmount();
    restoreSfc(ChoyFieldBase as any);
  });

  test('display mode ensureLeafSelectionMeta does not leave loading chrome', async () => {
    installFieldBaseStub('edit');
    const FieldsGet = fnRecorder(async () => ({
      Status: {
        ...staticMeta,
        selection: [
          { value: 'active', label: 'Active' },
          { value: 'archived', label: 'Archived' },
        ],
      },
    }));
    const helpers = createFieldsGetHelpers(
      { metadata: { fields: { Status: staticMeta } }, FieldsGet },
      { getLang: () => 'en_US' }
    );
    const store = { metadata: { fields: { Status: staticMeta } }, FieldsGet, ...helpers };
    const m = mountApp(SelectionField as any, {
      props: {
        binding: makeBinding({ meta: staticMeta, store, isEditMode: false }),
        renderMode: 'form',
      },
    });
    await flushPromises();
    await nextTick();
    expect(FieldsGet.calls.length).toBeGreaterThan(0);
    expect(m.q('[data-loading="true"]')).toBeNull();
    m.unmount();
  });

  test('groupedOptionsFor sections options and search display stays empty', async () => {
    installFieldBaseStub('edit');
    const groupedMeta: WebFieldMetadata = {
      id: '1',
      type: 'selection',
      typeAnnotation: 'string',
      string: 'Status',
      selection: [
        { value: 'active', label: 'Active', group: 'Scalars' },
        { value: 'archived', label: 'Archived', group: 'Scalars' },
        { value: 'xid', label: 'External ID', group: 'External ID' },
      ],
    };
    const FieldsGet = fnRecorder(async () => ({ Status: { ...groupedMeta } }));
    const helpers = createFieldsGetHelpers(
      { metadata: { fields: { Status: groupedMeta } }, FieldsGet },
      { getLang: () => 'en_US' },
    );
    const store = { metadata: { fields: { Status: groupedMeta } }, FieldsGet, ...helpers };
    const m = mountApp(SelectionField as any, {
      props: {
        binding: makeBinding({ meta: groupedMeta, store }),
        renderMode: 'form',
        selection: [
          { value: 'active', label: 'Active', group: 'Scalars' },
          { value: 'archived', label: 'Archived', group: 'Scalars' },
          { value: 'xid', label: 'External ID', group: 'External ID' },
        ],
      },
    });
    await flushPromises();
    const s = m.setupState() as Record<string, any>;
    expect(typeof s.selectionSearchDisplayValue).toBe('function');
    expect(s.selectionSearchDisplayValue()).toBe('');
    const sections = s.groupedOptionsFor?.() as Array<{ label: string; items: Array<{ value: string }> }>;
    expect(Array.isArray(sections)).toBe(true);
    expect(sections.some(sec => sec.label === 'Scalars')).toBe(true);
    expect(sections.some(sec => sec.label === 'External ID')).toBe(true);
    const opts = valuedOptions(() => s);
    expect(opts.some(o => (o as any).group === 'Scalars')).toBe(true);
    (s.onOpenChange as (open: boolean) => void)(true);
    await nextTick();
    await flushPromises();
    m.unmount();
  });

  test('props.selection whitelist inherits FieldsGet group via optionsFor', async () => {
    installFieldBaseStub('edit');
    const groupedMeta: WebFieldMetadata = {
      id: '1',
      type: 'selection',
      typeAnnotation: 'string',
      string: 'Status',
      selection: [
        { value: 'active', label: 'Active', group: 'Scalars' },
        { value: 'archived', label: 'Archived', group: 'Scalars' },
        { value: 'xid', label: 'External ID', group: 'External ID' },
      ],
    };
    const FieldsGet = fnRecorder(async () => ({ Status: { ...groupedMeta } }));
    const helpers = createFieldsGetHelpers(
      { metadata: { fields: { Status: groupedMeta } }, FieldsGet },
      { getLang: () => 'en_US' },
    );
    const store = { metadata: { fields: { Status: groupedMeta } }, FieldsGet, ...helpers };
    const m = mountApp(SelectionField as any, {
      props: {
        binding: makeBinding({ meta: groupedMeta, store }),
        renderMode: 'form',
        selection: ['active', 'xid'],
      },
    });
    await flushPromises();
    const opts = valuedOptions(() => m.setupState()) as Array<{ value: string; group?: string }>;
    expect(opts.map(o => o.value)).toEqual(['active', 'xid']);
    expect(opts[0]?.group).toBe('Scalars');
    expect(opts[1]?.group).toBe('External ID');
    m.unmount();
  });

  test('onchange selection keeps FieldsGet group captions', async () => {
    installFieldBaseStub('edit');
    const groupedMeta: WebFieldMetadata = {
      id: '1',
      type: 'selection',
      typeAnnotation: 'string',
      string: 'Status',
      selection: [
        { value: 'active', label: 'Active', group: 'Scalars' },
        { value: 'archived', label: 'Archived', group: 'Scalars' },
        { value: 'xid', label: 'External ID', group: 'External ID' },
      ],
    };
    const FieldsGet = fnRecorder(async () => ({ Status: { ...groupedMeta } }));
    const helpers = createFieldsGetHelpers(
      { metadata: { fields: { Status: groupedMeta } }, FieldsGet },
      { getLang: () => 'en_US' },
    );
    const store = { metadata: { fields: { Status: groupedMeta } }, FieldsGet, ...helpers };
    const lastOnchangeResult = ref({
      selection: [{ field: 'Status', selection: ['archived', 'xid'], disabled: ['xid'] }],
    });
    const m = mountApp(SelectionField as any, {
      props: {
        binding: makeBinding({ meta: groupedMeta, store, isEditMode: true }),
        renderMode: 'form',
      },
      provide: { lastOnchangeResult },
    });
    await flushPromises();
    await nextTick();
    const opts = valuedOptions(() => m.setupState()) as Array<{
      value: string;
      disabled?: boolean;
      group?: string;
    }>;
    expect(opts.map(o => o.value)).toEqual(['archived', 'xid']);
    expect(opts[0]?.group).toBe('Scalars');
    expect(opts[1]?.group).toBe('External ID');
    expect(isDisabled(opts[1])).toBe(true);
    const sections = (m.setupState() as any).groupedOptionsFor?.() as Array<{
      label: string;
      items: Array<{ value: string }>;
    }>;
    expect(sections.map(s => s.label)).toEqual(['Scalars', 'External ID']);
    m.unmount();
  });
});
