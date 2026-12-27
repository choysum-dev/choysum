// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, getCurrentInstance, onActivated, ref, watch, type Ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { condition, type QueryCondition } from '@/core/service/api/query';
import { normalizeChoyViewRoutePath } from '@/web/web/composables/useChoyViewRouteSwitch';

type FolderTreeExpose = {
  collectSubtreeIds?: (id: string) => Promise<string[]>;
  hasKey?: (id: string) => Promise<boolean>;
};

/** Shared folder nav state for the Documents list. */
export function useDocumentFolderNav(treeRef: Ref<FolderTreeExpose | null>) {
  const route = useRoute();
  const router = useRouter();
  const ownerPath = normalizeChoyViewRoutePath(String(route.path || ''));
  const queryFolder = route.query.folder;
  const selectedKey = ref(
    String((Array.isArray(queryFolder) ? queryFolder[0] : queryFolder) || 'all'),
  );
  const subtreeIds = ref<string[]>([]);

  const forcedCondition = computed((): QueryCondition<any> | undefined => {
    const key = String(selectedKey.value || '').trim();
    if (!key || key === 'all') return undefined;
    const ids = subtreeIds.value.length ? subtreeIds.value : [key];
    return condition({ And: [['FolderId', 'in', ids]] });
  });

  function isOwnerRoute(): boolean {
    return normalizeChoyViewRoutePath(String(route.path || '')) === ownerPath;
  }

  function queryFolderId(): string {
    const raw = route.query.folder;
    return String((Array.isArray(raw) ? raw[0] : raw) || '').trim();
  }

  function selectedKeyFromQuery(): string {
    return queryFolderId() || 'all';
  }

  async function refreshSubtree(key: string): Promise<void> {
    if (!key || key === 'all') {
      subtreeIds.value = [];
      return;
    }
    const tree = treeRef.value;
    if (!tree) {
      subtreeIds.value = [key];
      return;
    }
    if (typeof tree.hasKey === 'function') {
      try {
        const exists = await tree.hasKey(key);
        if (String(selectedKey.value || '').trim() !== key) return;
        if (!exists) {
          selectedKey.value = 'all';
          return;
        }
      } catch {
        /* Keep the query key and try subtree collection. */
      }
    }
    const collect = tree.collectSubtreeIds;
    if (typeof collect !== 'function') {
      subtreeIds.value = [key];
      return;
    }
    try {
      const ids = await collect(key);
      if (String(selectedKey.value || '').trim() !== key) return;
      subtreeIds.value = ids.length ? ids : [key];
    } catch {
      subtreeIds.value = [key];
    }
  }

  function onSelect(_data: unknown, info: { key: string; subtreeIds: string[] }): void {
    subtreeIds.value = Array.isArray(info?.subtreeIds) ? info.subtreeIds : [];
  }

  function syncFolderQuery(id: string): void {
    if (!isOwnerRoute()) return;
    const want = !id || id === 'all' ? '' : id;
    if (queryFolderId() === want) return;
    const next = { ...(route.query as Record<string, unknown>) };
    if (!want) delete next.folder;
    else next.folder = want;
    void router.replace({ path: route.path, query: next as any });
  }

  function adoptQueryFolder(): void {
    if (!isOwnerRoute()) return;
    const next = selectedKeyFromQuery();
    if (String(selectedKey.value || '') !== next) {
      selectedKey.value = next;
    }
  }

  watch(
    [selectedKey, () => treeRef.value],
    ([key]) => {
      if (!isOwnerRoute()) return;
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

  return { selectedKey, forcedCondition, onSelect };
}
