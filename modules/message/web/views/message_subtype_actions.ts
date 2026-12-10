// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('message', { scope: 'web/views/MessageSubtypeFormView' });

/** Standard CRUD action ids for message.MessageSubtype list/form views. */
export const messageSubtypeActions = defineModelActions('message.MessageSubtype', {
  entityTitle: _lt('Subtype'),
});
