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
      defineMenu('base.menu.organization', {
        title: _lt('Organization'),
        sequence: 10,
        defaultRoles: ['auth.admin'],
        children: [
          defineMenu('base.menu.company', { title: _lt('Companies'), path: '/base/companies', sequence: 10, defaultRoles: ['auth.admin'] }),
          defineMenu('base.menu.address', { title: _lt('Addresses'), path: '/base/addresses', sequence: 20, defaultRoles: ['auth.admin'] }),
          defineMenu('base.menu.bank', { title: _lt('Banks'), path: '/base/banks', sequence: 30, defaultRoles: ['auth.admin'] }),
        ],
      }),
      defineMenu('base.menu.localization', {
        title: _lt('Localization'),
        sequence: 20,
        defaultRoles: ['auth.admin'],
        children: [
          defineMenu('base.menu.country', { title: _lt('Countries'), path: '/base/countries', sequence: 10, defaultRoles: ['auth.admin'] }),
          defineMenu('base.menu.state', { title: _lt('States'), path: '/base/states', sequence: 20, defaultRoles: ['auth.admin'] }),
          defineMenu('base.menu.city', { title: _lt('Cities'), path: '/base/cities', sequence: 30, defaultRoles: ['auth.admin'] }),
          defineMenu('base.menu.language', { title: _lt('Languages'), path: '/base/languages', sequence: 40, defaultRoles: ['auth.admin'] }),
        ],
      }),
      defineMenu('base.menu.currency_folder', {
        title: _lt('Currency'),
        sequence: 30,
        defaultRoles: ['auth.admin'],
        children: [
          defineMenu('base.menu.currency', { title: _lt('Currencies'), path: '/base/currencies', sequence: 10, defaultRoles: ['auth.admin'] }),
          defineMenu('base.menu.exchange_rate', { title: _lt('Currency Rates'), path: '/base/exchange-rates', sequence: 20, defaultRoles: ['auth.admin'] }),
        ],
      }),
      defineMenu('base.menu.units', {
        title: _lt('Units'),
        sequence: 40,
        defaultRoles: ['auth.admin'],
        children: [
          defineMenu('base.menu.uom_category', { title: _lt('UoM Categories'), path: '/base/uom-categories', sequence: 10, defaultRoles: ['auth.admin'] }),
          defineMenu('base.menu.uom', { title: _lt('Units of Measure'), path: '/base/uoms', sequence: 20, defaultRoles: ['auth.admin'] }),
        ],
      }),
      defineMenu('base.menu.numbering', {
        title: _lt('Numbering'),
        sequence: 50,
        defaultRoles: ['auth.admin'],
        children: [
          defineMenu('base.menu.sequence', { title: _lt('Sequences'), path: '/base/sequences', sequence: 10, defaultRoles: ['auth.admin'] }),
          defineMenu('base.menu.sequence_idempotency', { title: _lt('Issued Numbers'), path: '/base/sequence-idempotencies', sequence: 20, defaultRoles: ['auth.admin'] }),
        ],
      }),
    ],
  }),
];
