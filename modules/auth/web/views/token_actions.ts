// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('auth', { scope: 'web/views/TokenFormView' });

/** Standard CRUD action ids for auth.Token list/form views. */
export const tokenActions = defineModelActions('auth.Token', {
  entityTitle: _lt('Token'),
});
