// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { MenuItem } from '@/core/web/menu';
import { defineMenu } from '@/core/web/resource';
import { partnerListMenuTitle, partnerRootMenuTitle } from './titles';
import { Users } from 'lucide-vue-next';

import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('partner', { scope: 'web/menu/menus' });

/** Settings → partner: Parameters then platform catalogs. */
export const partnerSettingsAppMenu: MenuItem = defineMenu('partner.menu.settings_app', {
  // Settings app row is the application id; do not wrap in _lt.
  title: 'partner',
  sequence: 60,
  parentMenu: 'web.menu.settings',
  defaultRoles: ['auth.admin'],
  children: [
    defineMenu('partner.menu.app_settings_parameters', {
      title: _lt('Parameters'),
      path: '/web/app-settings/partner',
      sequence: 20,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('partner.menu.terminology', {
      title: _lt('Translations'),
      path: '/web/terminology/partner',
      sequence: 30,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('partner.menu.property_definitions', {
      title: _lt('Property Definitions'),
      path: '/web/property-definitions/partner',
      sequence: 40,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('partner.menu.field_defaults', {
      title: _lt('Field Defaults'),
      path: '/web/field-defaults/partner',
      sequence: 50,
      defaultRoles: ['auth.admin'],
    }),
  ],
});

/**
 * Menu tree registered by the partner module.
 */
export const partnerMenus: MenuItem[] = [
  defineMenu('partner.menu.root', {
    title: partnerRootMenuTitle,
    sequence: 40,
    icon: Users,
    defaultRoles: ['auth.admin'],
    children: [
      defineMenu('partner.menu.partner_list', {
        title: partnerListMenuTitle,
        path: '/partner/partners',
        sequence: 10,
        defaultRoles: ['auth.admin'],
      }),
    ],
  }),
];
