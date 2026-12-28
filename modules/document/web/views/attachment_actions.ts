// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('document', { scope: 'web/views/attachment_actions' });

/** Open an Attachment row (read-only). */
export const attachmentOpenDetailAction = defineAction('document.action.attachment_open_detail', {
  title: _lt('Open Attachment'),
  requires: [{ model: 'document.Attachment', method: 'Browse' }],
});
