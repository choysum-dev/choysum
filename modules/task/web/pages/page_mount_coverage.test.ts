// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { mount, flushPromises } from '@choysum/test-utils';
import { buildPageMountGlobal } from '@choysum/page-mount';
import { ChoyPage } from '@/web';
import { mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import Schedule from './Schedule.vue';
import ScheduleList from './ScheduleList.vue';
import Job from './Job.vue';
import JobList from './JobList.vue';
import DataTransferJob from './DataTransferJob.vue';
import DataTransferJobList from './DataTransferJobList.vue';
import JobListView from '../views/JobListView.vue';
import ScheduleListView from '../views/ScheduleListView.vue';
import DataTransferJobListView from '../views/DataTransferJobListView.vue';
import { taskSettingsAppMenu } from '../menu/menus';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const pages: Array<[string, any, string]> = [
  ['ScheduleList', ScheduleList, '/task/schedules'],
  ['Schedule', Schedule, '/task/schedules/1'],
  ['JobList', JobList, '/task/jobs'],
  ['Job', Job, '/task/jobs/1'],
  ['DataTransferJobList', DataTransferJobList, '/task/data-transfer-jobs'],
  ['DataTransferJob', DataTransferJob, '/task/data-transfer-jobs/1'],
];

test('task page mount: ledger list and detail pages mount under choysumMount', async () => {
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

test('task collection lists use stable Model_List storeIds', async () => {
  const cases: Array<[any, any, string, string]> = [
    [JobList, JobListView, '/task/jobs?page=2', 'Job_List'],
    [ScheduleList, ScheduleListView, '/task/schedules?page=2', 'Schedule_List'],
    [DataTransferJobList, DataTransferJobListView, '/task/data-transfer-jobs?page=2', 'DataTransferJob_List'],
  ];
  for (const [Comp, View, fullPath, expected] of cases) {
    const pinia = createPinia();
    setActivePinia(pinia);
    const { router } = createFeStubRouter({
      route: { path: fullPath.split('?')[0], fullPath, params: {}, meta: {} },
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
    stubSfc(View as any, {
      name: 'ListViewStub',
      setup: () => () => h('div', { 'data-stub': 'ListView' }),
    } as any);
    const mounted = mountApp(Comp, {
      plugins: [pinia, router as any],
    });
    try {
      await flushPromises();
      expect(storeId).toBe(expected);
    } finally {
      mounted.unmount();
      restoreSfc(ChoyPage as any);
      restoreSfc(View as any);
    }
  }
});

test('task Settings menu ledger paths', () => {
  expect(taskSettingsAppMenu.children?.some(child => child.path === '/task/jobs')).toBe(true);
  expect(taskSettingsAppMenu.children?.some(child => child.path === '/task/schedules')).toBe(true);
});
