// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { MenuItem } from '@/core/web/menu';
import { defineMenu } from '@/core/web/resource';
import { FlaskConical } from 'lucide-vue-next';
import {
  sandboxCategoriesMenuTitle,
  sandboxRecordsMenuTitle,
  sandboxRootMenuTitle,
  sandboxTagsMenuTitle,
} from './titles';

import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('sandbox', { scope: 'web/menu/menus' });

/** Settings → sandbox: Settings / Parameters then platform catalogs. */
export const sandboxSettingsAppMenu: MenuItem = defineMenu('sandbox.menu.settings_app', {
  // Settings app row is the application id; do not wrap in _lt.
  title: 'sandbox',
  sequence: 110,
  parentMenu: 'web.menu.settings',
  defaultRoles: ['auth.admin'],
  children: [
    defineMenu('sandbox.menu.settings_page', {
      title: _lt('Settings'),
      path: '/sandbox/settings',
      sequence: 10,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('sandbox.menu.app_settings_parameters', {
      title: _lt('Parameters'),
      path: '/web/app-settings/sandbox',
      sequence: 20,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('sandbox.menu.terminology', {
      title: _lt('Translations'),
      path: '/web/terminology/sandbox',
      sequence: 30,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('sandbox.menu.property_definitions', {
      title: _lt('Property Definitions'),
      path: '/web/property-definitions/sandbox',
      sequence: 40,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('sandbox.menu.field_defaults', {
      title: _lt('Field Defaults'),
      path: '/web/field-defaults/sandbox',
      sequence: 50,
      defaultRoles: ['auth.admin'],
    }),
  ],
});

export const sandboxMenus: MenuItem[] = [
  defineMenu('sandbox.menu.root', {
    title: sandboxRootMenuTitle,
    sequence: 90,
    // Lab flask: field playground / kitchen-sink experiments (distinct from meta's Boxes).
    icon: FlaskConical,
    defaultRoles: ['auth.admin'],
    children: [
      defineMenu('sandbox.menu.records', {
        title: sandboxRecordsMenuTitle,
        path: '/sandbox/records',
        sequence: 10,
        defaultRoles: ['auth.admin'],
      }),
      defineMenu('sandbox.menu.categories', {
        title: sandboxCategoriesMenuTitle,
        path: '/sandbox/categories',
        sequence: 20,
        defaultRoles: ['auth.admin'],
      }),
      defineMenu('sandbox.menu.tags', {
        title: sandboxTagsMenuTitle,
        path: '/sandbox/tags',
        sequence: 30,
        defaultRoles: ['auth.admin'],
      }),
    ],
  }),
];
