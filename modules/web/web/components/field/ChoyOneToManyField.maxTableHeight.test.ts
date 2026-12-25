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

function makeBinding(opts: { items?: any[]; isEditMode?: boolean }) {
  const items = ref((opts.items ?? []).slice());
  const fieldValue = ref(items.value);
  const binding: UseField = {
    env: {
      isForm: true,
      isEditMode: opts.isEditMode ?? false,
      viewMode: opts.isEditMode ? 'edit' : 'display',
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
    setup() {
      return () => h('div', { class: 'ov-column-stub' });
    },
  });
  stubSfc(ChoyTableHost as any, {
    name: 'ChoyTableHost',
    props: { data: Array, tableHeight: [Number, String] },
    setup(props: any, { slots }: any) {
      return () =>
        h(
          'div',
          {
            class: 'ov-table-stub',
            'data-height': props.tableHeight == null ? '' : String(props.tableHeight),
            'data-rows': String((props.data || []).length),
            'data-empty-slot': slots.empty ? '1' : '0',
          },
          [slots.default?.(), slots.empty?.()],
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

test('ChoyOneToManyField sizes empty and short tables to content under a pane max', async () => {
  installStubs();
  const { binding } = makeBinding({ items: [], isEditMode: false });
  const empty = mountApp(ChoyOneToManyField as any, {
    props: { binding, maxTableHeight: 580 },
  });
  try {
    await nextTick();
    await flushPromises();
    expect(empty.q('.ov-table-stub')?.getAttribute('data-height')).toBe('');
    expect(empty.q('.ov-table-stub')?.getAttribute('data-empty-slot')).toBe('1');
  } finally {
    empty.unmount();
  }

  const short = makeBinding({
    items: [
      { Id: '1', __rowKey: '1' },
      { Id: '2', __rowKey: '2' },
    ],
    isEditMode: true,
  });
  const edit = mountApp(ChoyOneToManyField as any, {
    props: { binding: short.binding, maxTableHeight: 580 },
  });
  try {
    await nextTick();
    // Header 40 + 2×40 rows + 36 add-line footer = 196, below the 580 pane cap.
    expect(edit.q('.ov-table-stub')?.getAttribute('data-height')).toBe('');
    expect(edit.q('.ov-table-stub')?.getAttribute('data-rows')).toBe('2');
  } finally {
    edit.unmount();
    restoreSfc(ChoyFieldBase as any);
    restoreSfc(ChoyTableColumn as any);
    restoreSfc(ChoyTableHost as any);
    restoreSfc(ChoyViewScope as any);
  }
});

test('ChoyOneToManyField caps long tables at maxTableHeight', async () => {
  installStubs();
  const items = Array.from({ length: 20 }, (_, i) => ({ Id: String(i), __rowKey: String(i) }));
  const { binding } = makeBinding({ items, isEditMode: false });
  const m = mountApp(ChoyOneToManyField as any, {
    props: { binding, maxTableHeight: 240 },
  });
  try {
    await nextTick();
    expect(m.q('.ov-table-stub')?.getAttribute('data-height')).toBe('240');
    expect(m.q('.ov-table-stub')?.getAttribute('data-rows')).toBe('20');
  } finally {
    m.unmount();
    restoreSfc(ChoyFieldBase as any);
    restoreSfc(ChoyTableColumn as any);
    restoreSfc(ChoyTableHost as any);
    restoreSfc(ChoyViewScope as any);
  }
});
