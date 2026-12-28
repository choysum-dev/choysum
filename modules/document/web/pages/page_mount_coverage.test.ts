// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { mount, flushPromises } from '@choysum/test-utils';
import { buildPageMountGlobal } from '@choysum/page-mount';
import AttachmentUploadSession from './AttachmentUploadSession.vue';
import AttachmentUploadSessionList from './AttachmentUploadSessionList.vue';
import AttachmentBinding from './AttachmentBinding.vue';
import AttachmentBindingList from './AttachmentBindingList.vue';
import AttachmentContent from './AttachmentContentRecord.vue';
import AttachmentContentList from './AttachmentContentList.vue';
import StoredContent from './StoredContent.vue';
import StoredContentList from './StoredContentList.vue';
import AttachmentMutationLedger from './AttachmentMutationLedger.vue';
import AttachmentMutationLedgerList from './AttachmentMutationLedgerList.vue';
import DocumentList from './DocumentList.vue';
import DocumentRecord from './DocumentRecord.vue';
import FolderList from './FolderList.vue';
import Folder from './Folder.vue';
import TagList from './TagList.vue';
import DocumentTagRecord from './DocumentTagRecord.vue';
import { documentSettingsAppMenu } from '../menu/menus';

const pages: Array<[string, any, string]> = [
  ['AttachmentUploadSessionList', AttachmentUploadSessionList, '/document/upload-sessions'],
  ['AttachmentUploadSession', AttachmentUploadSession, '/document/upload-sessions/1'],
  ['AttachmentBindingList', AttachmentBindingList, '/document/bindings'],
  ['AttachmentBinding', AttachmentBinding, '/document/bindings/1'],
  ['AttachmentContentList', AttachmentContentList, '/document/attachment-contents'],
  ['AttachmentContentRecord', AttachmentContent, '/document/attachment-contents/1'],
  ['StoredContentList', StoredContentList, '/document/stored-contents'],
  ['StoredContent', StoredContent, '/document/stored-contents/1'],
  ['AttachmentMutationLedgerList', AttachmentMutationLedgerList, '/document/mutation-ledgers'],
  ['AttachmentMutationLedger', AttachmentMutationLedger, '/document/mutation-ledgers/1'],
  ['DocumentList', DocumentList, '/document/documents'],
  ['DocumentRecord', DocumentRecord, '/document/documents/1'],
  ['FolderList', FolderList, '/document/folders'],
  ['Folder', Folder, '/document/folders/1'],
  ['TagList', TagList, '/document/tags'],
  ['DocumentTagRecord', DocumentTagRecord, '/document/tags/1'],
];

test('document page mount: storage browser list and detail pages mount under choysumMount', async () => {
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

test('document Settings menu storage browser paths', () => {
  expect(documentSettingsAppMenu.children?.some(child => child.path === '/document/upload-sessions')).toBe(true);
  expect(documentSettingsAppMenu.children?.some(child => child.path === '/document/bindings')).toBe(true);
  expect(documentSettingsAppMenu.children?.some(child => child.path === '/document/attachment-contents')).toBe(
    true,
  );
  expect(documentSettingsAppMenu.children?.some(child => child.path === '/document/stored-contents')).toBe(true);
  expect(documentSettingsAppMenu.children?.some(child => child.path === '/document/mutation-ledgers')).toBe(true);
  expect(documentSettingsAppMenu.children?.some(child => child.path === '/web/property-definitions/document')).toBe(
    true,
  );
  expect(documentSettingsAppMenu.children?.some(child => child.path === '/web/field-defaults/document')).toBe(true);
});
