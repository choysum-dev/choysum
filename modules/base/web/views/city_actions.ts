// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('base', { scope: 'web/views/CityFormView' });

/** Standard CRUD action ids for base.City list/form views. */
export const cityActions = defineModelActions('base.City', {
  entityTitle: _lt('City'),
});
