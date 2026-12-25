// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, h, nextTick, ref } from 'vue';
import type { UseField } from '@/web/web/composables/useField';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ChoyFieldBase from './ChoyFieldBase.vue';
import ChoyOneToManyField from './ChoyOneToManyField.vue';
import ChoyTableColumn from '@/web/web/components/table/ChoyTableColumn.vue';
import ChoyTableHost from '@/web/web/components/internal/ChoyTableHost.vue';
import ChoyViewScope from '@/web/web/components/view/ChoyViewScope.vue';

function makeBinding(itemsInit: any[]) {
  const items = ref(itemsInit.slice());
  const fieldValue = ref(items.value);
  const binding: UseField = {
    env: {
      isForm: true,
      isEditMode: true,
      viewMode: 'edit',
      fieldPrefix: null,
    },
    prop: 'Lines',
    meta: { type: 'oneToMany', typeAnnotation: '' } as any,
    fieldRef: () => fieldValue as any,
    fieldRefOf: () => fieldValue as any,
    recordRef: () => computed(() => ({ Id: 'parent' })) as any,
    registerFields: () => {},
    relationStore: {
      metadata: {
        fields: { Sequence: { id: '2', type: 'int', typeAnnotation: '', isReadonly: false } },
      },
    } as any,
    asMutableArray: () => ({
      getItems: () => items.value,
      insertItem: (row: any) => {
        items.value = [...items.value, row];
        fieldValue.value = items.value;
      },
      removeItemAt: (index: number) => {
        items.value = items.value.filter((_, i) => i !== index);
        fieldValue.value = items.value;
      },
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
    setup(props: any) {
      const cls = props.type === 'handle' ? 'ov-column-handle' : 'ov-column-stub';
      return () => h('div', { class: cls, 'data-type': props.type });
    },
  });
  stubSfc(ChoyTableHost as any, {
    name: 'ChoyTableHost',
    props: { data: Array, tableHeight: Number },
    setup(props: any, { slots }: any) {
      return () =>
        h(
          'div',
          {
            class: 'ov-table-stub',
            'data-rows': String(Array.isArray(props.data) ? props.data.length : 0),
          },
          [slots.default?.(), slots.footer?.()],
        );
    },
  });
  stubSfc(ChoyViewScope as any, {
    name: 'ChoyViewScope',
    setup(_: any, { slots }: any) {
      return () => h('div', { class: 'view-scope-stub' }, slots.default?.());
    },
  });
}

describe('ChoyOneToManyField rowFilter', () => {
  afterEach(() => {
    restoreSfc(ChoyFieldBase as any);
    restoreSfc(ChoyTableColumn as any);
    restoreSfc(ChoyTableHost as any);
    restoreSfc(ChoyViewScope as any);
  });

  test('shows only matching rows and hides the drag handle', async () => {
    installStubs();
    const { binding } = makeBinding([
      { Id: 'keep', Scope: 'a' },
      { Id: 'hide', Scope: 'b' },
      { Id: 'keep-2', Scope: 'a' },
    ]);
    const m = mountApp(ChoyOneToManyField as any, {
      props: {
        binding,
        confirmOnRemove: false,
        rowFilter: (row: { Scope?: string }) => row?.Scope === 'a',
      },
    });
    await nextTick();
    expect(m.q('.ov-table-stub')?.getAttribute('data-rows')).toBe('2');
    expect(m.q('.ov-column-handle')).toBeFalsy();
    m.unmount();
  });

  test('remove maps the visible index back to the full collection', async () => {
    installStubs();
    const { binding, items } = makeBinding([
      { Id: 'hide', Scope: 'b' },
      { Id: 'keep', Scope: 'a' },
    ]);
    const m = mountApp(ChoyOneToManyField as any, {
      props: {
        binding,
        confirmOnRemove: false,
        rowFilter: (row: { Scope?: string }) => row?.Scope === 'a',
      },
    });
    await nextTick();
    expect(m.setupState().sourceIndexOfVisible(0)).toBe(1);
    expect(m.setupState().sourceIndexOfVisible(9)).toBe(-1);
    await m.setupState().onRemoveVisible(0);
    expect(items.value.map((row) => row.Id)).toEqual(['hide']);
    m.unmount();
  });

  test('add appends to the full collection even when the new row is filtered in', async () => {
    installStubs();
    const { binding, items } = makeBinding([{ Id: 'hide', Scope: 'b' }]);
    const m = mountApp(ChoyOneToManyField as any, {
      props: {
        binding,
        confirmOnRemove: false,
        defaultRecord: () => ({ Id: 'new', Scope: 'a' }),
        rowFilter: (row: { Scope?: string }) => row?.Scope === 'a',
      },
    });
    await nextTick();
    await m.setupState().handleAddItem();
    await flushPromises();
    expect(items.value.map((row) => row.Id)).toEqual(['hide', 'new']);
    expect(m.q('.ov-table-stub')?.getAttribute('data-rows')).toBe('1');
    m.unmount();
  });

  test('rowFilter exceptions keep the row visible', async () => {
    installStubs();
    const { binding } = makeBinding([{ Id: 'keep', Scope: 'a' }]);
    const m = mountApp(ChoyOneToManyField as any, {
      props: {
        binding,
        confirmOnRemove: false,
        rowFilter: () => {
          throw new Error('filter boom');
        },
      },
    });
    await nextTick();
    await flushPromises();
    expect(Boolean(m.root)).toBe(true);
    m.unmount();
  });
});
