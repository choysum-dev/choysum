// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { mountApp, restoreSfc, stubSfc, type MountAppResult } from '@/web/web/__tests__/mountApp';
import { ChoyTableColumn, ChoyTableHost } from '@/web';
import GrantRelationList from './GrantRelationList.vue';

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
