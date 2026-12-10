// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('message', { scope: 'web/views/MessageFormView' });

/** Standard CRUD action ids for message.Message list/form views. */
export const messageActions = defineModelActions('message.Message', {
  entityTitle: _lt('Message'),
});
