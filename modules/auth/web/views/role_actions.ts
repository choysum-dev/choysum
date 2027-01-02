// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction, defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('auth', { scope: 'web/views/RoleFormView' });

/** Standard CRUD action ids for auth.Role list/form views. */
export const roleActions = defineModelActions('auth.Role', {
  entityTitle: _lt('Role'),
});

export const roleActivateAction = defineAction('auth.action.role_activate', {
  title: _lt('Activate'),
  requires: [{ model: 'auth.Role', method: 'Activate' }],
});

export const roleDeactivateAction = defineAction('auth.action.role_deactivate', {
  title: _lt('Deactivate'),
  requires: [{ model: 'auth.Role', method: 'Deactivate' }],
});
