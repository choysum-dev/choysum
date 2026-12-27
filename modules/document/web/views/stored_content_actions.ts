// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('document', { scope: 'web/views/stored_content_actions' });

/** Open a StoredContent row (read-only). */
export const storedContentOpenDetailAction = defineAction('document.action.stored_content_open_detail', {
  title: _lt('Open Stored Content'),
  requires: [{ model: 'document.StoredContent', method: 'Browse' }],
});
