// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h, reactive, ref } from 'vue';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ExportPanel from './ExportPanel.vue';
import RecordExportShell from './RecordExportShell.vue';

describe('RecordExportShell', () => {
  let lastPanelProps: Record<string, unknown>;

  beforeEach(() => {
    lastPanelProps = {};
    stubSfc(ExportPanel as any, {
      name: 'ExportPanel',
      inheritAttrs: false,
      props: {
        model: { type: String, required: true },
        modelValue: { type: Boolean, default: false },
        companyId: { type: String, default: undefined },
        ids: { type: Array, default: () => [] },
        domain: { type: String, default: '' },
        defaultFields: { type: Array, default: () => [] },
      },
      emits: ['update:modelValue'],
      setup(props: any) {
        lastPanelProps = props;
        return () =>
          h('div', {
            'data-testid': 'export-panel-stub',
            'data-ids': JSON.stringify(props.ids ?? []),
          });
      },
    });
  });

  afterEach(() => {
    restoreSfc(ExportPanel as any);
  });

  test('passes live scope from store getters and list selection', async () => {
    const store = reactive({
      storeId: 'partner.Partner:list',
      state: { result: { total: 4 } },
    });
    const listRef = { selectedItems: ref([{ Id: 'a' }, { Id: 'b' }]) };
    const m = mountApp(RecordExportShell as any, {
      props: {
        model: 'partner.Partner',
        store,
        listRef,
        open: true,
        companyId: ' cmp-1 ',
      },
    });
    await flushPromises();
    expect(m.q('[data-testid=export-panel-stub]')).toBeTruthy();
    expect(JSON.parse(m.q('[data-testid=export-panel-stub]')!.getAttribute('data-ids') || '[]')).toEqual([
      'a',
      'b',
    ]);
    expect(lastPanelProps.companyId).toBe('cmp-1');

    store.state = { result: { total: 9 } };
    listRef.selectedItems.value = [{ Id: 'z' }];
    await flushPromises();
    expect(JSON.parse(m.q('[data-testid=export-panel-stub]')!.getAttribute('data-ids') || '[]')).toEqual(['z']);
    m.unmount();
  });
});