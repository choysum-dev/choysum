// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Minimal FE-host repro: virtualize="auto" + tableHeight + one row.
 *
 * Finding (QuickJS FE host, 2026-12-05):
 * - `virtualize="auto"` + finite `tableHeight` hangs even with a plain header
 *   (no SelectionField). Import Review header widgets are not required.
 * - Control: same mount with `virtualize=false` completes quickly (~12s suite).
 *
 * Hang cases are gated off by default (ChoysumTestSkip). Flip
 * `RUN_VIRTUALIZE_AUTO_HANG_REPRO` and run with a short timeout:
 *   go run . test unit web --fe --pattern=virtualizeAuto.repro --timeout=45s
 */

import { h } from 'vue';

import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import ChoySelectionField from '@/web/web/components/field/ChoySelectionField.vue';
import ChoyTableColumn from '@/web/web/components/table/ChoyTableColumn.vue';
import { createUiModelStore } from '@/web/web/stores/uiModelStore';
import ChoyTableHost from './ChoyTableHost.vue';

/** Flip to true locally to re-confirm the FE-host hang (expect timeout). */
const RUN_VIRTUALIZE_AUTO_HANG_REPRO = false;

/** Same budget Import Review uses: mapping header 64 + 5×32 body. */
const REPRO_TABLE_HEIGHT = 64 + 5 * 32;

const hostProps = {
  data: [{ __rowKey: 'r0', Name: 'alpha' }],
  rowKey: '__rowKey',
  rowHeight: 32,
  headerHeight: 64,
  tableHeight: REPRO_TABLE_HEIGHT,
  virtualize: 'auto' as const,
  frameless: true,
  enableSorting: false,
  enableColumnResize: false,
  columnFillMode: 'embed-auto' as const,
};

function skipUnlessHangRepro(): void {
  if (RUN_VIRTUALIZE_AUTO_HANG_REPRO) return;
  const err = new Error('set RUN_VIRTUALIZE_AUTO_HANG_REPRO=true to exercise FE-host hang');
  err.name = 'ChoysumTestSkip';
  throw err;
}

function plainNameColumn() {
  return h(ChoyTableColumn, {
    prop: 'Name',
    dataKey: 'Name',
    colKey: 'Name',
    label: 'Name',
    sortable: false,
    headerInteractive: true,
    width: 140,
    minWidth: 120,
  });
}

describe('ChoyTableHost virtualizeAuto.repro', () => {
  test('plain header + 1 row mounts under auto+tableHeight', async () => {
    skipUnlessHangRepro();
    const mounted = mountApp(ChoyTableHost as any, {
      props: hostProps,
      slots: {
        default: () => plainNameColumn(),
      },
    });
    await flushPromises();
    expect(mounted.q('[data-anchor="choy.internal.table-host"]')).not.toBeNull();
    mounted.unmount();
  });

  test('SelectionField header + 1 row mounts under auto+tableHeight', async () => {
    skipUnlessHangRepro();
    const store = createUiModelStore({
      storeId: 'repro-import-map',
      fields: [
        {
          name: 'Name',
          label: 'Name',
          type: 'selection',
          selection: [
            { value: 'Name', label: 'Name' },
            { value: 'Code', label: 'Code' },
          ],
        },
      ],
      initialValues: { Name: 'Name' },
    });
    const mounted = mountApp(ChoyTableHost as any, {
      props: { ...hostProps, store },
      slots: {
        default: () =>
          h(
            ChoyTableColumn,
            {
              prop: 'Name',
              dataKey: 'Name',
              colKey: 'Name',
              label: 'Name',
              sortable: false,
              headerInteractive: true,
              width: 140,
              minWidth: 120,
            },
            {
              header: () =>
                h(ChoySelectionField as any, {
                  store,
                  prop: 'Name',
                  hideLabel: true,
                  orientation: 'vertical',
                  bufferStrategy: 'live',
                  clearable: true,
                  renderMode: 'inline',
                  class: 'w-full',
                }),
            },
          ),
      },
    });
    await flushPromises();
    expect(mounted.q('[data-anchor="choy.internal.table-host"]')).not.toBeNull();
    mounted.unmount();
  });

  test('control: virtualize=false + tableHeight + 1 row mounts', async () => {
    const mounted = mountApp(ChoyTableHost as any, {
      props: { ...hostProps, virtualize: false },
      slots: {
        default: () => plainNameColumn(),
      },
    });
    await flushPromises();
    expect(mounted.q('[data-anchor="choy.internal.table-host"]')).not.toBeNull();
    mounted.unmount();
  });
});
