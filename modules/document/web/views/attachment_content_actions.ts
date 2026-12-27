// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('document', { scope: 'web/views/attachment_content_actions' });

/** Open an AttachmentContent row (read-only). */
export const attachmentContentOpenDetailAction = defineAction('document.action.attachment_content_open_detail', {
  title: _lt('Open Attachment Content'),
  requires: [{ model: 'document.AttachmentContent', method: 'Browse' }],
});
