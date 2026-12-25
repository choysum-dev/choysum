// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { ChoyListView, ChoyModelTree } from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import SandboxRecordListView from './SandboxRecordListView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

test('SandboxRecordListView hosts the category tree in the ListView nav slot', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/sandbox/records',
      fullPath: '/sandbox/records',
      meta: { viewKind: 'list', model: 'sandbox.SandboxRecord', pageKind: 'collection' },
    },
  });

  stubSfc(ChoyListView as any, {
    name: 'ChoyListView',
    setup(_: unknown, { slots }: any) {
      return () => h('div', { 'data-testid': 'list-stub' }, slots.nav?.());
    },
  });
  stubSfc(ChoyModelTree as any, {
    name: 'ChoyModelTree',
    props: ['model', 'parentField', 'showAll'],
    setup(props: any) {
      return () =>
        h('div', {
          'data-testid': 'sandbox-category-tree',
          'data-model': props.model,
          'data-parent-field': props.parentField,
        });
    },
  });

  const mounted = mountApp(SandboxRecordListView as any, {
    props: { store: { $id: 'sandbox-list-nav', records: {}, state: {} } },
    plugins: [pinia, router as any],
  });
  try {
    await flushPromises();
    const tree = mounted.q('[data-testid=sandbox-category-tree]');
    expect(tree).not.toBeNull();
    expect(tree?.getAttribute('data-model')).toBe('sandbox.SandboxCategory');
    expect(tree?.getAttribute('data-parent-field')).toBe('ParentId');
  } finally {
    mounted.unmount();
    restoreSfc(ChoyListView as any);
    restoreSfc(ChoyModelTree as any);
  }
});
