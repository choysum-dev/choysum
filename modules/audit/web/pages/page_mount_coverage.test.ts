// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { mount, flushPromises } from '@choysum/test-utils';
import { buildPageMountGlobal } from '@choysum/page-mount';
import RecordEvent from './RecordEvent.vue';
import RecordEventList from './RecordEventList.vue';
import { auditSettingsAppMenu } from '../menu/menus';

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
