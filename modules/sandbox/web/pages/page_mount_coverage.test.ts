// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { mount, flushPromises } from '@choysum/test-utils';
import { buildPageMountGlobal } from '@choysum/page-mount';
import SandboxRecord from './SandboxRecord.vue';
import SandboxRecordList from './SandboxRecordList.vue';
import SandboxRecordKanban from './SandboxRecordKanban.vue';
import SandboxRecordChart from './SandboxRecordChart.vue';
import SandboxTag from './SandboxTag.vue';
import SandboxTagList from './SandboxTagList.vue';
import SandboxCategory from './SandboxCategory.vue';
import SandboxCategoryList from './SandboxCategoryList.vue';
import { sandboxMenus, sandboxSettingsAppMenu } from '../menu/menus';

const pages: Array<[string, any, string]> = [
  ['SandboxRecordList', SandboxRecordList, '/sandbox/records'],
  ['SandboxRecordKanban', SandboxRecordKanban, '/sandbox/records/kanban'],
  ['SandboxRecordChart', SandboxRecordChart, '/sandbox/records/chart'],
  ['SandboxRecord', SandboxRecord, '/sandbox/records/1'],
  ['SandboxTagList', SandboxTagList, '/sandbox/tags'],
  ['SandboxTag', SandboxTag, '/sandbox/tags/new'],
  ['SandboxCategoryList', SandboxCategoryList, '/sandbox/categories'],
  ['SandboxCategory', SandboxCategory, '/sandbox/categories/new'],
];

test('sandbox page mount: every ChoyPage host mounts under choysumMount', async () => {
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

test('sandbox menus: root declares an icon and leaves stay text-only', () => {
  expect(sandboxMenus.length).toBeGreaterThan(0);
  expect(sandboxMenus[0]!.icon).toBeTruthy();
  expect(sandboxMenus[0]!.children?.every(child => child.icon == null)).toBe(true);
  expect(sandboxMenus[0]!.children?.some(child => child.id === 'sandbox.menu.configuration')).toBe(
    false
  );
  expect(sandboxMenus[0]!.children?.some(child => child.id === 'sandbox.menu.tags' && child.path === '/sandbox/tags')).toBe(
    true
  );
  expect(
    sandboxMenus[0]!.children?.some(child => child.id === 'sandbox.menu.categories' && child.path === '/sandbox/categories')
  ).toBe(true);
});

test('sandbox Settings menu links Property Definitions to the shared web path', () => {
  expect(
    sandboxSettingsAppMenu.children?.some(
      child => child.path === '/web/property-definitions/sandbox'
    )
  ).toBe(true);
});

test('sandbox Settings menu links Field Defaults to the shared web path', () => {
  expect(
    sandboxSettingsAppMenu.children?.some(child => child.path === '/web/field-defaults/sandbox')
  ).toBe(true);
});

test('sandbox Settings menu links Parameters and Settings dual views', () => {
  expect(
    sandboxSettingsAppMenu.children?.some(child => child.path === '/web/app-settings/sandbox')
  ).toBe(true);
  expect(
    sandboxSettingsAppMenu.children?.some(child => child.path === '/sandbox/settings')
  ).toBe(true);
});
