// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('web', { scope: 'web/views/FieldDefaultFormView' });

/**
 * CRUD action ids for the web FieldDefault settings UI.
 * Other applications declare their own defineModelActions in that application.
 */
export const fieldDefaultActions = defineModelActions('web.FieldDefault', {
  entityTitle: _lt('Field Default'),
});
