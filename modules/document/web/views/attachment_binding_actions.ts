// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('document', { scope: 'web/views/attachment_binding_actions' });

/** Open an AttachmentBinding row (read-only). */
export const attachmentBindingOpenDetailAction = defineAction('document.action.attachment_binding_open_detail', {
  title: _lt('Open Binding'),
  requires: [{ model: 'document.AttachmentBinding', method: 'Browse' }],
});
