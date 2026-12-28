// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction, defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt: listLt } = createTranslate('document', { scope: 'web/views/DocumentListView' });
const { _lt: formLt } = createTranslate('document', { scope: 'web/views/DocumentFormView' });

/** Open document detail from the list. */
export const documentOpenDetailAction = defineAction('document.action.document_open_detail', {
  title: listLt('Open Document Detail'),
  requires: [{ model: 'document.Document', method: 'Browse' }],
});

/** Standard CRUD action ids for document.Document. */
export const documentActions = defineModelActions('document.Document', {
  entityTitle: formLt('Document'),
});
