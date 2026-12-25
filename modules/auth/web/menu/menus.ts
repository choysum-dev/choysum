// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { type MenuItem } from '@/core/web/menu';
import { defineMenu } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';
import { UserCog } from 'lucide-vue-next';

const { _lt } = createTranslate('auth', { scope: 'web/menu/menus' });

/**
 * Auth module menu definitions.
 *
 * Keep menu visibility concerns separate from route registration.
 */
/** Settings → auth: Parameters then platform catalogs. */
export const authSettingsAppMenu: MenuItem = defineMenu('auth.menu.settings_app', {
  // Settings app row is the application id; do not wrap in _lt.
  title: 'auth',
  sequence: 20,
  parentMenu: 'web.menu.settings',
  defaultRoles: ['auth.admin'],
  children: [
    defineMenu('auth.menu.app_settings_parameters', {
      title: _lt('Parameters'),
      path: '/web/app-settings/auth',
      sequence: 10,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('auth.menu.terminology', {
      title: _lt('Translations'),
      path: '/web/terminology/auth',
      sequence: 30,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('auth.menu.property_definitions', {
      title: _lt('Property Definitions'),
      path: '/web/property-definitions/auth',
      sequence: 40,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('auth.menu.field_defaults', {
      title: _lt('Field Defaults'),
      path: '/web/field-defaults/auth',
      sequence: 50,
      defaultRoles: ['auth.admin'],
    }),
  ],
});

export const authMenus: MenuItem[] = [
  defineMenu('auth.menu.root', {
    title: _lt('Access Control'),
    sequence: 100,
    defaultRoles: ['auth.admin', 'auth.user'],
    icon: UserCog,
    children: [
      defineMenu('auth.menu.user_list', {
        title: _lt('Users'),
        path: '/auth/users',
        sequence: 10,
        defaultRoles: ['auth.admin', 'auth.user'],
      }),
      defineMenu('auth.menu.role_list', {
        title: _lt('Roles'),
        path: '/auth/roles',
        sequence: 20,
        defaultRoles: ['auth.admin'],
      }),
      // Pathless folder: cross-role / everyone authz fact rows.
      defineMenu('auth.menu.access_rules', {
        title: _lt('Access Rules'),
        sequence: 30,
        defaultRoles: ['auth.admin'],
        children: [
          defineMenu('auth.menu.user_role_list', {
            title: _lt('Role Grants'),
            path: '/auth/user-roles',
            sequence: 5,
            defaultRoles: ['auth.admin'],
          }),
          defineMenu('auth.menu.record_rule_list', {
            title: _lt('Records'),
            path: '/auth/record-rules',
            sequence: 10,
            defaultRoles: ['auth.admin'],
          }),
          defineMenu('auth.menu.field_rule_list', {
            title: _lt('Fields'),
            path: '/auth/field-rules',
            sequence: 20,
            defaultRoles: ['auth.admin'],
          }),
          defineMenu('auth.menu.method_access_list', {
            title: _lt('Methods'),
            path: '/auth/method-accesses',
            sequence: 30,
            defaultRoles: ['auth.admin'],
          }),
          defineMenu('auth.menu.ui_resource_grant_list', {
            title: _lt('UI Resources'),
            path: '/auth/ui-resource-grants',
            sequence: 40,
            defaultRoles: ['auth.admin'],
          }),
        ],
      }),
      defineMenu('auth.menu.session_list', {
        title: _lt('Login Sessions'),
        path: '/auth/sessions',
        sequence: 40,
        defaultRoles: ['auth.admin'],
      }),
      defineMenu('auth.menu.token_list', {
        title: _lt('Access Tokens'),
        path: '/auth/tokens',
        sequence: 50,
        defaultRoles: ['auth.admin'],
      }),
    ],
  }),
];
