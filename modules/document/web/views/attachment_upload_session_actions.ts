// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('document', { scope: 'web/views/attachment_upload_session_actions' });

/** Open an AttachmentUploadSession row (read-only). */
export const attachmentUploadSessionOpenDetailAction = defineAction(
  'document.action.attachment_upload_session_open_detail',
  {
    title: _lt('Open Upload Session'),
    requires: [{ model: 'document.AttachmentUploadSession', method: 'Browse' }],
  },
);
