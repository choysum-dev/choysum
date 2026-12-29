// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, KeepAlive, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
const createFeStubRouter = (VueRouter as any).createFeStubRouter;
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { useBreadcrumbStore } from '@/web/web/stores/breadcrumbStore';
import { useAuthStore } from '@/auth/web/stores/auth';
import {
  clearDocumentFolderCache,
  loadDocumentFolderTrail,
  useDocumentCreateFolderBreadcrumb,
  useDocumentFolderBreadcrumb,
} from './useDocumentFolderBreadcrumb';

type FeStoreHook = (model: string, opts?: unknown) => unknown;

const folders: Record<string, { Id: string; Name: string; ParentId?: string | null }> = {
  'folder-1': { Id: 'folder-1', Name: '验收文件夹' },
  'nest-parent': { Id: 'nest-parent', Name: '验收文件夹' },
  'nest-child': { Id: 'nest-child', Name: 'tst', ParentId: 'nest-parent' },
};

function installFolderBrowse(): () => void {
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: FeStoreHook };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model !== 'document.Folder') return previous ? previous(model) : null;
    return {
      Browse: async (id: string) => folders[id] || { Id: id, Name: id },
    };
  };
  return () => {
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  };
}

function pageTitles(): string[] {
  return useBreadcrumbStore()
    .breadcrumbStack.filter(item => item.kind === 'page')
    .map(item => item.title);
}

test('useDocumentFolderBreadcrumb pushes the selected folder name', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const restore = installFolderBrowse();

  const { router } = createFeStubRouter({
    route: {
      path: '/document/documents',
      fullPath: '/document/documents?folder=folder-1',
      query: { folder: 'folder-1' },
    },
  });
  const selectedKey = ref('folder-1');
  const Host = defineComponent({
    setup() {
      useDocumentFolderBreadcrumb(selectedKey);
      return () => null;
    },
  });
  const mounted = mountApp(Host, { plugins: [pinia, router] });
  await flushPromises();
  const crumbs = useBreadcrumbStore();
  const tip = crumbs.breadcrumbStack[crumbs.breadcrumbStack.length - 1];
  expect(tip?.title).toBe('验收文件夹');
  expect(tip?.path).toBe('/document/documents?folder=folder-1');
  mounted.unmount();
  restore();
});

test('useDocumentFolderBreadcrumb pushes ancestor folders before the selected child', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const restore = installFolderBrowse();
  const crumbs = useBreadcrumbStore();
  crumbs.resetBreadcrumb('document.menu.documents', 'Documents', '/document/documents');

  const { router } = createFeStubRouter({
    route: {
      path: '/document/documents',
      fullPath: '/document/documents?folder=nest-child',
      query: { folder: 'nest-child' },
    },
  });
  const selectedKey = ref('nest-child');
  const Host = defineComponent({
    setup() {
      useDocumentFolderBreadcrumb(selectedKey);
      return () => null;
    },
  });
  const mounted = mountApp(Host, { plugins: [pinia, router] });
  await flushPromises();
  expect(pageTitles()).toEqual(['验收文件夹', 'tst']);
  const pages = crumbs.breadcrumbStack.filter(item => item.kind === 'page');
  expect(pages[0]?.path).toBe('/document/documents?folder=nest-parent');
  expect(pages[1]?.path).toBe('/document/documents?folder=nest-child');
  mounted.unmount();
  restore();
});

test('useDocumentFolderBreadcrumb does not rewrite the trail after leaving the list route', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const restore = installFolderBrowse();
  const crumbs = useBreadcrumbStore();
  crumbs.resetBreadcrumb('document.menu.documents', 'Documents', '/document/documents');

  const { router, route } = createFeStubRouter({
    route: {
      path: '/document/documents',
      fullPath: '/document/documents?folder=nest-child',
      query: { folder: 'nest-child' },
      params: {},
    },
  });
  const selectedKey = ref('nest-child');
  const Host = defineComponent({
    setup() {
      useDocumentFolderBreadcrumb(selectedKey);
      return () => null;
    },
  });
  const mounted = mountApp(Host, { plugins: [pinia, router] });
  await flushPromises();
  expect(pageTitles()).toEqual(['验收文件夹', 'tst']);

  crumbs.pushBreadcrumb('New Document', '/document/documents/new?folder=nest-child');
  route.path = '/document/documents/new';
  route.fullPath = '/document/documents/new?folder=nest-child';
  await flushPromises();
  expect(pageTitles()).toEqual(['验收文件夹', 'tst', 'New Document']);
  mounted.unmount();
  restore();
});

