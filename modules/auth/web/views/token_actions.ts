// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('auth', { scope: 'web/views/TokenFormView' });

/** Standard CRUD action ids for auth.Token list/form views. */
export const tokenActions = defineModelActions('auth.Token', {
  entityTitle: _lt('Access Token'),
  exclude: ['copy'],
});

/**
 * Collection views (List / Kanban): delete only (no New — tokens are issued by login).
 * Restore is derived by Choy* when soft-delete is on; do not pass restore here.
 */
export const tokenCollectionActionIds = {
  delete: tokenActions.delete,
} as const;

/**
 * Chart view has no create/delete chrome in the header (tokens are issued by login).
 * Kept separate from {@link tokenCollectionActionIds} so the empty set is explicit.
 */
export const tokenChartActionIds = {} as const;

/** Form create/edit/delete (copy excluded at defineModelActions). */
export const tokenFormActionIds = {
  create: tokenActions.create,
  edit: tokenActions.edit,
  delete: tokenActions.delete,
} as const;
