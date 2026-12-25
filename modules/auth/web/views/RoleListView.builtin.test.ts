// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * RoleListView: IsBuiltIn (Built-in) is read-only, matching Role Form chrome.
 */

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyBooleanField,
  ChoyListView,
  ChoySearchView,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import RoleListView from './RoleListView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

test('RoleListView renders IsBuiltIn as readonly Built-in checkbox; omits Description/CreatedAt', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/roles',
      fullPath: '/auth/roles',
      meta: { model: 'auth.Role', pageKind: 'collection', viewKind: 'list' },
    },
  });

  const boolProps: Array<Record<string, unknown>> = [];
  const varcharProps: string[] = [];
  stubSfc(ChoyListView as any, {
    name: 'ChoyListView',
    props: ['store', 'searchView', 'actionIds'],
    setup(_: unknown, { slots }: any) {
      return () => h('div', { 'data-stub': 'ChoyListView' }, slots.default?.());
    },
  });
  stubSfc(ChoySearchView as any, { name: 'ChoySearchView', setup: () => () => null });
  stubSfc(ChoyTableColumn as any, { name: 'ChoyTableColumn', setup: () => () => null });
  stubSfc(ChoyVarcharField as any, {
    name: 'ChoyVarcharField',
    props: ['store', 'prop'],
    setup(props: any) {
      varcharProps.push(String(props.prop || ''));
      return () => h('div', { 'data-stub': 'ChoyVarcharField', 'data-prop': props.prop });
    },
  });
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
          'data-readonly': String(props.readonly === true),
          'data-widget': String(props.widget || ''),
        });
    },
  });

  let mounted: { unmount: () => void } | null = null;
  try {
    mounted = mountApp(RoleListView as any, {
      props: {
        store: {
          modelName: 'auth.Role',
          storeId: 'role-list-builtin',
          state: { queryState: {}, result: { rows: [], total: 0 } },
          metadata: { fields: {} },
        },
      },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    const isSystem = boolProps.find((p) => p.prop === 'IsBuiltIn');
    expect(isSystem).toBeTruthy();
    expect(isSystem?.readonly).toBe(true);
    expect(isSystem?.widget).toBe('checkbox');

    const isActive = boolProps.find((p) => p.prop === 'IsActive');
    expect(isActive?.readonly).not.toBe(true);
    expect(isActive?.widget).toBe('switch');

    expect(varcharProps).toEqual(['Name', 'Code']);
    expect(varcharProps).not.toContain('Description');
  } finally {
    mounted?.unmount();
    restoreSfc(ChoyListView as any);
    restoreSfc(ChoySearchView as any);
    restoreSfc(ChoyTableColumn as any);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyBooleanField as any);
  }
});