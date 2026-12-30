// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, ref } from 'vue';

/**
 * Keep Documents folder-tree expand keys for the current page instance.
 * A fresh visit starts collapsed; the selected folder path is revealed by the tree.
 */
export function useDocumentFolderExpand() {
  const expandedKeys = ref<string[]>([]);
  const defaultExpandedKeys = computed(() => expandedKeys.value);

  function onExpandChange(keys: string[]): void {
    expandedKeys.value = Array.isArray(keys)
      ? keys.map(key => String(key || '').trim()).filter(Boolean)
      : [];
  }

  return { defaultExpandedKeys, onExpandChange };
}
