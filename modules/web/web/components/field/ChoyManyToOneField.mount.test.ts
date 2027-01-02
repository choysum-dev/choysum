// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, defineComponent, h, nextTick, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';

import type { UseField } from '@/web/web/composables/useField';
import { useAuthStore } from '@/auth/web/stores/auth';
import { flushPromises, fnRecorder, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ChoyFieldBase from './ChoyFieldBase.vue';
import ChoyManyToOneField from './ChoyManyToOneField.vue';
import { ChoyDialog, ChoyDialogContent, ChoyDialogTitle } from '@/web/web/components/layout/choyDialog';
import ChoyButton from '@/web/web/components/button/ChoyButton.vue';
import ChoyViewScope from '@/web/web/components/view/ChoyViewScope.vue';
import RelationCombobox from '@/web/web/components/internal/RelationCombobox.vue';
import ChoyManyToOneNestedForm from './ChoyManyToOneNestedForm.vue';

const searchExpose = {
  selectedItem: null as any,
  selectedItems: [] as any[],
};

type CapturedSearchViewProps = {
  hostPageTitle?: boolean;
  showSelectionColumn?: boolean;
  forcedCondition?: unknown;
  relationConditionSource?: { model: string; field: string };
};

const lastSearchViewProps = ref<CapturedSearchViewProps | null>(null);

const SearchViewStub = defineComponent({
  name: 'SearchViewStub',
  inheritAttrs: false,
  props: {
    hostPageTitle: { type: Boolean, default: true },
    showSelectionColumn: { type: Boolean, default: true },
    registerActionTarget: { type: Boolean, default: undefined },
    showActions: { type: Boolean, default: true },
    forcedCondition: { type: [Object, Array] as any, default: undefined },
    relationConditionSource: { type: Object as any, default: undefined },
  },
  emits: ['selection-change'],
  setup(props, { emit, expose }) {
    expose(searchExpose);
    lastSearchViewProps.value = {
      forcedCondition: props.forcedCondition,
      relationConditionSource: props.relationConditionSource,
      hostPageTitle: props.hostPageTitle,
      showSelectionColumn: props.showSelectionColumn,
    };
    return () =>
      h(
        'div',
        {
          class: 'search-view-stub',
          'data-test': 'search-view',
          'data-host-page-title': props.hostPageTitle ? '1' : '0',
          'data-show-selection-column': props.showSelectionColumn ? '1' : '0',
          'data-register-action-target':
            props.registerActionTarget === false ? '0' : props.registerActionTarget ? '1' : '',
          'data-show-actions': props.showActions ? '1' : '0',
        },
        [
          h('button', {
            type: 'button',
            'data-test': 'pick-row',
            onClick: () => {
              const row = { Id: 'row1', DisplayName: 'FromClick' };
              searchExpose.selectedItem = row;
              searchExpose.selectedItems = [row];
              emit('selection-change', { rows: [row], ids: ['row1'] });
            },
          }),
        ],
      );
  },
});

const RelationComboboxStub = defineComponent({
  name: 'RelationComboboxStub',
  inheritAttrs: false,
  props: {
    modelValue: { type: [String, null] as any, default: null },
    search: { type: Function, default: undefined },
    searchKey: { type: String, default: '' },
    selectedOption: { type: Object, default: null },
    clearable: { type: Boolean, default: true },
    placeholder: { type: String, default: '' },
    pageSize: { type: Number, default: 20 },
    searchMore: { type: Boolean, default: true },
    disabled: { type: Boolean, default: false },
  },
  emits: ['update:modelValue', 'select', 'search-more', 'search-error'],
  setup(props: any, { emit, slots }: any) {
    const lastOptions = ref<any[]>([]);
    return () =>
      h(
        'div',
        {
          class: 'select-stub',
          'data-clearable': props.clearable ? '1' : '0',
          'data-placeholder': String(props.placeholder || ''),
          'data-model': String(props.modelValue ?? ''),
          'data-options': String(lastOptions.value.length),
          'data-labels': lastOptions.value.map((o: any) => o?.label ?? '').join('|'),
          'data-selected-label': String(props.selectedOption?.label ?? ''),
        },
        [
          h('button', {
            type: 'button',
            'data-test': 'remote',
            onClick: async () => {
              const rows = (await props.search?.('  bob  ', { limit: props.pageSize })) || [];
              lastOptions.value = Array.isArray(rows) ? rows : [];
            },
          }),
          h('button', {
            type: 'button',
            'data-test': 'remote-empty',
            onClick: async () => {
              const rows = (await props.search?.('', { limit: props.pageSize })) || [];
              lastOptions.value = Array.isArray(rows) ? rows : [];
            },
          }),
          h('button', {
            type: 'button',
            'data-test': 'pick',
            onClick: () => {
              const opt = { id: 'picked', label: 'Picked', raw: { Id: 'picked', DisplayName: 'Picked' } };
              emit('update:modelValue', 'picked');
              emit('select', opt);
            },
          }),
          h('button', {
            type: 'button',
            'data-test': 'clear',
            onClick: () => {
              emit('update:modelValue', null);
              emit('select', null);
            },
          }),
          h('button', {
            type: 'button',
            'data-test': 'visible-close',
            onClick: () => {
              // Mimic combobox close clearing the typeahead keyword on the host.
            },
          }),
          slots.footer?.(),
          props.searchMore
            ? h(
                'button',
                {
                  type: 'button',
                  class: 'choy-m2o__more choy-m2o__more--clickable',
                  'data-testid': 'choy-relation-search-more',
                  onClick: () => emit('search-more', 'bob'),
                },
                'Search more'
              )
            : null,
        ]
      );
  },
});

function makeBinding(opts?: {
  value?: any;
  prop?: string;
  record?: any;
  /** Row passed into #edit/#display slot (O2M line); defaults to root record. */
  slotRecord?: any;
  relationStore?: any;
  store?: any;
}): { binding: UseField; value: any; record: any } {
  const value = ref(opts?.value ?? null);
  const record = ref(opts?.record ?? { Id: '1' });
  const binding = {
    env: {
      isForm: true,
      isEditMode: true,
      viewMode: 'edit',
      fieldPrefix: null,
    },
    prop: opts?.prop || 'PartnerId',
    meta: { type: 'ManyToOne', relationModel: 'demo.Partner' } as any,
    fieldRef: () => value as any,
    fieldRefOf: () => value as any,
    recordRef: () => computed(() => record.value) as any,
    registerFields: () => {},
    relationStore: opts?.relationStore,
    store: opts?.store,
    asView: () => ({ fieldValue: () => value }) as any,
    _slotRecord: opts?.slotRecord,
  } as any;
  return { binding, value, record };
}

function seedCreatePermission() {
  const auth = useAuthStore();
  auth.identity = {
    metadata: {
      activeCompanyId: 'c1',
      enabledCompanyIds: ['c1'],
    },
  } as any;
  auth.permissionState = {
    permStateVersion: 1,
    byCompany: {
      '*': { ui: { routes: [], menus: [], actions: ['partner.action.partner_create'] } },
    },
  } as any;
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
      const root = rootRef && typeof rootRef === 'object' && 'value' in rootRef ? rootRef.value : rootRef;
      const record =
        (p.binding as any)._slotRecord !== undefined ? (p.binding as any)._slotRecord : root;
      return () =>
        h('div', { class: 'ob', 'data-label-for-control': p.labelForControl === false ? '0' : '1' }, [
          slots.edit?.({ fieldValue, record, labelId: 'fld-PartnerId-label' }),
          slots.display?.({ fieldValue, record }),
        ]);
    },
  });
  stubSfc(ChoyDialog as any, {
    name: 'Dialog',
    props: { open: { type: Boolean, default: false } },
    emits: ['update:open'],
    setup(props: any, { slots }: any) {
      return () =>
        h('div', { class: 'dialog', 'data-open': props.open ? '1' : '0' }, [
          props.open ? slots.default?.() : null,
        ]);
    },
  });
  stubSfc(ChoyDialogContent as any, {
    name: 'DialogContent',
    setup(_: any, { slots, attrs }: any) {
      return () => h('div', { class: ['dialog-content', attrs.class] }, slots.default?.());
    },
  });
  stubSfc(ChoyDialogTitle as any, {
    name: 'DialogTitle',
    setup(_: any, { slots }: any) {
      return () => h('div', { class: 'dialog-title' }, slots.default?.());
    },
  });
  stubSfc(ChoyButton as any, {
    name: 'ChoyButton',
    props: {
      type: { type: String, default: 'button' },
      variant: { type: String, default: 'default' },
      disabled: { type: Boolean, default: false },
      size: { type: String, default: undefined },
    },
    emits: ['click'],
    setup(props: any, { emit, slots }: any) {
      return () => {
        const kids = slots.default?.() || [];
        let text = '';
        for (const k of kids as any[]) {
          if (typeof k === 'string' || typeof k === 'number') text += String(k);
          else if (k && typeof k.children === 'string') text += k.children;
        }
        const lower = text.toLowerCase();
        const testId = /ok|确定/.test(lower) ? 'dialog-ok' : 'dialog-cancel';
        return h(
          'button',
          {
            type: 'button',
            class: 'btn',
            'data-test': testId,
            onClick: (e: Event) => emit('click', e),
          },
          kids
        );
      };
    },
  });
  stubSfc(ChoyViewScope as any, {
    name: 'ChoyViewScope',
    setup(_: any, { slots }: any) {
      return () => h('div', { class: 'view-scope-stub' }, slots.default?.());
    },
  });
}

