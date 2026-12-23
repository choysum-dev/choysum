// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { type MenuItem } from '@/core/web/menu';
import { defineMenu } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';
import { Building2 } from 'lucide-vue-next';

const { _lt } = createTranslate('base', { scope: 'web/menu/menus' });

/** Settings → base: Parameters then platform catalogs. */
export const baseSettingsAppMenu: MenuItem = defineMenu('base.menu.settings_app', {
  // Settings app row is the application id; do not wrap in _lt.
  title: 'base',
  sequence: 30,
  parentMenu: 'web.menu.settings',
  defaultRoles: ['auth.admin'],
  children: [
    defineMenu('base.menu.app_settings_parameters', {
      title: _lt('Parameters'),
      path: '/web/app-settings/base',
      sequence: 20,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('base.menu.terminology_base', {
      title: _lt('Translations'),
      path: '/web/terminology/base',
      sequence: 30,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('base.menu.property_definitions', {
      title: _lt('Property Definitions'),
      path: '/web/property-definitions/base',
      sequence: 40,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('base.menu.field_defaults', {
      title: _lt('Field Defaults'),
      path: '/web/field-defaults/base',
      sequence: 50,
      defaultRoles: ['auth.admin'],
    }),
  ],
});

export const baseMenus: MenuItem[] = [
  defineMenu('base.menu.root', {
    title: _lt('Master Data'),
    sequence: 20,
    defaultRoles: ['auth.admin'],
    icon: Building2,
    children: [
      defineMenu('base.menu.company', { title: _lt('Company Management'), path: '/base/companies', sequence: 10, defaultRoles: ['auth.admin'] }),
      defineMenu('base.menu.address', { title: _lt('Address Management'), path: '/base/addresses', sequence: 20, defaultRoles: ['auth.admin'] }),
      defineMenu('base.menu.bank', { title: _lt('Bank Management'), path: '/base/banks', sequence: 30, defaultRoles: ['auth.admin'] }),
      defineMenu('base.menu.country', { title: _lt('Country Management'), path: '/base/countries', sequence: 40, defaultRoles: ['auth.admin'] }),
      defineMenu('base.menu.state', { title: _lt('State Management'), path: '/base/states', sequence: 50, defaultRoles: ['auth.admin'] }),
      defineMenu('base.menu.city', { title: _lt('City Management'), path: '/base/cities', sequence: 60, defaultRoles: ['auth.admin'] }),
      defineMenu('base.menu.currency', { title: _lt('Currency Management'), path: '/base/currencies', sequence: 70, defaultRoles: ['auth.admin'] }),
      defineMenu('base.menu.exchange_rate', { title: _lt('Exchange Rate Management'), path: '/base/exchange-rates', sequence: 80, defaultRoles: ['auth.admin'] }),
      defineMenu('base.menu.language', { title: _lt('Language Management'), path: '/base/languages', sequence: 90, defaultRoles: ['auth.admin'] }),
      defineMenu('base.menu.sequence', { title: _lt('Sequence Management'), path: '/base/sequences', sequence: 110, defaultRoles: ['auth.admin'] }),
      defineMenu('base.menu.sequence_idempotency', { title: _lt('Sequence Idempotency Record'), path: '/base/sequence-idempotencies', sequence: 120, defaultRoles: ['auth.admin'] }),
      defineMenu('base.menu.uom_category', { title: _lt('Unit of Measure Category'), path: '/base/uom-categories', sequence: 130, defaultRoles: ['auth.admin'] }),
      defineMenu('base.menu.uom', { title: _lt('Unit of Measure'), path: '/base/uoms', sequence: 140, defaultRoles: ['auth.admin'] }),
    ],
  }),
];
