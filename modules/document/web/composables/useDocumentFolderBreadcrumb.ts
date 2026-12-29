// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getCurrentInstance, nextTick, onActivated, unref, watch, type MaybeRef, type Ref } from 'vue';
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { useBreadcrumbStore } from '@/web/web/stores/breadcrumbStore';
import { normalizeChoyViewRoutePath } from '@/web/web/composables/useChoyViewRouteSwitch';
import { createTranslate } from '@/web/web/i18n';
import { useAuthStore } from '@/auth/web/stores/auth';

const { _lt } = createTranslate('document', { scope: 'web/composables/useDocumentFolderBreadcrumb' });

export type DocumentFolderCrumb = { id: string; name: string };

type FolderRow = {
  Id?: string;
  Name?: string;
  ParentId?: string | { Id?: string } | null;
};

const folderCache = new Map<string, FolderRow>();

function activeCompanyId(): string {
  try {
    const meta = ((useAuthStore().identity as any)?.metadata ?? {}) as { activeCompanyId?: string };
    return String(meta.activeCompanyId ?? '').trim();
  } catch {
    return '';
  }
}

function folderCacheKey(id: string): string {
  return `${activeCompanyId()}::${id}`;
}

/** Drop cached folder names and parents after folder writes or company switches. */
export function clearDocumentFolderCache(): void {
  folderCache.clear();
}

function refId(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (typeof value === 'object') return String((value as { Id?: unknown }).Id ?? '').trim();
  return '';
}

async function browseFolder(id: string): Promise<FolderRow | undefined> {
  const key = folderCacheKey(id);
  const cached = folderCache.get(key);
  if (cached) return cached;
  try {
    const store = createModelStore('document.Folder');
    const row = (await store.Browse(id, ['Id', 'Name', 'ParentId'] as any)) as FolderRow | undefined;
    if (row) folderCache.set(key, row);
    return row;
  } catch {
    return undefined;
  }
}

/** Walk ParentId from the selected folder up to the library root. */
export async function loadDocumentFolderTrail(id: string): Promise<DocumentFolderCrumb[]> {
  const trail: DocumentFolderCrumb[] = [];
  const seen = new Set<string>();
  let current = String(id || '').trim();
  while (current && current !== 'all' && !seen.has(current)) {
    seen.add(current);
    const row = await browseFolder(current);
    const name = String(row?.Name || '').trim() || current;
    trail.unshift({ id: current, name });
    current = refId(row?.ParentId);
  }
  return trail;
}

function breadcrumbStackKey(): string {
  try {
    return useBreadcrumbStore()
      .breadcrumbStack.map(item => `${item.kind}:${item.path}:${item.title}`)
      .join('|');
  } catch {
    return '';
  }
}

function truncateToMenuLeaf(): void {
  const crumbs = useBreadcrumbStore();
  const stack = crumbs.breadcrumbStack;
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const item = stack[i];
    if (item?.kind !== 'menu' || !item.path) continue;
    crumbs.pushBreadcrumb((item.titleText as any) || item.title, item.path);
    return;
  }
}

function folderListPath(listPath: string, folderId: string): string {
  return `${listPath}?folder=${encodeURIComponent(folderId)}`;
}

/** Replace page crumbs with the folder ancestor chain. */
export function pushDocumentFolderTrail(
  trail: DocumentFolderCrumb[],
  opts: { listPath: string; currentPath: string },
): void {
  truncateToMenuLeaf();
  const crumbs = useBreadcrumbStore();
  trail.forEach((node, index) => {
    const isLast = index === trail.length - 1;
    crumbs.pushBreadcrumb(node.name, isLast ? opts.currentPath : folderListPath(opts.listPath, node.id));
  });
}

export type DocumentFolderBreadcrumbOptions = {
  /** When false, leave the menu leaf trail unchanged. */
  enabled?: MaybeRef<boolean>;
};

function breadcrumbEnabled(enabled?: MaybeRef<boolean>): boolean {
  return enabled == null ? true : Boolean(unref(enabled));
}

