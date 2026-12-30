// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent } from 'vue';
import { mountApp } from '@/web/web/__tests__/mountApp';
import { useDocumentFolderExpand } from './useDocumentFolderExpand';

function mountExpand() {
  const Host = defineComponent({
    setup() {
      return useDocumentFolderExpand();
    },
    template: '<div>{{ defaultExpandedKeys.join(",") }}</div>',
  });
  return mountApp(Host);
}

describe('document folder expand state', () => {
  test('starts collapsed so a fresh visit only reveals the selected path', () => {
    const mounted = mountExpand();
    const ss = mounted.setupState() as { defaultExpandedKeys: string[] };
    expect(ss.defaultExpandedKeys).toEqual([]);
    mounted.unmount();
  });

  test('keeps expand keys for the current page instance and drops blanks', () => {
    const mounted = mountExpand();
    const ss = mounted.setupState() as {
      defaultExpandedKeys: string[];
      onExpandChange: (keys: string[]) => void;
    };
    ss.onExpandChange(['folder-a', '', 'folder-b']);
    expect(ss.defaultExpandedKeys).toEqual(['folder-a', 'folder-b']);
    mounted.unmount();
  });
});
