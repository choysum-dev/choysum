// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('auth', { scope: 'web/views/TokenFormView' });

/** Standard CRUD action ids for auth.Token list/form views. */
export const tokenActions = defineModelActions('auth.Token', {
  entityTitle: _lt('Token'),
  exclude: ['copy'],
});

/**
 * Collection views (List / Kanban): create + delete.
 * Restore is derived by Choy* when soft-delete is on; do not pass restore here.
 */
export const tokenCollectionActionIds = {
  create: tokenActions.create,
  delete: tokenActions.delete,
} as const;

/**
 * Chart view only exposes create (no bulk delete chrome on the chart header).
 * Kept separate from {@link tokenCollectionActionIds} so the narrower set is explicit.
 */
export const tokenChartActionIds = {
  create: tokenActions.create,
} as const;

/** Form create/edit/delete (copy excluded at defineModelActions). */
export const tokenFormActionIds = {
  create: tokenActions.create,
  edit: tokenActions.edit,
  delete: tokenActions.delete,
} as const;
