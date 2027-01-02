// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction, defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('base', { scope: 'web/views/BankFormView' });

/** Standard CRUD action ids for base.Bank list/form views. */
export const bankActions = defineModelActions('base.Bank', {
  entityTitle: _lt('Bank'),
});

export const bankActivateAction = defineAction('base.action.bank_activate', {
  title: _lt('Activate'),
  requires: [{ model: 'base.Bank', method: 'Activate' }],
});

export const bankDeactivateAction = defineAction('base.action.bank_deactivate', {
  title: _lt('Deactivate'),
  requires: [{ model: 'base.Bank', method: 'Deactivate' }],
});
