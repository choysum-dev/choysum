// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { mount, flushPromises } from '@choysum/test-utils';
import { buildPageMountGlobal } from '@choysum/page-mount';
import UploadSession from './UploadSession.vue';
import UploadSessionList from './UploadSessionList.vue';
import AttachmentRecord from './AttachmentRecord.vue';
import AttachmentList from './AttachmentList.vue';
import StoredContent from './StoredContent.vue';
import StoredContentList from './StoredContentList.vue';
import DocumentList from './DocumentList.vue';
import DocumentTrash from './DocumentTrash.vue';
import DocumentRecord from './DocumentRecord.vue';
import FolderList from './FolderList.vue';
import Folder from './Folder.vue';
import TagList from './TagList.vue';
import DocumentTagRecord from './DocumentTagRecord.vue';
import { documentSettingsAppMenu } from '../menu/menus';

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
