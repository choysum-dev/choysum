// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('auth', { scope: 'web/views/UserFormView' });

/** Standard CRUD action ids for auth.User list/form views. */
export const userActions = defineModelActions('auth.User', {
  entityTitle: _lt('User'),
});