describe('ChoyManyToOneField mount coverage', () => {
  let pinia: ReturnType<typeof createPinia>;
  let lastOnchangeResult: any;

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    seedCreatePermission();
    searchExpose.selectedItem = null;
    searchExpose.selectedItems = [];
    lastOnchangeResult = ref(null);
    installStubs();
  });

  afterEach(() => {
    restoreSfc(ChoyFieldBase as any);
    restoreSfc(ChoyDialog as any);
    restoreSfc(ChoyDialogContent as any);
    restoreSfc(ChoyDialogTitle as any);
    restoreSfc(ChoyButton as any);
    restoreSfc(ChoyViewScope as any);
    restoreSfc(RelationCombobox as any);
  });

  function mountField(
    props: Record<string, unknown>,
    on?: Record<string, (...args: any[]) => void>,
    extraPlugins: any[] = [],
  ) {
    stubSfc(RelationCombobox as any, RelationComboboxStub as any);
    return mountApp(ChoyManyToOneField as any, {
      props: { renderMode: 'form', ...props },
      on,
      plugins: [pinia, ...extraPlugins],
      provide: { lastOnchangeResult },
    });
  }

  test('clearable and placeholder pass through to select stub', async () => {
    const { binding } = makeBinding({
      relationStore: { NameSearch: fnRecorder(async () => []), fullModelName: 'partner.Partner' },
    });
    const m = mountField({ binding, clearable: false, placeholder: 'Pick one' });
    await nextTick();
    expect(m.q('.select-stub')?.getAttribute('data-clearable')).toBe('0');
    expect(m.q('.select-stub')?.getAttribute('data-placeholder')).toBe('Pick one');
    m.unmount();

    const { binding: b2 } = makeBinding({
      relationStore: { NameSearch: fnRecorder(async () => []), fullModelName: 'partner.Partner' },
    });
    const m2 = mountField({ binding: b2, clearable: true });
    await nextTick();
    expect(m2.q('.select-stub')?.getAttribute('data-clearable')).toBe('1');
    m2.unmount();
  });

  test('display text falls back across DisplayName Name Title Code Id', async () => {
    const cases = [
      { value: { Id: '1', DisplayName: 'DN' }, expect: 'DN' },
      { value: { Id: '2', Name: 'NM' }, expect: 'NM' },
      { value: { Id: '3', Title: 'TT' }, expect: 'TT' },
      { value: { Id: '4', Code: 'CD' }, expect: 'CD' },
      { value: { Id: '5' }, expect: '5' },
      { value: null, expect: '' },
      { value: 'raw', expect: '' },
    ];
    for (const c of cases) {
      const { binding } = makeBinding({
        value: c.value,
        relationStore: { NameSearch: fnRecorder(async () => []), fullModelName: 'partner.Partner' },
      });
      const m = mountField({ binding });
      await nextTick();
      expect((m.q('.choy-field-display-text')?.textContent || '').trim()).toBe(c.expect);
      m.unmount();
    }
  });

  test('optionsFor merges current value when idle and uses search results while searching', async () => {
    const NameSearch = fnRecorder(async () => [
      { Id: 'a', DisplayName: 'Alice' },
      null,
      { DisplayName: 'no-id' },
      { Id: 'b', DisplayName: 'Bob' },
    ]);
    const { binding, value } = makeBinding({
      value: { Id: 'cur', DisplayName: 'Current' },
      relationStore: { NameSearch, fullModelName: 'partner.Partner' },
    });
    const m = mountField({ binding, pageSize: 8 });
    await nextTick();
    // Idle: selected option seeds the combobox label.
    expect(m.q('.select-stub')?.getAttribute('data-selected-label')).toBe('Current');
    expect(m.q('.select-stub')?.getAttribute('data-model')).toBe('cur');

    m.click('[data-test="remote"]');
    await flushPromises();
    await nextTick();
    expect(NameSearch.calls.length).toBe(1);
    expect(NameSearch.calls[0]?.[0]).toBe('bob');
    expect(NameSearch.calls[0]?.[2]).toMatchObject({ fields: ['Id', 'DisplayName'], limit: 8 });
    // Searching: only NameSearch hits (null / missing Id filtered).
    expect(m.q('.select-stub')?.getAttribute('data-options')).toBe('2');
    expect(m.q('.select-stub')?.getAttribute('data-labels')).toBe('Alice|Bob');

    m.click('[data-test="pick"]');
    await nextTick();
    expect(value.value).toEqual({ Id: 'picked', DisplayName: 'Picked' });
    expect(m.q('.select-stub')?.getAttribute('data-selected-label') || '').toContain('Picked');

    m.click('[data-test="clear"]');
    await nextTick();
    expect(value.value).toBeNull();
    m.unmount();
  });

  test('onUpdate upserts existing option id in place', async () => {
    const NameSearch = fnRecorder(async () => [{ Id: 'picked', DisplayName: 'Old' }]);
    const { binding, value } = makeBinding({
      relationStore: { NameSearch, fullModelName: 'partner.Partner' },
    });
    const m = mountField({ binding });
    m.click('[data-test="remote"]');
    await flushPromises();
    await nextTick();
    m.click('[data-test="pick"]');
    await nextTick();
    expect(value.value?.DisplayName).toBe('Picked');
    expect(m.q('.select-stub')?.getAttribute('data-selected-label') || '').toContain('Picked');
    m.unmount();
  });

  test('name-create entry visible with keyword and allowCreate', async () => {
    const NameCreate = fnRecorder(async (name: string) => ({ Id: 'n1', DisplayName: name, Name: name }));
    const { binding, value } = makeBinding({
      relationStore: {
        NameSearch: fnRecorder(async () => []),
        NameCreate,
        fullModelName: 'partner.Partner',
      },
    });
    const m = mountField({ binding, allowCreate: true });
    m.click('[data-test="remote"]');
    await flushPromises();
    await nextTick();
    const entry = m.q('[data-testid="choy-m2o-name-create"]') as HTMLElement | null;
    expect(entry).toBeTruthy();
    expect((entry!.textContent || '').includes('bob')).toBe(true);
    entry!.click();
    await flushPromises();
    expect(value.value?.Id).toBe('n1');
    m.unmount();
  });

  test('opens search dialog and confirmPick applies selectedItem or selectedItems', async () => {
    const { binding, value } = makeBinding({
      relationStore: { NameSearch: fnRecorder(async () => []), fullModelName: 'partner.Partner' },
    });
    const m = mountField({
      binding,
      searchView: SearchViewStub,
      searchViewTitle: 'Find partner',
      searchViewWidth: 640,
    });
    await nextTick();
    expect(m.q('.dialog')?.getAttribute('data-open')).toBe('0');

    const more = m.q('[data-testid="choy-relation-search-more"]') as HTMLElement | null;
    expect(more).toBeTruthy();
    more!.click();
    await nextTick();
    expect(m.q('.dialog')?.getAttribute('data-open')).toBe('1');
    const stub = m.q('.search-view-stub') as HTMLElement | null;
    expect(stub).toBeTruthy();
    expect(stub!.getAttribute('data-host-page-title')).toBe('0');
    expect(stub!.getAttribute('data-show-selection-column')).toBe('0');
    expect(stub!.getAttribute('data-register-action-target')).toBe('0');
    expect(stub!.getAttribute('data-show-actions')).toBe('0');
    expect((m.q('.dialog-title')?.textContent || '').includes('Find partner')).toBe(true);

    // Empty selection closes without writing.
    m.click('[data-test="dialog-ok"]');
    await nextTick();
    expect(value.value).toBeNull();
    expect(m.q('.dialog')?.getAttribute('data-open')).toBe('0');

    more!.click();
    await nextTick();
    searchExpose.selectedItem = { Id: 's1', DisplayName: 'FromSingle' };
    m.click('[data-test="dialog-ok"]');
    await nextTick();
    expect(value.value).toEqual({ Id: 's1', DisplayName: 'FromSingle' });

    more!.click();
    await nextTick();
    searchExpose.selectedItem = null;
    searchExpose.selectedItems = [{ Id: 's2', DisplayName: 'FromMulti' }];
    m.click('[data-test="dialog-ok"]');
    await nextTick();
    expect(value.value).toEqual({ Id: 's2', DisplayName: 'FromMulti' });

    more!.click();
    await nextTick();
    m.click('[data-test="dialog-cancel"]');
    await nextTick();
    expect(m.q('.dialog')?.getAttribute('data-open')).toBe('0');
    m.unmount();
  });

  test('search dialog click-to-select applies row and closes', async () => {
    const { binding, value } = makeBinding({
      relationStore: { NameSearch: fnRecorder(async () => []), fullModelName: 'partner.Partner' },
    });
    const m = mountField({ binding, searchView: SearchViewStub });
    await nextTick();
    m.click('[data-testid="choy-relation-search-more"]');
    await nextTick();
    expect(m.q('.dialog')?.getAttribute('data-open')).toBe('1');
    m.click('[data-test="pick-row"]');
    await nextTick();
    expect(value.value).toEqual({ Id: 'row1', DisplayName: 'FromClick' });
    expect(m.q('.dialog')?.getAttribute('data-open')).toBe('0');
    m.unmount();
  });

  test('openSearchDialog is a no-op without relationStore', async () => {
    const { binding } = makeBinding({ relationStore: undefined });
    const m = mountField({ binding, searchView: SearchViewStub });
    await nextTick();
    const more = m.q('[data-testid="choy-relation-search-more"]') as HTMLElement | null;
    more?.click();
    await nextTick();
    expect(m.q('.dialog')?.getAttribute('data-open')).toBe('0');
    m.unmount();
  });

  test('openSearchDialog resets leftover keyword and appliedFilters on relationStore', async () => {
    const relationStore = {
      NameSearch: fnRecorder(async () => []),
      fullModelName: 'partner.Partner',
      state: {
        queryState: {
          kind: 'search',
          keyword: '启用',
          appliedFilters: [{ And: [['Name', 'ilike', 'x']] }],
          appliedGroups: [['Code']],
          defaultFilters: [{ name: 'Active', query: ['IsActive', '=', true], selected: true }],
          userClearedDefaultFilters: true,
          pagination: { limit: 50, offset: 100 },
          orderBy: [{ field: 'Name', direction: 'asc' }],
        },
      },
    };
    const { binding } = makeBinding({ relationStore });
    const m = mountField({ binding, searchView: SearchViewStub });
    await nextTick();
    m.click('[data-testid="choy-relation-search-more"]');
    await nextTick();
    const qs = relationStore.state.queryState as any;
    expect(qs.keyword).toBeUndefined();
    expect(qs.appliedFilters).toEqual([]);
    expect(qs.appliedGroups).toEqual([]);
    expect(qs.userClearedDefaultFilters).toBeUndefined();
    expect(qs.pagination).toEqual({ limit: 50, offset: 0 });
    expect(qs.defaultFilters).toEqual([{ name: 'Active', query: ['IsActive', '=', true], selected: true }]);
    expect(qs.orderBy).toEqual([{ field: 'Name', direction: 'asc' }]);
    expect(m.q('.dialog')?.getAttribute('data-open')).toBe('1');
    m.unmount();
  });

  test('display value-click and keydown emit when clickable', async () => {
    const onValueClick = fnRecorder();
    const { binding } = makeBinding({
      value: { Id: '  p9  ', DisplayName: 'Partner Nine' },
      relationStore: { NameSearch: fnRecorder(async () => []), fullModelName: 'partner.Partner' },
    });
    const m = mountField({ binding, valueClickable: true }, { onValueClick });
    await nextTick();
    const display = m.q('.choy-field-display-text') as HTMLElement;
    expect(display.classList.contains('choy-field-display-text--clickable')).toBe(true);
    display.click();
    expect(onValueClick.calls.length).toBe(1);
    expect(onValueClick.calls[0]?.[0]).toMatchObject({
      id: 'p9',
      label: 'Partner Nine',
      source: 'display',
    });

    // QJS has no KeyboardEvent; cover click path only.
    display.click();
    expect(onValueClick.calls.length).toBe(2);
    m.unmount();

    const off = fnRecorder();
    const { binding: b2 } = makeBinding({
      value: { Id: 'x', DisplayName: 'X' },
      relationStore: { NameSearch: fnRecorder(async () => []), fullModelName: 'partner.Partner' },
    });
    const m2 = mountField({ binding: b2, valueClickable: false }, { onValueClick: off });
    await nextTick();
    (m2.q('.choy-field-display-text') as HTMLElement).click();
    expect(off.calls.length).toBe(0);
    m2.unmount();
  });

  test('remote search merges external and nested onchange conditions', async () => {
    const NameSearch = fnRecorder(async () => [{ Id: 'p1', DisplayName: 'P1' }]);
    const line = { Id: 'L1', Name: 'line' };
    const { binding } = makeBinding({
      prop: 'Lines.PartnerId',
      record: { Id: 'root', Lines: [line, { Id: 'L2' }] },
      slotRecord: line,
      relationStore: { NameSearch, fullModelName: 'partner.Partner' },
    });
    lastOnchangeResult.value = {
      condition: [
        { field: 'Lines(id=L1).PartnerId', condition: ['Name', '=', 'A'] },
        { field: 'Lines[0].PartnerId', condition: ['Code', '=', 'B'] },
        { field: 'Other', condition: ['X', '=', 1] },
      ],
    };
    const m = mountField({
      binding,
      condition: ['Active', '=', true],
      pageSize: 5,
    });
    await nextTick();
    m.click('[data-test="remote"]');
    await flushPromises();
    expect(NameSearch.calls.length).toBe(1);
    const cond = NameSearch.calls[0]?.[1] as any;
    expect(Array.isArray(cond?.And)).toBe(true);
    expect(cond.And.length).toBeGreaterThanOrEqual(2);
    m.unmount();
  });

  test('flat-field onchange conditions filter by prop name', async () => {
    const NameSearch = fnRecorder(async () => []);
    const { binding } = makeBinding({
      prop: 'PartnerId',
      relationStore: { NameSearch, fullModelName: 'partner.Partner' },
    });
    lastOnchangeResult.value = {
      condition: [
        { field: 'PartnerId', condition: ['Country', '=', 'CN'] },
        { field: 'Other', condition: ['X', '=', 1] },
      ],
    };
    const m = mountField({ binding });
    m.click('[data-test="remote"]');
    await flushPromises();
    expect(NameSearch.calls[0]?.[1]).toEqual(['Country', '=', 'CN']);
    m.unmount();
  });

  test('dialog conditions combine external and onchange for nested props', async () => {
    const line = { Id: 'L1' };
    const { binding } = makeBinding({
      prop: 'Lines.PartnerId',
      record: { Id: 'root', Lines: [line] },
      slotRecord: line,
      relationStore: { NameSearch: fnRecorder(async () => []), fullModelName: 'partner.Partner' },
    });
    lastOnchangeResult.value = {
      condition: [{ field: 'Lines(id=L1).PartnerId', condition: ['Name', '=', 'Z'] }],
    };
    lastSearchViewProps.value = null;
    const m = mountField({
      binding,
      searchView: SearchViewStub,
      condition: { Or: [['A', '=', 1]] },
    });
    await nextTick();
    const more = m.q('[data-testid="choy-relation-search-more"]') as HTMLElement;
    more.click();
    await nextTick();
    expect(m.q('.search-view-stub')).toBeTruthy();
    expect((lastSearchViewProps.value as CapturedSearchViewProps | null)?.forcedCondition).toEqual({
      And: [{ Or: [['A', '=', 1]] }, ['Name', '=', 'Z']],
    });
    // Nested dotted prop: no relationConditionSource (same as NameSearch).
    expect((lastSearchViewProps.value as CapturedSearchViewProps | null)?.relationConditionSource).toBeUndefined();
    m.unmount();
  });

  test('dialog passes relationConditionSource for top-level field props', async () => {
    const { binding } = makeBinding({
      prop: 'PartnerId',
      record: { Id: 'root' },
      relationStore: { NameSearch: fnRecorder(async () => []), fullModelName: 'partner.Partner' },
    });
    lastSearchViewProps.value = null;
    const m = mountField({
      binding,
      searchView: SearchViewStub,
      store: { fullModelName: 'sale.Order' },
    });
    await nextTick();
    const more = m.q('[data-testid="choy-relation-search-more"]') as HTMLElement;
    more.click();
    await nextTick();
    expect((lastSearchViewProps.value as CapturedSearchViewProps | null)?.relationConditionSource).toEqual({
      model: 'sale.Order',
      field: 'PartnerId',
    });
    m.unmount();
  });

  test('nested object chain and normalizeRowRef variants still search', async () => {
    const NameSearch = fnRecorder(async () => []);
    const child = { Id: 'C1' };
    const { binding } = makeBinding({
      prop: 'Parent.Child.PartnerId',
      record: { Id: 'root', Parent: { Child: child } },
      slotRecord: child,
      relationStore: { NameSearch, fullModelName: 'partner.Partner' },
    });
    lastOnchangeResult.value = {
      condition: [{ field: 'Parent.Child(id=C1).PartnerId', condition: ['X', '=', 1] }],
    };
    const m = mountField({ binding });
    m.click('[data-test="remote"]');
    await flushPromises();
    expect(NameSearch.calls.length).toBe(1);
    m.unmount();
  });

  test('normalizeRowRef accepts function/ref records and misses unknown nested ids', async () => {
    const NameSearch = fnRecorder(async () => []);
    const line = { Id: 'L1' };
    const { binding } = makeBinding({
      prop: 'Lines.PartnerId',
      record: { Id: 'root', Lines: [line] },
      slotRecord: () => ({ value: line }),
      relationStore: { NameSearch, fullModelName: 'partner.Partner' },
    });
    lastOnchangeResult.value = {
      condition: [{ field: 'Lines(id=L1).PartnerId', condition: ['A', '=', 1] }],
    };
    const m = mountField({ binding });
    m.click('[data-test="remote"]');
    await flushPromises();
    expect(NameSearch.calls.length).toBe(1);
    m.unmount();

    const NameSearch2 = fnRecorder(async () => []);
    const { binding: b2 } = makeBinding({
      prop: 'Lines.PartnerId',
      record: { Id: 'root', Lines: [{ Id: 'L1' }] },
      slotRecord: null,
      relationStore: { NameSearch: NameSearch2, fullModelName: 'partner.Partner' },
    });
    lastOnchangeResult.value = {
      condition: [{ field: 'Lines(id=L1).PartnerId', condition: ['A', '=', 1] }],
    };
    const m2 = mountField({ binding: b2 });
    m2.click('[data-test="remote"]');
    await flushPromises();
    // null slot row skips nested id-path keys; NameSearch still runs (domain may be leaf-matched).
    expect(NameSearch2.calls.length).toBe(1);
    m2.unmount();

    const NameSearch3 = fnRecorder(async () => []);
    const { binding: b3 } = makeBinding({
      prop: 'Lines.PartnerId',
      record: { Id: 'root', Lines: [{ Id: 'L1' }] },
      slotRecord: () => {
        throw new Error('boom');
      },
      relationStore: { NameSearch: NameSearch3, fullModelName: 'partner.Partner' },
    });
    lastOnchangeResult.value = {
      condition: [{ field: 'Lines(id=L1).PartnerId', condition: ['A', '=', 1] }],
    };
    const m3 = mountField({ binding: b3 });
    m3.click('[data-test="remote"]');
    await flushPromises();
    expect(NameSearch3.calls.length).toBe(1);
    m3.unmount();
  });

  test('display openRelated without value-click listener uses model route index', async () => {
    const VueRouter = await import('vue-router');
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
      value: { Id: 'p42', DisplayName: 'Open Me' },
      relationStore: { NameSearch: fnRecorder(async () => []), fullModelName: 'partner.Partner' },
    });
    // No onValueClick → tryOpenRelated path.
    const m = mountField({ binding, valueClickable: 'auto' }, undefined, [router as any]);
    await nextTick();
    const display = m.q('.choy-field-display-text') as HTMLElement;
    expect(display.getAttribute('role')).toBe('button');
    display.click();
    await flushPromises();
    expect(pushes.some((p) => String(p).includes('p42') || JSON.stringify(p).includes('p42'))).toBe(
      true,
    );
    const ss = m.setupState();
    ss.onDisplayValueKeydown(
      { Id: 'p42', DisplayName: 'Open Me' },
      { key: 'Enter', preventDefault: fnRecorder() },
    );
    await flushPromises();
    // Empty value stays non-interactive.
    const { binding: emptyB } = makeBinding({
      value: null,
      relationStore: { NameSearch: fnRecorder(async () => []), fullModelName: 'partner.Partner' },
    });
    const mEmpty = mountField({ binding: emptyB, valueClickable: 'auto' }, undefined, [router as any]);
    await nextTick();
    expect((mEmpty.q('.choy-field-display-text') as HTMLElement).getAttribute('role')).toBeNull();
    mEmpty.unmount();
    m.unmount();
    clearModelRouteIndex();
  });

  test('display keydown with blank id is ignored; auto clickable follows listener', async () => {
    const onValueClick = fnRecorder();
    const { binding } = makeBinding({
      value: { Id: '   ', DisplayName: 'BlankId' },
      relationStore: { NameSearch: fnRecorder(async () => []), fullModelName: 'partner.Partner' },
    });
    const m = mountField({ binding, valueClickable: true }, { onValueClick });
    await nextTick();
    const display = m.q('.choy-field-display-text') as HTMLElement;
    display.click();
    expect(onValueClick.calls.length).toBe(0);
    // QJS has no KeyboardEvent; invoke setup handlers with a plain event-like object.
    const ss = m.setupState();
    expect(ss?.onDisplayValueKeydown).toBeTruthy();
    const fakeEvt = { key: 'Enter', preventDefault: fnRecorder() };
    ss.onDisplayValueKeydown({ Id: '   ', DisplayName: 'BlankId' }, fakeEvt);
    expect(onValueClick.calls.length).toBe(0);
    // preventDefault runs before the blank-id guard.
    expect(fakeEvt.preventDefault.calls.length).toBe(1);
    ss.onDisplayValueKeydown({ Id: 'k1', DisplayName: 'K' }, fakeEvt);
    expect(onValueClick.calls.length).toBe(1);
    expect(fakeEvt.preventDefault.calls.length).toBe(2);
    ss.onDisplayValueKeydown({ Id: 'k1', DisplayName: 'K' }, { key: ' ', preventDefault: fnRecorder() });
    expect(onValueClick.calls.length).toBe(2);
    ss.onDisplayValueKeydown({ Id: 'k1', DisplayName: 'K' }, { key: 'a', preventDefault: fnRecorder() });
    expect(onValueClick.calls.length).toBe(2);
    m.unmount();

    const auto = fnRecorder();
    const { binding: b2 } = makeBinding({
      value: { Id: 'auto1', DisplayName: 'Auto' },
      relationStore: { NameSearch: fnRecorder(async () => []), fullModelName: 'partner.Partner' },
    });
    const m2 = mountField({ binding: b2, valueClickable: 'auto' }, { onValueClick: auto });
    await nextTick();
    (m2.q('.choy-field-display-text') as HTMLElement).click();
    expect(auto.calls.length).toBe(1);
    m2.unmount();
  });

  test('confirmPick unwraps ref-shaped selectedItem.value', async () => {
    const { binding, value } = makeBinding({
      relationStore: { NameSearch: fnRecorder(async () => []), fullModelName: 'partner.Partner' },
    });
    const m = mountField({ binding, searchView: SearchViewStub });
    const more = m.q('[data-testid="choy-relation-search-more"]') as HTMLElement;
    more.click();
    await nextTick();
    searchExpose.selectedItem = { value: { Id: 'wrap', DisplayName: 'Wrapped' } };
    m.click('[data-test="dialog-ok"]');
    await nextTick();
    expect(value.value).toEqual({ Id: 'wrap', DisplayName: 'Wrapped' });
    m.unmount();
  });

  test('buildLastLevelKeys clears when intermediate chain node is an array', async () => {
    const NameSearch = fnRecorder(async () => []);
    const nested = { Id: 'N1' };
    const { binding } = makeBinding({
      prop: 'Lines.Nested.PartnerId',
      record: { Id: 'root', Lines: [{ Id: 'L1', Nested: nested }] },
      slotRecord: nested,
      relationStore: { NameSearch, fullModelName: 'partner.Partner' },
    });
    lastOnchangeResult.value = {
      condition: [{ field: 'Lines.Nested(id=N1).PartnerId', condition: ['A', '=', 1] }],
    };
    const m = mountField({ binding });
    m.click('[data-test="remote"]');
    await flushPromises();
    expect(NameSearch.calls.length).toBe(1);
    m.unmount();
  });

  test('inline formView hides the relation picker and keeps the nested form', async () => {
    const DummyForm = defineComponent({
      name: 'DummyForm',
      setup: () => () => h('div', { 'data-test': 'nested-editor' }),
    });
    stubSfc(ChoyManyToOneNestedForm as any, {
      name: 'ChoyManyToOneNestedForm',
      setup: () => () => h('div', { 'data-testid': 'choy-m2o-nested-form' }),
    });
    try {
      const { binding } = makeBinding({
        value: { Id: 'addr-1' },
        relationStore: { NameSearch: fnRecorder(async () => []), fullModelName: 'base.Address' },
      });
      const m = mountField({ binding, formView: DummyForm, formPresentation: 'inline' });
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

  test('nested parent-value writes back onto the field', async () => {
    const DummyForm = defineComponent({
      name: 'DummyForm',
      setup: () => () => h('div', { 'data-test': 'nested-editor' }),
    });
    stubSfc(ChoyManyToOneNestedForm as any, {
      name: 'ChoyManyToOneNestedForm',
      emits: ['update:parentValue'],
      setup(_: unknown, { emit }: any) {
        return () =>
          h('button', {
            type: 'button',
            'data-test': 'nested-write',
            onClick: () => emit('update:parentValue', { Id: 'addr-2', DisplayName: 'Branch' }),
          });
      },
    });
    try {
      const { binding, value } = makeBinding({
        value: { Id: 'addr-1' },
        relationStore: { NameSearch: fnRecorder(async () => []), fullModelName: 'base.Address' },
      });
      const m = mountField({ binding, formView: DummyForm, formPresentation: 'inline' });
      await nextTick();
      m.click('[data-test="nested-write"]');
      await flushPromises();
      expect(value.value).toEqual({ Id: 'addr-2', DisplayName: 'Branch' });
      m.unmount();
    } finally {
      restoreSfc(ChoyManyToOneNestedForm as any);
    }
  });

  test('dialog formView keeps the relation picker', async () => {
    const DummyForm = defineComponent({
      name: 'DummyForm',
      setup: () => () => h('div', { 'data-test': 'nested-editor' }),
    });
    stubSfc(ChoyManyToOneNestedForm as any, {
      name: 'ChoyManyToOneNestedForm',
      setup: () => () => h('div', { 'data-testid': 'choy-m2o-nested-form' }),
    });
    try {
      const { binding } = makeBinding({
        value: { Id: 'addr-1', DisplayName: 'HQ' },
        relationStore: { NameSearch: fnRecorder(async () => []), fullModelName: 'base.Address' },
      });
      const m = mountField({ binding, formView: DummyForm, formPresentation: 'dialog' });
      await nextTick();
      expect(m.q('.select-stub')).not.toBeNull();
      expect((m.q('.choy-field-display-text')?.textContent || '').trim()).toBe('HQ');
      expect(m.q('[data-testid="choy-m2o-nested-form"]')).not.toBeNull();
      m.unmount();
    } finally {
      restoreSfc(ChoyManyToOneNestedForm as any);
    }
  });
});