/** Keep the Documents trail in sync with the selected folder query. */
export function useDocumentFolderBreadcrumb(
  selectedKey: Ref<string>,
  options?: DocumentFolderBreadcrumbOptions,
) {
  const route = useRoute();
  const ownerPath = normalizeChoyViewRoutePath(String(route.path || ''));
  let seq = 0;

  function isOwnerRoute(): boolean {
    return normalizeChoyViewRoutePath(String(route.path || '')) === ownerPath;
  }

  async function sync(): Promise<void> {
    const token = ++seq;
    await nextTick();
    if (token !== seq) return;
    if (!isOwnerRoute() || !breadcrumbEnabled(options?.enabled)) return;
    const id = String(selectedKey.value || '').trim();
    if (!id || id === 'all') return;
    const trail = await loadDocumentFolderTrail(id);
    if (token !== seq) return;
    if (!isOwnerRoute() || !breadcrumbEnabled(options?.enabled)) return;
    try {
      const crumbs = useBreadcrumbStore();
      const pages = crumbs.breadcrumbStack.filter(item => item.kind === 'page');
      const tip = pages[pages.length - 1];
      const last = trail[trail.length - 1];
      if (
        last &&
        tip?.path === route.fullPath &&
        pages.length === trail.length &&
        trail.every((node, index) => pages[index]?.title === node.name)
      ) {
        return;
      }
      pushDocumentFolderTrail(trail, {
        listPath: String(route.path || ownerPath),
        currentPath: route.fullPath,
      });
    } catch {
      /* Pinia / breadcrumb store may be absent in isolated mounts. */
    }
  }

  watch(
    [selectedKey, () => route.fullPath, breadcrumbStackKey, () => breadcrumbEnabled(options?.enabled)],
    () => {
      void sync();
    },
    { immediate: true },
  );

  watch(activeCompanyId, () => {
    clearDocumentFolderCache();
    void sync();
  });

  if (getCurrentInstance()) {
    onActivated(() => {
      void sync();
    });
  }

  return { refresh: sync };
}

/** Keep New Document under the folder trail from `?folder=`. */
export function useDocumentCreateFolderBreadcrumb() {
  const route = useRoute();
  let seq = 0;

  function queryFolderId(): string {
    const raw = route.query.folder;
    return String((Array.isArray(raw) ? raw[0] : raw) || '').trim();
  }

  function isCreateRoute(): boolean {
    if (route.params?.id) return false;
    return normalizeChoyViewRoutePath(String(route.path || '')).endsWith('/documents/new');
  }

  async function sync(): Promise<void> {
    const token = ++seq;
    await nextTick();
    if (token !== seq) return;
    if (!isCreateRoute()) return;
    const folderId = queryFolderId();
    if (!folderId || folderId === 'all') return;
    const trail = await loadDocumentFolderTrail(folderId);
    if (token !== seq) return;
    if (!isCreateRoute()) return;
    try {
      const crumbs = useBreadcrumbStore();
      const pages = crumbs.breadcrumbStack.filter(item => item.kind === 'page');
      const lastFolder = trail[trail.length - 1];
      const tip = pages[pages.length - 1];
      if (
        lastFolder &&
        tip?.path === route.fullPath &&
        pages.length === trail.length + 1 &&
        trail.every((node, index) => pages[index]?.title === node.name)
      ) {
        return;
      }
      const listPath = String(route.path || '').replace(/\/new\/?$/, '') || '/document/documents';
      pushDocumentFolderTrail(trail, {
        listPath,
        currentPath: folderListPath(listPath, lastFolder?.id || folderId),
      });
      crumbs.pushBreadcrumb(_lt('New Document'), route.fullPath);
    } catch {
      /* Pinia / breadcrumb store may be absent in isolated mounts. */
    }
  }

  watch(
    [() => route.fullPath, breadcrumbStackKey],
    () => {
      void sync();
    },
    { immediate: true },
  );

  watch(activeCompanyId, () => {
    clearDocumentFolderCache();
    void sync();
  });
}
