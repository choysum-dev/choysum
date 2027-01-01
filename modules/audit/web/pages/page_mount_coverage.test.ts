// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { mount, flushPromises } from '@choysum/test-utils';
import { buildPageMountGlobal } from '@choysum/page-mount';
import { ChoyPage } from '@/web';
import { mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import RecordEvent from './RecordEvent.vue';
import RecordEventList from './RecordEventList.vue';
import RecordEventListView from '../views/RecordEventListView.vue';
import { auditSettingsAppMenu } from '../menu/menus';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const pages: Array<[string, any, string]> = [
  ['RecordEventList', RecordEventList, '/audit/record-events'],
  ['RecordEvent', RecordEvent, '/audit/record-events/1'],
];

test('audit page mount: RecordEvent list and detail mount under choysumMount', async () => {
  const failures: string[] = [];
  for (const [name, Comp, path] of pages) {
    let wrapper: ReturnType<typeof mount> | null = null;
    try {
      wrapper = mount(Comp as any, {
        global: buildPageMountGlobal({ route: { path, fullPath: path } }),
      });
      await flushPromises();
      const ok =
        wrapper.find('[data-anchor="choy.page"]').exists() ||
        wrapper.find('[data-testid="fe-stub-choy-page"]').exists() ||
        wrapper.find('[data-testid="fe-stub-child-view"]').exists();
      if (!ok) failures.push(name);
    } catch (error) {
      failures.push(`${name}: ${(error as Error).message || String(error)}`);
    } finally {
      wrapper?.unmount();
    }
  }
  expect(failures).toEqual([]);
});

test('RecordEventList.vue uses a stable RecordEvent_List storeId', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/audit/record-events', fullPath: '/audit/record-events?page=2', params: {}, meta: {} },
  });
  let storeId = '';
  stubSfc(ChoyPage as any, {
    name: 'ChoyPage',
    props: ['store'],
    setup(props: { store?: { storeId?: string; $id?: string } }) {
      storeId = String(props.store?.storeId || props.store?.$id || '');
      return () => h('div', { 'data-testid': 'fe-stub-choy-page' });
    },
  } as any);
  stubSfc(RecordEventListView as any, {
    name: 'RecordEventListViewStub',
    setup: () => () => h('div', { 'data-stub': 'RecordEventListView' }),
  } as any);
  const mounted = mountApp(RecordEventList as any, {
    plugins: [pinia, router as any],
  });
  try {
    await flushPromises();
    expect(storeId).toBe('RecordEvent_List');
  } finally {
    mounted.unmount();
    restoreSfc(ChoyPage as any);
    restoreSfc(RecordEventListView as any);
  }
});

test('audit Settings menu Record Events path', () => {
  expect(auditSettingsAppMenu.children?.some(child => child.path === '/audit/record-events')).toBe(
    true,
  );
  expect(auditSettingsAppMenu.children?.some(child => child.path === '/web/property-definitions/audit')).toBe(
    true,
  );
  expect(auditSettingsAppMenu.children?.some(child => child.path === '/web/field-defaults/audit')).toBe(
    true,
  );
});
