// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('base', { scope: 'web/views/UoMFormView' });

/** Standard CRUD action ids for base.UoM list/form views. */
export const uomActions = defineModelActions('base.UoM', {
  entityTitle: _lt('Unit of Measure'),
});
