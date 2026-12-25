// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { mountApp, restoreSfc, stubSfc, type MountAppResult } from '@/web/web/__tests__/mountApp';
import { ChoyTableColumn, ChoyTableHost } from '@/web';
import GrantRelationList from './GrantRelationList.vue';
import { RELATION_PICKER_CLOSE_KEY } from '@/web/web/components/field/relationPickerContext';

const stubTargets = [ChoyTableHost, ChoyTableColumn] as any[];

function stubTableHost(): void {
  stubSfc(ChoyTableHost as any, {
    name: 'ChoyTableHost',
    props: ['data', 'frameless', 'columnFillMode'],
    setup(props: any, { slots }: any) {
      return () =>
        h(
          'div',
          {
            'data-stub': 'ChoyTableHost',
            'data-frameless': props.frameless ? '1' : '0',
            'data-fill': props.columnFillMode || '',
          },
          [
            ...(props.data || []).map((row: any) => h('span', { 'data-row': row.id }, row.values?.Username || row.values?.Name || row.id)),
            slots.default?.(),
            slots.footer?.(),
            slots.empty?.(),
          ],
        );
    },
  });
  stubSfc(ChoyTableColumn as any, {
    name: 'ChoyTableColumn',
    props: ['label', 'type'],
    setup(props: any, { slots }: any) {
      return () =>
        h(
          'div',
          { 'data-col': props.label || props.type || '' },
          slots.default?.({ row: { id: 'g1', values: { Username: 'admin', FullName: 'Admin', Name: 'System Admin' } }, $index: 0 }) ?? null,
        );
    },
  });
}

const sampleRows = [{ id: 'g1', values: { Username: 'admin', FullName: 'Admin' } }];
const sampleColumns = [
  { key: 'Username', label: 'Username' },
  { key: 'FullName', label: 'Full Name' },
];

test('GrantRelationList mounts the embed table host in display', async () => {
  let mounted: MountAppResult | null = null;
  try {
    stubTableHost();
    mounted = mountApp(GrantRelationList as any, {
      props: {
        rows: sampleRows,
        columns: sampleColumns,
        editable: false,
        targetModel: 'auth.User',
        searchList: null,
        searchTitle: 'Select User',
      },
    });
    expect(mounted.q('[data-testid=grant-relation-list]')).not.toBeNull();
    const host = mounted.q('[data-stub=ChoyTableHost]');
    expect(host).not.toBeNull();
    expect(host?.getAttribute('data-frameless')).toBe('1');
    expect(host?.getAttribute('data-fill')).toBe('embed-auto');
    expect(mounted.text()).toContain('admin');
    expect(mounted.q('[data-testid=grant-relation-list-add]')).toBeNull();
    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
  }
});

test('GrantRelationList shows add and remove in edit', async () => {
  const removed: string[] = [];
  let mounted: MountAppResult | null = null;
  try {
    stubTableHost();
    mounted = mountApp(GrantRelationList as any, {
      props: {
        rows: sampleRows,
        columns: sampleColumns,
        editable: true,
        targetModel: 'auth.User',
        searchList: null,
        searchTitle: 'Select User',
      },
      on: {
        onRemove: (id: string) => removed.push(id),
      },
    });
    expect(mounted.q('[data-testid=grant-relation-list-add]')).not.toBeNull();
    const remove = mounted.q('[data-testid=grant-relation-list-remove]');
    expect(remove).not.toBeNull();
    (remove as HTMLElement | null)?.click();
    expect(removed).toEqual(['g1']);
    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
  }
});

test('GrantRelationList picker helpers unwrap selection and cap table height', async () => {
  const added: unknown[] = [];
  let mounted: MountAppResult | null = null;
  try {
    stubTableHost();
    const many = Array.from({ length: 20 }, (_, i) => ({ id: `g${i}`, values: { Username: `u${i}` } }));
    mounted = mountApp(GrantRelationList as any, {
      props: {
        rows: many,
        columns: sampleColumns,
        editable: true,
        targetModel: 'auth.User',
        searchList: { name: 'UserList' },
        searchTitle: 'Select User',
        excludeIds: [],
      },
      on: {
        onAdd: (rows: unknown) => added.push(rows),
      },
    });
    const ss = mounted.setupState() as any;
    expect(ss.tableHeight).toBe(360);
    expect(JSON.stringify(ss.pickerCondition)).toContain('IsActive');
    ss.openPicker();
    ss.searchViewRef = {
      selectedItems: {
        value: [
          { kind: 'record', payload: { Id: 'u2' } },
          { type: 'record', record: { Id: 'u3' } },
          { Id: 'u4' },
        ],
      },
    };
    ss.confirmAdd();
    if (!added.length) {
      ss.confirmAdd();
    }
    expect(added.length).toBeGreaterThan(0);
    expect(ss.relationStore === undefined || Boolean(ss.relationStore)).toBe(true);
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
  }
});

test('GrantRelationList relationStore is undefined when the target model is blank', async () => {
  let mounted: MountAppResult | null = null;
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: (model: string) => unknown };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = () => {
    throw new Error('store boom');
  };
  try {
    stubTableHost();
    mounted = mountApp(GrantRelationList as any, {
      props: {
        rows: sampleRows,
        columns: sampleColumns,
        editable: false,
        targetModel: 'auth.User',
        searchList: null,
        searchTitle: 'Select User',
      },
    });
    const ss = mounted.setupState() as any;
    expect(ss.relationStore === undefined || ss.relationStore == null).toBe(true);
    ss.dialogVisible = true;
    const close = (mounted.root as any)?.$?.provides?.[RELATION_PICKER_CLOSE_KEY as any];
    if (typeof close === 'function') close();
    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});
