// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { mount, flushPromises } from '@choysum/test-utils';
import { ChoyPage } from '@/web';
import { mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import PartnerList from './PartnerList.vue';
import PartnerListView from '../views/PartnerListView.vue';
import { buildPageMountGlobal } from '@choysum/page-mount';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

function readStoreId(store: { storeId?: string; $id?: string } | undefined): string {
  return String(store?.storeId || store?.$id || '');
}

test('PartnerList.vue mounts under choysumMount and runs script setup', async () => {
  const wrapper = mount(PartnerList as any, {
    global: buildPageMountGlobal({
      route: { path: '/partner/partners', fullPath: '/partner/partners' },
    }),
  });
  await flushPromises();
  expect(
    wrapper.find('[data-anchor="choy.page"]').exists() ||
      wrapper.find('[data-testid="fe-stub-choy-page"]').exists() ||
      wrapper.find('[data-testid="fe-stub-child-view"]').exists(),
  ).toBe(true);
  wrapper.unmount();
});

test('PartnerList.vue uses a stable Partner_List storeId', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/partner/partners', fullPath: '/partner/partners?page=2', params: {}, meta: {} },
  });
  let storeId = '';
  stubSfc(ChoyPage as any, {
    name: 'ChoyPage',
    props: ['store'],
    setup(props: { store?: { storeId?: string; $id?: string } }) {
      storeId = readStoreId(props.store);
      return () => h('div', { 'data-testid': 'fe-stub-choy-page' });
    },
  } as any);
  stubSfc(PartnerListView as any, {
    name: 'PartnerListViewStub',
    setup: () => () => h('div', { 'data-stub': 'PartnerListView' }),
  } as any);
  const mounted = mountApp(PartnerList as any, {
    plugins: [pinia, router as any],
  });
  try {
    await flushPromises();
    expect(storeId).toBe('Partner_List');
  } finally {
    mounted.unmount();
    restoreSfc(ChoyPage as any);
    restoreSfc(PartnerListView as any);
  }
});
