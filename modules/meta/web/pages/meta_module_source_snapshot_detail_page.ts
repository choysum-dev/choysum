// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { shallowRef, type Ref } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import type { ModelStore } from '@/web/web/stores/modelStore';

export type MetaModuleSourceSnapshotDetailPageDeps = {
  scopeManager: unknown;
  createStore?: typeof createModelStore;
};

/**
 * Settings → meta Source Snapshots detail: fixed meta.MetaModuleSourceSnapshot store (display-only Form).
 */
export function useMetaModuleSourceSnapshotDetailPage(deps: MetaModuleSourceSnapshotDetailPageDeps): {
  metaModuleSourceSnapshotStore: Ref<ModelStore<any> | null>;
} {
  const createStore = deps.createStore ?? createModelStore;
  const metaModuleSourceSnapshotStore = shallowRef<ModelStore<any> | null>(
    createStore('meta.MetaModuleSourceSnapshot', {
      storeId: 'MetaModuleSourceSnapshot_meta_admin',
      scopeManager: deps.scopeManager,
    }) as ModelStore<any>
  );
  return { metaModuleSourceSnapshotStore };
}
