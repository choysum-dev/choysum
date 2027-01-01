// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { mount, flushPromises } from '@choysum/test-utils';
import { buildPageMountGlobal } from '@choysum/page-mount';
import { ChoyPage } from '@/web';
import { mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import UploadSession from './UploadSession.vue';
import UploadSessionList from './UploadSessionList.vue';
import AttachmentRecord from './AttachmentRecord.vue';
import AttachmentList from './AttachmentList.vue';
import StoredContent from './StoredContent.vue';
import StoredContentList from './StoredContentList.vue';
import AttachmentListView from '../views/AttachmentListView.vue';
import StoredContentListView from '../views/StoredContentListView.vue';
import UploadSessionListView from '../views/UploadSessionListView.vue';
import DocumentList from './DocumentList.vue';
import DocumentTrash from './DocumentTrash.vue';
import DocumentRecord from './DocumentRecord.vue';
import FolderList from './FolderList.vue';
import Folder from './Folder.vue';
import TagList from './TagList.vue';
import DocumentTagRecord from './DocumentTagRecord.vue';
import { documentSettingsAppMenu } from '../menu/menus';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const pages: Array<[string, any, string]> = [
  ['UploadSessionList', UploadSessionList, '/document/upload-sessions'],
  ['UploadSession', UploadSession, '/document/upload-sessions/1'],
  ['AttachmentList', AttachmentList, '/document/attachments'],
  ['AttachmentRecord', AttachmentRecord, '/document/attachments/1'],
  ['StoredContentList', StoredContentList, '/document/stored-contents'],
  ['StoredContent', StoredContent, '/document/stored-contents/1'],
  ['DocumentList', DocumentList, '/document/documents'],
  ['DocumentTrash', DocumentTrash, '/document/trash'],
  ['DocumentRecord', DocumentRecord, '/document/documents/1'],
  ['DocumentRecordCreate', DocumentRecord, '/document/documents/new'],
  ['FolderList', FolderList, '/document/folders'],
  ['Folder', Folder, '/document/folders/1'],
  ['TagList', TagList, '/document/tags'],
  ['DocumentTagRecord', DocumentTagRecord, '/document/tags/1'],
];

test('document page mount: library and storage browser pages mount under choysumMount', async () => {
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

test('document storage collection lists use stable Model_List storeIds', async () => {
  const cases: Array<[any, any, string, string]> = [
    [AttachmentList, AttachmentListView, '/document/attachments?page=2', 'Attachment_List'],
    [StoredContentList, StoredContentListView, '/document/stored-contents?page=2', 'StoredContent_List'],
    [UploadSessionList, UploadSessionListView, '/document/upload-sessions?page=2', 'UploadSession_List'],
  ];
  for (const [Comp, View, fullPath, expected] of cases) {
    const pinia = createPinia();
    setActivePinia(pinia);
    const { router } = createFeStubRouter({
      route: { path: fullPath.split('?')[0], fullPath, params: {}, meta: {} },
    });
    let storeId = '';
    stubSfc(ChoyPage as any, {
      name: 'ChoyPage',
      props: ['store'],
      setup(props: { store?: { storeId?: string; $id?: string } }) {
        storeId = String(props.store?.storeId || props.store?.$id || '');
        return () => h('div', { 'data-testid': 'fe-stub-choy-page' });
      },
    } as any);
    stubSfc(View as any, {
      name: 'ListViewStub',
      setup: () => () => h('div', { 'data-stub': 'ListView' }),
    } as any);
    const mounted = mountApp(Comp, {
      plugins: [pinia, router as any],
    });
    try {
      await flushPromises();
      expect(storeId).toBe(expected);
    } finally {
      mounted.unmount();
      restoreSfc(ChoyPage as any);
      restoreSfc(View as any);
    }
  }
});

test('document Settings menu includes storage browsers', () => {
  expect(documentSettingsAppMenu.children?.some(child => child.path === '/document/upload-sessions')).toBe(true);
  expect(documentSettingsAppMenu.children?.some(child => child.path === '/document/attachments')).toBe(true);
  expect(documentSettingsAppMenu.children?.some(child => child.path === '/document/stored-contents')).toBe(true);
  expect(documentSettingsAppMenu.children?.some(child => child.path === '/document/bindings')).toBe(false);
  expect(documentSettingsAppMenu.children?.some(child => child.path === '/document/attachment-contents')).toBe(
    false,
  );
  expect(documentSettingsAppMenu.children?.some(child => child.path === '/document/mutation-ledgers')).toBe(false);
  expect(documentSettingsAppMenu.children?.some(child => child.path === '/web/property-definitions/document')).toBe(
    true,
  );
  expect(documentSettingsAppMenu.children?.some(child => child.path === '/web/field-defaults/document')).toBe(true);
});
