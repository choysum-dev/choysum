// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { MenuItem } from '@/core/web/menu';
import { defineMenu } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('task', { scope: 'web/menu/menus' });

/** Settings → task: platform catalogs then Schedules, Jobs, and Data Transfer Jobs. */
export const taskSettingsAppMenu: MenuItem = defineMenu('task.menu.settings_app', {
  // Settings app row is the application id; do not wrap in _lt.
  title: 'task',
  sequence: 32,
  parentMenu: 'web.menu.settings',
  defaultRoles: ['auth.admin'],
  children: [
    defineMenu('task.menu.app_settings_parameters', {
      title: _lt('Parameters'),
      path: '/web/app-settings/task',
      sequence: 10,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('task.menu.terminology', {
      title: _lt('Translations'),
      path: '/web/terminology/task',
      sequence: 20,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('task.menu.property_definitions', {
      title: _lt('Property Definitions'),
      path: '/web/property-definitions/task',
      sequence: 40,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('task.menu.field_defaults', {
      title: _lt('Field Defaults'),
      path: '/web/field-defaults/task',
      sequence: 50,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('task.menu.schedule_list', {
      title: _lt('Schedules'),
      path: '/task/schedules',
      sequence: 60,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('task.menu.job_list', {
      title: _lt('Jobs'),
      path: '/task/jobs',
      sequence: 70,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('task.menu.data_transfer_job_list', {
      title: _lt('Data Transfer Jobs'),
      path: '/task/data-transfer-jobs',
      sequence: 80,
      defaultRoles: ['auth.admin'],
    }),
  ],
});
