// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('auth', { scope: 'web/views/RoleFieldRuleFormView' });

/** Standard CRUD action ids for auth.RoleFieldRule list/form views. */
export const fieldRuleActions = defineModelActions('auth.RoleFieldRule', {
  entityTitle: _lt('Field Rule'),
});
