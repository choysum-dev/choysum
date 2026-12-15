// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('auth', { scope: 'web/views/RoleUiResourceFormView' });

/** Standard CRUD action ids for auth.RoleUiResource list/form views. */
export const uiResourceGrantActions = defineModelActions('auth.RoleUiResource', {
  entityTitle: _lt('UI Resource Access'),
});