test('useDocumentFolderBreadcrumb leaves the trash menu leaf unchanged', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const restore = installFolderBrowse();
  const crumbs = useBreadcrumbStore();
  crumbs.resetBreadcrumb('document.menu.trash', 'Trash', '/document/trash');

  const { router } = createFeStubRouter({
    route: {
      path: '/document/trash',
      fullPath: '/document/trash?folder=nest-child',
      query: { folder: 'nest-child' },
    },
  });
  const selectedKey = ref('nest-child');
  const Host = defineComponent({
    setup() {
      useDocumentFolderBreadcrumb(selectedKey, { enabled: false });
      return () => null;
    },
  });
  const mounted = mountApp(Host, { plugins: [pinia, router] });
  await flushPromises();
  expect(crumbs.breadcrumbStack.map(item => item.title)).toEqual(['Trash']);
  expect(pageTitles()).toEqual([]);
  mounted.unmount();
  restore();
});

test('useDocumentCreateFolderBreadcrumb keeps folder ancestors and New Document', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const restore = installFolderBrowse();
  const crumbs = useBreadcrumbStore();
  crumbs.resetBreadcrumb('document.menu.documents', 'Documents', '/document/documents');
  crumbs.pushBreadcrumb('tst', '/document/documents/new?folder=nest-child');

  const { router } = createFeStubRouter({
    route: {
      path: '/document/documents/new',
      fullPath: '/document/documents/new?folder=nest-child',
      query: { folder: 'nest-child' },
      params: {},
    },
  });
  const Host = defineComponent({
    setup() {
      useDocumentCreateFolderBreadcrumb();
      return () => null;
    },
  });
  const mounted = mountApp(Host, { plugins: [pinia, router] });
  await flushPromises();
  expect(pageTitles()).toEqual(['验收文件夹', 'tst', 'New Document']);
  mounted.unmount();
  restore();
});

test('loadDocumentFolderTrail reads object parents and falls back when Browse fails', async () => {
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: FeStoreHook };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model !== 'document.Folder') return previous ? previous(model) : null;
    return {
      Browse: async (id: string) => {
        if (id === 'broken') throw new Error('browse failed');
        if (id === 'child') return { Id: 'child', Name: 'Child', ParentId: { Id: 'parent' } };
        if (id === 'parent') return { Id: 'parent', Name: 'Parent', ParentId: 12 };
        if (id === 'odd') return { Id: 'odd', Name: 'Odd', ParentId: true };
        if (id.startsWith('deep-')) {
          const depth = Number(id.slice(5));
          return {
            Id: id,
            Name: id,
            ParentId: depth > 1 ? `deep-${depth - 1}` : null,
          };
        }
        return { Id: id, Name: id };
      },
    };
  };
  clearDocumentFolderCache();
  expect(await loadDocumentFolderTrail('child')).toEqual([
    { id: '12', name: '12' },
    { id: 'parent', name: 'Parent' },
    { id: 'child', name: 'Child' },
  ]);
  expect(await loadDocumentFolderTrail('broken')).toEqual([{ id: 'broken', name: 'broken' }]);
  expect(await loadDocumentFolderTrail('odd')).toEqual([{ id: 'odd', name: 'Odd' }]);
  expect(await loadDocumentFolderTrail('deep-21')).toHaveLength(21);
  if (previous === undefined) delete g.__choysumFeCreateModelStore;
  else g.__choysumFeCreateModelStore = previous;
});

test('clearDocumentFolderCache reloads renamed folder metadata', async () => {
  const foldersNow: Record<string, { Id: string; Name: string }> = {
    'folder-1': { Id: 'folder-1', Name: 'Old' },
  };
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: FeStoreHook };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model !== 'document.Folder') return previous ? previous(model) : null;
    return { Browse: async (id: string) => foldersNow[id] };
  };
  clearDocumentFolderCache();
  expect(await loadDocumentFolderTrail('folder-1')).toEqual([{ id: 'folder-1', name: 'Old' }]);
  foldersNow['folder-1'] = { Id: 'folder-1', Name: 'New' };
  expect(await loadDocumentFolderTrail('folder-1')).toEqual([{ id: 'folder-1', name: 'Old' }]);
  clearDocumentFolderCache();
  expect(await loadDocumentFolderTrail('folder-1')).toEqual([{ id: 'folder-1', name: 'New' }]);
  if (previous === undefined) delete g.__choysumFeCreateModelStore;
  else g.__choysumFeCreateModelStore = previous;
});

test('useDocumentFolderBreadcrumb refreshes a renamed ancestor while the child stays selected', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const restore = installFolderBrowse();
  const crumbs = useBreadcrumbStore();
  crumbs.resetBreadcrumb('document.menu.documents', 'Documents', '/document/documents');

  const { router } = createFeStubRouter({
    route: {
      path: '/document/documents',
      fullPath: '/document/documents?folder=nest-child',
      query: { folder: 'nest-child' },
    },
  });
  const selectedKey = ref('nest-child');
  let refresh: (() => Promise<void>) | undefined;
  const Host = defineComponent({
    setup() {
      refresh = useDocumentFolderBreadcrumb(selectedKey).refresh;
      return () => null;
    },
  });
  const mounted = mountApp(Host, { plugins: [pinia, router] });
  await flushPromises();
  expect(pageTitles()).toEqual(['验收文件夹', 'tst']);
  folders['nest-parent'] = { Id: 'nest-parent', Name: '新上级' };
  clearDocumentFolderCache();
  await refresh?.();
  await flushPromises();
  expect(pageTitles()).toEqual(['新上级', 'tst']);
  folders['nest-parent'] = { Id: 'nest-parent', Name: '验收文件夹' };
  mounted.unmount();
  restore();
});

