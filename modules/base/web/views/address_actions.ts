// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('base', { scope: 'web/views/AddressFormView' });

/** Standard CRUD action ids for base.Address list/form views. */
export const addressActions = defineModelActions('base.Address', {
  entityTitle: _lt('Address'),
});
