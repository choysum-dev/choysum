// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { mount, flushPromises } from '@choysum/test-utils';
import { buildPageMountGlobal } from '@choysum/page-mount';
import Schedule from './Schedule.vue';
import ScheduleList from './ScheduleList.vue';
import Job from './Job.vue';
import JobList from './JobList.vue';
import DataTransferJob from './DataTransferJob.vue';
import DataTransferJobList from './DataTransferJobList.vue';
import { taskSettingsAppMenu } from '../menu/menus';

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

test('task Settings menu ledger paths', () => {
  expect(taskSettingsAppMenu.children?.some(child => child.path === '/task/jobs')).toBe(true);
  expect(taskSettingsAppMenu.children?.some(child => child.path === '/task/schedules')).toBe(true);
});
