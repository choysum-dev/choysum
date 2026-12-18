// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * UserListView: IsActive column matches User Form / Role List Active switch.
 */

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyBooleanField,
  ChoyDatetimeField,
  ChoyImageField,
  ChoyListView,
  ChoyManyToOneIdField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import UserListView from './UserListView.vue';
import UserSearchView from './UserSearchView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

test('UserListView renders IsActive as an editable switch', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/users',
      fullPath: '/auth/users',
      meta: { model: 'auth.User', pageKind: 'collection', viewKind: 'list' },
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
  stubSfc(UserSearchView as any, { name: 'UserSearchView', setup: () => () => null });
  stubSfc(ChoyTableColumn as any, { name: 'ChoyTableColumn', setup: () => () => null });
  stubSfc(ChoyVarcharField as any, { name: 'ChoyVarcharField', setup: () => () => null });
  stubSfc(ChoyDatetimeField as any, { name: 'ChoyDatetimeField', setup: () => () => null });
  stubSfc(ChoyImageField as any, { name: 'ChoyImageField', setup: () => () => null });
  stubSfc(ChoyManyToOneIdField as any, { name: 'ChoyManyToOneIdField', setup: () => () => null });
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
    mounted = mountApp(UserListView as any, {
      props: {
        store: {
          modelName: 'auth.User',
          storeId: 'user-list-active',
          state: { queryState: {}, result: { rows: [], total: 0 } },
          metadata: { fields: {} },
        },
      },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    const isActive = boolProps.find((p) => p.prop === 'IsActive');
    expect(isActive).toBeTruthy();
    expect(isActive?.widget).toBe('switch');
    expect(isActive?.readonly).not.toBe(true);
  } finally {
    mounted?.unmount();
    restoreSfc(ChoyListView as any);
    restoreSfc(UserSearchView as any);
    restoreSfc(ChoyTableColumn as any);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyDatetimeField as any);
    restoreSfc(ChoyImageField as any);
    restoreSfc(ChoyManyToOneIdField as any);
    restoreSfc(ChoyBooleanField as any);
  }
});
