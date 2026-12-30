// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, shallowRef, type Ref } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';

const { _t: defaultTranslate } = createTranslate('meta', {
  scope: 'web/pages/MetaModuleSourceSnapshotList',
});

export type MetaModuleSourceSnapshotListPageDeps = {
  scopeManager: unknown;
  createStore?: typeof createModelStore;
  translate?: (msgid: string, ...args: unknown[]) => string;
};

/**
 * Settings → meta Source Snapshots list: fixed meta.MetaModuleSourceSnapshot store.
 * Read-only ledger for per-source availability; catalog sync owns writes.
 */
export function useMetaModuleSourceSnapshotListPage(deps: MetaModuleSourceSnapshotListPageDeps): {
  pageTitle: Ref<string>;
  metaModuleSourceSnapshotStore: Ref<ModelStore<any> | null>;
} {
  const createStore = deps.createStore ?? createModelStore;
  const pageTitle = computed(() => {
    if (deps.translate) return deps.translate('Source Snapshots');
    return String(defaultTranslate('Source Snapshots'));
  });
  const metaModuleSourceSnapshotStore = shallowRef<ModelStore<any> | null>(
    createStore('meta.MetaModuleSourceSnapshot', {
      storeId: 'MetaModuleSourceSnapshot_meta_admin',
      scopeManager: deps.scopeManager,
    }) as ModelStore<any>
  );

  return { pageTitle, metaModuleSourceSnapshotStore };
}
