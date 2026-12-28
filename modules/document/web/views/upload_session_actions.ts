// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('document', { scope: 'web/views/upload_session_actions' });

/** Open an UploadSession row (read-only). */
export const uploadSessionOpenDetailAction = defineAction('document.action.upload_session_open_detail', {
  title: _lt('Open Upload Session'),
  requires: [{ model: 'document.UploadSession', method: 'Browse' }],
});
