// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { mount, flushPromises } from '@choysum/test-utils';
import { buildPageMountGlobal } from '@choysum/page-mount';
import FieldChange from './FieldChange.vue';
import FieldChangeList from './FieldChangeList.vue';
import { auditSettingsAppMenu } from '../menu/menus';

const pages: Array<[string, any, string]> = [
  ['FieldChangeList', FieldChangeList, '/audit/field-changes'],
  ['FieldChange', FieldChange, '/audit/field-changes/1'],
];

test('audit page mount: FieldChange list and detail mount under choysumMount', async () => {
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

test('audit Settings menu Field Changes path', () => {
  expect(auditSettingsAppMenu.children?.some(child => child.path === '/audit/field-changes')).toBe(
    true,
  );
});
