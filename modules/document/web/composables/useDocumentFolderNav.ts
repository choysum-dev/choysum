// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, getCurrentInstance, onActivated, ref, unref, watch, type MaybeRef, type Ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { condition, type QueryCondition } from '@/core/service/api/query';
import { normalizeChoyViewRoutePath } from '@/web/web/composables/useChoyViewRouteSwitch';

type FolderTreeExpose = {
  collectSubtreeIds?: (id: string) => Promise<string[]>;
  hasKey?: (id: string) => Promise<boolean>;
};

export type DocumentFolderNavOptions = {
  /** When false, the list ignores and clears `query.folder`. */
  enabled?: MaybeRef<boolean>;
};

function navEnabled(enabled?: MaybeRef<boolean>): boolean {
  return enabled == null ? true : Boolean(unref(enabled));
}

/** Shared folder nav state for the Documents list. */
export function useDocumentFolderNav(
  treeRef: Ref<FolderTreeExpose | null>,
  options?: DocumentFolderNavOptions,
) {
  const route = useRoute();
  const router = useRouter();
  const ownerPath = normalizeChoyViewRoutePath(String(route.path || ''));
  const queryFolder = route.query.folder;
  const selectedKey = ref(
    navEnabled(options?.enabled)
      ? String((Array.isArray(queryFolder) ? queryFolder[0] : queryFolder) || 'all')
      : 'all',
  );
  const subtreeIds = ref<string[]>([]);
  const subtreeOwnerKey = ref('all');
  let subtreeSeq = 0;

  const forcedCondition = computed((): QueryCondition<any> | undefined => {
    if (!navEnabled(options?.enabled)) return undefined;
    const key = String(selectedKey.value || '').trim();
    if (!key || key === 'all') return undefined;
    const ids =
      subtreeOwnerKey.value === key && subtreeIds.value.length ? subtreeIds.value : [key];
    return condition({ And: [['FolderId', 'in', ids]] });
  });

  function isOwnerRoute(): boolean {
    return normalizeChoyViewRoutePath(String(route.path || '')) === ownerPath;
  }

  function isNavActive(): boolean {
    return isOwnerRoute() && navEnabled(options?.enabled);
  }

  function queryFolderId(): string {
    const raw = route.query.folder;
    return String((Array.isArray(raw) ? raw[0] : raw) || '').trim();
  }

  function selectedKeyFromQuery(): string {
    return queryFolderId() || 'all';
  }

  function currentSelectedKey(): string {
    return String(selectedKey.value || '').trim();
  }

  function applySubtree(key: string, ids: string[], token: number): void {
    if (token !== subtreeSeq) return;
    if (currentSelectedKey() !== key) return;
    subtreeIds.value = ids;
    subtreeOwnerKey.value = key;
  }

  async function refreshSubtree(key: string): Promise<void> {
    const token = ++subtreeSeq;
    if (!key || key === 'all') {
      subtreeIds.value = [];
      subtreeOwnerKey.value = 'all';
      return;
    }
    const tree = treeRef.value;
    if (!tree) {
      applySubtree(key, [key], token);
      return;
    }
    if (typeof tree.hasKey === 'function') {
      try {
        const exists = await tree.hasKey(key);
        if (token !== subtreeSeq) return;
        if (currentSelectedKey() !== key) return;
        if (!exists) {
          subtreeIds.value = [];
          subtreeOwnerKey.value = 'all';
          selectedKey.value = 'all';
          return;
        }
      } catch {
        /* Keep the query key and try subtree collection. */
      }
    }
    if (token !== subtreeSeq) return;
    const collect = tree.collectSubtreeIds;
    if (typeof collect !== 'function') {
      applySubtree(key, [key], token);
      return;
    }
    try {
      const ids = await collect(key);
      applySubtree(key, ids.length ? ids : [key], token);
    } catch {
      if (subtreeOwnerKey.value === key && subtreeIds.value.length) {
        applySubtree(key, subtreeIds.value, token);
        return;
      }
      applySubtree(key, [key], token);
    }
  }

  function onSelect(_data: unknown, info: { key: string; subtreeIds: string[] }): void {
    if (!isNavActive()) return;
    const key = String(info?.key || '').trim();
    if (!key || key !== currentSelectedKey()) return;
    const token = ++subtreeSeq;
    applySubtree(key, Array.isArray(info?.subtreeIds) ? info.subtreeIds : [], token);
  }

  function clearFolderQuery(): void {
    if (!isOwnerRoute()) return;
    if (!queryFolderId()) return;
    const next = { ...(route.query as Record<string, unknown>) };
    delete next.folder;
    void router.replace({ path: route.path, query: next as any });
  }

  function syncFolderQuery(id: string): void {
    if (!isNavActive()) return;
    const want = !id || id === 'all' ? '' : id;
    if (queryFolderId() === want) return;
    const next = { ...(route.query as Record<string, unknown>) };
    if (!want) delete next.folder;
    else next.folder = want;
    void router.replace({ path: route.path, query: next as any });
  }

  function adoptQueryFolder(): void {
    if (!isOwnerRoute()) return;
    if (!navEnabled(options?.enabled)) {
      if (String(selectedKey.value || '') !== 'all') selectedKey.value = 'all';
      clearFolderQuery();
      return;
    }
    const next = selectedKeyFromQuery();
    if (String(selectedKey.value || '') !== next) {
      selectedKey.value = next;
    }
  }

  watch(
    [selectedKey, () => treeRef.value, () => navEnabled(options?.enabled)],
    ([key]) => {
      if (!isOwnerRoute()) return;
      if (!navEnabled(options?.enabled)) {
        if (String(selectedKey.value || '') !== 'all') selectedKey.value = 'all';
        subtreeIds.value = [];
        subtreeOwnerKey.value = 'all';
        clearFolderQuery();
        return;
      }
      const id = String(key || '').trim();
      syncFolderQuery(id);
      void refreshSubtree(id || 'all');
    },
    { immediate: true },
  );

  watch(
    () => [route.path, queryFolderId()] as const,
    () => {
      adoptQueryFolder();
    },
  );

  if (getCurrentInstance()) {
    onActivated(() => {
      adoptQueryFolder();
    });
  }

  return {
    selectedKey,
    forcedCondition,
    onSelect,
    refreshSubtree: () => refreshSubtree(String(selectedKey.value || '').trim() || 'all'),
  };
}
