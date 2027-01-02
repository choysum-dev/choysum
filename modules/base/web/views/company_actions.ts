// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction, defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('base', { scope: 'web/views/CompanyFormView' });

/** Standard CRUD action ids for base.Company list/form views. */
export const companyActions = defineModelActions('base.Company', {
  entityTitle: _lt('Company'),
});

export const companyActivateAction = defineAction('base.action.company_activate', {
  title: _lt('Activate'),
  requires: [{ model: 'base.Company', method: 'Activate' }],
});

export const companyDeactivateAction = defineAction('base.action.company_deactivate', {
  title: _lt('Deactivate'),
  requires: [{ model: 'base.Company', method: 'Deactivate' }],
});
