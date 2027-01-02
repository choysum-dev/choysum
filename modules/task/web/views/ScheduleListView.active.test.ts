// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * ScheduleListView: IsActive is a read-only column; Activate/Deactivate are selection actions.
 */

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyBooleanField,
  ChoyDatetimeField,
  ChoyListView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ScheduleListView from './ScheduleListView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

test('ScheduleListView renders IsActive as a read-only boolean column', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/task/schedules',
      fullPath: '/task/schedules',
      meta: { model: 'task.Schedule', pageKind: 'collection', viewKind: 'list' },
    },
  });

  const boolProps: Array<Record<string, unknown>> = [];
  stubSfc(ChoyListView as any, {
    name: 'ChoyListView',
    props: ['store', 'searchView', 'actionIds'],
    setup(_: unknown, { slots }: any) {
      return () => h('div', { 'data-stub': 'ChoyListView' }, slots.default?.());
    },
  });
  stubSfc(ChoyTableColumn as any, { name: 'ChoyTableColumn', setup: () => () => null });
  stubSfc(ChoyVarcharField as any, { name: 'ChoyVarcharField', setup: () => () => null });
  stubSfc(ChoyDatetimeField as any, { name: 'ChoyDatetimeField', setup: () => () => null });
  stubSfc(ChoySelectionField as any, { name: 'ChoySelectionField', setup: () => () => null });
  stubSfc(ChoyBooleanField as any, {
    name: 'ChoyBooleanField',
    props: ['store', 'prop', 'widget', 'readonly'],
    setup(props: any) {
      boolProps.push({
        prop: props.prop,
        widget: props.widget,
        readonly: props.readonly,
      });
      return () =>
        h('div', {
          'data-stub': 'ChoyBooleanField',
          'data-prop': props.prop,
          'data-widget': String(props.widget || ''),
        });
    },
  });

  let mounted: { unmount: () => void } | null = null;
  try {
    mounted = mountApp(ScheduleListView as any, {
      props: {
        store: {
          modelName: 'task.Schedule',
          storeId: 'schedule-list-active',
          state: { queryState: {}, result: { rows: [], total: 0 } },
          metadata: { fields: {} },
        },
      },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    const isActive = boolProps.find(p => p.prop === 'IsActive');
    expect(isActive).toBeTruthy();
    expect(isActive?.widget).not.toBe('switch');
  } finally {
    mounted?.unmount();
    restoreSfc(ChoyListView as any);
    restoreSfc(ChoyTableColumn as any);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyDatetimeField as any);
    restoreSfc(ChoySelectionField as any);
    restoreSfc(ChoyBooleanField as any);
  }
});