test('useDocumentFolderBreadcrumb reloads folder names after a company switch', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore();
  auth.identity = { metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1', 'c2'] } } as any;
  const restore = installFolderBrowse();
  const crumbs = useBreadcrumbStore();
  crumbs.resetBreadcrumb('document.menu.documents', 'Documents', '/document/documents');

  const { router } = createFeStubRouter({
    route: {
      path: '/document/documents',
      fullPath: '/document/documents?folder=folder-1',
      query: { folder: 'folder-1' },
    },
  });
  const selectedKey = ref('folder-1');
  const Host = defineComponent({
    setup() {
      useDocumentFolderBreadcrumb(selectedKey);
      return () => null;
    },
  });
  const mounted = mountApp(Host, { plugins: [pinia, router] });
  await flushPromises();
  expect(pageTitles()).toEqual(['验收文件夹']);
  folders['folder-1'] = { Id: 'folder-1', Name: '另一公司文件夹' };
  auth.identity = { metadata: { activeCompanyId: 'c2', enabledCompanyIds: ['c1', 'c2'] } } as any;
  await flushPromises();
  expect(pageTitles()).toEqual(['另一公司文件夹']);
  folders['folder-1'] = { Id: 'folder-1', Name: '验收文件夹' };
  mounted.unmount();
  restore();
});

test('useDocumentCreateFolderBreadcrumb reloads folder names after a company switch', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore();
  auth.identity = { metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1', 'c2'] } } as any;
  const restore = installFolderBrowse();
  const crumbs = useBreadcrumbStore();
  crumbs.resetBreadcrumb('document.menu.documents', 'Documents', '/document/documents');
  crumbs.pushBreadcrumb('tst', '/document/documents/new?folder=nest-child');

  const { router } = createFeStubRouter({
    route: {
      path: '/document/documents/new',
      fullPath: '/document/documents/new?folder=nest-child',
      query: { folder: 'nest-child' },
      params: {},
    },
  });
  const Host = defineComponent({
    setup() {
      useDocumentCreateFolderBreadcrumb();
      return () => null;
    },
  });
  const mounted = mountApp(Host, { plugins: [pinia, router] });
  await flushPromises();
  expect(pageTitles()).toEqual(['验收文件夹', 'tst', 'New Document']);
  folders['nest-child'] = { Id: 'nest-child', Name: '另一公司子文件夹', ParentId: 'nest-parent' };
  auth.identity = { metadata: { activeCompanyId: 'c2', enabledCompanyIds: ['c1', 'c2'] } } as any;
  await flushPromises();
  expect(pageTitles()).toEqual(['验收文件夹', '另一公司子文件夹', 'New Document']);
  folders['nest-child'] = { Id: 'nest-child', Name: 'tst', ParentId: 'nest-parent' };
  mounted.unmount();
  restore();
});

test('folder cache and breadcrumb helpers tolerate missing Pinia stores', async () => {
  const previous = (globalThis as any).__choysumFeCreateModelStore;
  setActivePinia(undefined as any);
  clearDocumentFolderCache();
  expect(await loadDocumentFolderTrail('solo')).toEqual([{ id: 'solo', name: 'solo' }]);
  const { router } = createFeStubRouter({
    route: {
      path: '/document/documents',
      fullPath: '/document/documents?folder=folder-1',
      query: { folder: 'folder-1' },
    },
  });
  const selectedKey = ref('folder-1');
  const Host = defineComponent({
    setup() {
      useDocumentFolderBreadcrumb(selectedKey);
      return () => null;
    },
  });
  const mounted = mountApp(Host, { plugins: [router] });
  await flushPromises();
  mounted.unmount();
  if (previous === undefined) delete (globalThis as any).__choysumFeCreateModelStore;
  else (globalThis as any).__choysumFeCreateModelStore = previous;
});

test('useDocumentFolderBreadcrumb refresh works without Pinia and on keep-alive activate', async () => {
  const restore = installFolderBrowse();
  const { router } = createFeStubRouter({
    route: {
      path: '/document/documents',
      fullPath: '/document/documents?folder=folder-1',
      query: { folder: 'folder-1' },
    },
  });
  const selectedKey = ref('folder-1');
  const Inner = defineComponent({
    setup() {
      useDocumentFolderBreadcrumb(selectedKey);
      return () => null;
    },
  });
  const Host = defineComponent({
    setup() {
      return () => h(KeepAlive, null, { default: () => h(Inner) });
    },
  });
  const mounted = mountApp(Host, { plugins: [router] });
  await flushPromises();
  mounted.unmount();
  restore();
});
