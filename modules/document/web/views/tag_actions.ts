// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction, defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt: listLt } = createTranslate('document', { scope: 'web/views/TagListView' });
const { _lt: formLt } = createTranslate('document', { scope: 'web/views/TagFormView' });

/** Open tag detail from the list. */
export const tagOpenDetailAction = defineAction('document.action.tag_open_detail', {
  title: listLt('Open Tag Detail'),
  requires: [{ model: 'document.Tag', method: 'Browse' }],
});

/** Standard CRUD action ids for document.Tag. */
export const tagActions = defineModelActions('document.Tag', {
  entityTitle: formLt('Tag'),
});
