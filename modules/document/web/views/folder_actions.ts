// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction, defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt: listLt } = createTranslate('document', { scope: 'web/views/FolderListView' });
const { _lt: formLt } = createTranslate('document', { scope: 'web/views/FolderFormView' });

/** Open folder detail from the list. */
export const folderOpenDetailAction = defineAction('document.action.folder_open_detail', {
  title: listLt('Open Folder Detail'),
  requires: [{ model: 'document.Folder', method: 'Browse' }],
});

/** Standard CRUD action ids for document.Folder. */
export const folderActions = defineModelActions('document.Folder', {
  entityTitle: formLt('Folder'),
});
