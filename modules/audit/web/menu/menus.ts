// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { MenuItem } from '@/core/web/menu';
import { defineMenu } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('audit', { scope: 'web/menu/menus' });

/** Settings → audit: platform catalogs then Record Events. */
export const auditSettingsAppMenu: MenuItem = defineMenu('audit.menu.settings_app', {
  // Settings app row is the application id; do not wrap in _lt.
  title: 'audit',
  sequence: 25,
  parentMenu: 'web.menu.settings',
  defaultRoles: ['auth.admin'],
  children: [
    defineMenu('audit.menu.app_settings_parameters', {
      title: _lt('Parameters'),
      path: '/web/app-settings/audit',
      sequence: 10,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('audit.menu.terminology', {
      title: _lt('Translations'),
      path: '/web/terminology/audit',
      sequence: 20,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('audit.menu.record_event_list', {
      title: _lt('Record Events'),
      path: '/audit/record-events',
      sequence: 30,
      defaultRoles: ['auth.admin'],
    }),
  ],
});
