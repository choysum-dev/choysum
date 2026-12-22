// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, defineComponent, h, nextTick, ref } from 'vue';
import type { UseField } from '@/web/web/composables/useField';
import { flushPromises, fnRecorder, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ChoyFieldBase from './ChoyFieldBase.vue';
import ChoyOneToManyField from './ChoyOneToManyField.vue';
import ChoyTableColumn from '@/web/web/components/table/ChoyTableColumn.vue';
import ChoyTableHost from '@/web/web/components/internal/ChoyTableHost.vue';
import ChoyViewScope from '@/web/web/components/view/ChoyViewScope.vue';
import ChoyButton from '@/web/web/components/button/ChoyButton.vue';
import { ChoyDialog, ChoyDialogContent, ChoyDialogTitle } from '@/web/web/components/layout/choyDialog';

const DummyFormView = defineComponent({
  name: 'DummyFormView',
  setup: () => () => h('div', { 'data-testid': 'dummy-o2m-form' }),
});

function unwrapRef<T>(v: T | { value: T } | null | undefined): T | undefined {
  if (typeof v !== 'object' || Object(v) !== v) return v as T | undefined;
  if ('value' in (v as object)) return (v as { value: T }).value;
  return v as T;
}

function makeBinding(opts: { items?: any[]; isEditMode?: boolean }) {
  const items = ref((opts.items ?? [{ Id: '1', Name: 'Alpha', Scope: 'keep' }]).slice());
  const fieldValue = ref(items.value.slice());
  const insertItem = fnRecorder((row: any) => {
    items.value = [...items.value, row];
    fieldValue.value = items.value;
  });
  const removeItemAt = fnRecorder((index: number) => {
    items.value = items.value.filter((_, i) => i !== index);
    fieldValue.value = items.value;
  });
  const binding: UseField = {
    env: {
      isForm: true,
      isEditMode: opts.isEditMode ?? true,
      viewMode: opts.isEditMode === false ? 'display' : 'edit',
      fieldPrefix: null,
    },
    prop: 'Lines',
    meta: { type: 'oneToMany', typeAnnotation: '' } as any,
    fieldRef: () => fieldValue as any,
    fieldRefOf: () => fieldValue as any,
    recordRef: () => computed(() => ({ Id: 'parent' })) as any,
    registerFields: () => {},
    relationStore: { metadata: { fields: {} } } as any,
    asMutableArray: () => ({
      getItems: () => items.value,
      insertItem,
      removeItemAt,
    }),
    store: undefined,
    asView: () => ({ fieldValue: () => fieldValue }) as any,
  } as any;
  return { binding, items, fieldValue, insertItem };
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
  for (const Comp of [ChoyDialog, ChoyDialogContent, ChoyDialogTitle] as any[]) {
    stubSfc(Comp, {
      name: Comp.name || 'DialogStub',
      setup(_: any, { slots }: any) {
        return () => h('div', { class: 'dialog-stub' }, slots.default?.());
      },
    });
  }
}

function restoreStubs() {
  restoreSfc(ChoyFieldBase as any);
  restoreSfc(ChoyTableColumn as any);
  restoreSfc(ChoyTableHost as any);
  restoreSfc(ChoyViewScope as any);
  restoreSfc(ChoyButton as any);
  restoreSfc(ChoyDialog as any);
  restoreSfc(ChoyDialogContent as any);
  restoreSfc(ChoyDialogTitle as any);
}

describe('ChoyOneToManyField dialog formView', () => {
  afterEach(() => {
    restoreStubs();
  });

  test('without formView add still inserts a row inline', async () => {
    installStubs();
    const { binding, items } = makeBinding({ items: [] });
    const m = mountApp(ChoyOneToManyField as any, {
      props: {
        binding,
        confirmOnRemove: false,
        defaultRecord: () => ({ Id: 'new', Name: 'New' }),
      },
    });
    await nextTick();
    expect(m.q('[data-testid=choy-o2m-dialog]')).toBeNull();
    await m.setupState().handleAddItem();
    await flushPromises();
    expect(items.value.map((row) => row.Id)).toEqual(['new']);
    m.unmount();
  });

  test('with formView add opens create dialog and save inserts the draft row', async () => {
    installStubs();
    const { binding, insertItem } = makeBinding({ items: [] });
    const m = mountApp(ChoyOneToManyField as any, {
      props: {
        binding,
        confirmOnRemove: false,
        formView: DummyFormView,
        defaultRecord: () => ({ Name: 'Draft', Scope: 'keep' }),
      },
    });
    await nextTick();
    expect(m.q('.view-scope-stub')?.getAttribute('data-view-mode')).toBe('display');
    m.click('[data-testid=choy-o2m-add-row]');
    await nextTick();
    const s = m.setupState() as any;
    expect(unwrapRef(s.dialogVisible)).toBe(true);
    expect(unwrapRef(s.dialogMode)).toBe('create');
    s.dialogFormRef = { getFormData: () => ({ Name: 'Saved' }) };
    await s.handleDialogSubmit();
    await flushPromises();
    expect(insertItem.calls.length).toBe(1);
    expect(insertItem.calls[0]?.[0]).toMatchObject({ Name: 'Saved', Scope: 'keep' });
    expect(unwrapRef(s.dialogVisible)).toBe(false);
    m.unmount();
  });

  test('cancel closes create dialog without inserting', async () => {
    installStubs();
    const { binding, insertItem } = makeBinding({ items: [] });
    const m = mountApp(ChoyOneToManyField as any, {
      props: {
        binding,
        confirmOnRemove: false,
        formView: DummyFormView,
        defaultRecord: () => ({ Name: 'Draft' }),
      },
    });
    await nextTick();
    await m.setupState().handleAddItem();
    await nextTick();
    const s = m.setupState() as any;
    expect(unwrapRef(s.dialogVisible)).toBe(true);
    await s.handleDialogFooterCancel();
    await flushPromises();
    expect(insertItem.calls.length).toBe(0);
    expect(unwrapRef(s.dialogVisible)).toBe(false);
    m.unmount();
  });

  test('row click opens edit dialog and save patches the collection row', async () => {
    installStubs();
    const { binding, fieldValue } = makeBinding({
      items: [{ Id: '1', Name: 'Alpha', Scope: 'keep' }],
    });
    const m = mountApp(ChoyOneToManyField as any, {
      props: { binding, confirmOnRemove: false, formView: DummyFormView },
    });
    await nextTick();
    m.click('[data-testid=stub-row-click]');
    await nextTick();
    const s = m.setupState() as any;
    expect(unwrapRef(s.dialogVisible)).toBe(true);
    expect(unwrapRef(s.dialogMode)).toBe('edit');
    s.dialogFormRef = { getFormData: () => ({ Name: 'Beta' }) };
    await s.handleDialogSubmit();
    await flushPromises();
    expect(fieldValue.value[0]).toMatchObject({ Id: '1', Name: 'Beta', Scope: 'keep' });
    m.unmount();
  });

  test('display mode row click opens readonly preview', async () => {
    installStubs();
    const { binding } = makeBinding({
      items: [{ Id: '1', Name: 'Alpha' }],
      isEditMode: false,
    });
    const m = mountApp(ChoyOneToManyField as any, {
      props: { binding, formView: DummyFormView },
    });
    await nextTick();
    m.click('[data-testid=stub-row-click]');
    await nextTick();
    const s = m.setupState() as any;
    expect(unwrapRef(s.dialogVisible)).toBe(true);
    expect(unwrapRef(s.dialogMode)).toBe('display');
    await s.handleDialogSubmit();
    expect(unwrapRef(s.dialogVisible)).toBe(false);
    m.unmount();
  });
});
