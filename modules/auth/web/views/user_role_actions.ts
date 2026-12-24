// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('auth', { scope: 'web/views/UserRoleFormView' });

/** Standard CRUD action ids for auth.UserRole list/form views. */
export const userRoleActions = defineModelActions('auth.UserRole', {
  entityTitle: _lt('Role Grant'),
});
