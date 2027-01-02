// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction, defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('base', { scope: 'web/views/CurrencyFormView' });

/** Standard CRUD action ids for base.Currency list/form views. */
export const currencyActions = defineModelActions('base.Currency', {
  entityTitle: _lt('Currency'),
});

export const currencyActivateAction = defineAction('base.action.currency_activate', {
  title: _lt('Activate'),
  requires: [{ model: 'base.Currency', method: 'Activate' }],
});

export const currencyDeactivateAction = defineAction('base.action.currency_deactivate', {
  title: _lt('Deactivate'),
  requires: [{ model: 'base.Currency', method: 'Deactivate' }],
});
