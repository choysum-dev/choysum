// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { RouteRecordRaw } from 'vue-router';
import { defineRoute } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';
import '../views/app_setting_actions';

const { _lt } = createTranslate('web', { scope: 'web/route/appSettingRoutes' });

export const appSettingListComponent = () => import('../pages/AppSettingList.vue');
export const appSettingFormComponent = () => import('../pages/AppSetting.vue');

export const appSettingRoutes: RouteRecordRaw[] = [
  defineRoute('web.route.app_setting_list', {
    sequence: 70,
    title: _lt('Parameters'),
    path: 'web/app-settings/web',
    name: 'AppSettingList_web',
    component: appSettingListComponent,
    actions: [
      'web.action.app_setting_create',
      'web.action.app_setting_edit',
      'web.action.app_setting_delete',
      'web.action.app_setting_copy',
    ],
    requires: [{ model: 'web.AppSetting', method: 'Search' }, { model: 'web.AppSetting', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, appSettingApplication: 'web', pageKind: 'collection', model: 'web.AppSetting', viewKind: 'list', modelRouteScope: { application: 'web' } },
  }),

  defineRoute('web.route.app_setting_create', {
    sequence: 71,
    title: _lt('New Parameter'),
    path: 'web/app-settings/web/new',
    name: 'AppSettingCreate_web',
    component: appSettingFormComponent,
    actions: [
      'web.action.app_setting_create',
      'web.action.app_setting_edit',
      'web.action.app_setting_delete',
      'web.action.app_setting_copy',
    ],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, appSettingApplication: 'web', pageKind: 'create', model: 'web.AppSetting', modelRouteScope: { application: 'web' } },
  }),
  defineRoute('web.route.app_setting_detail', {
    sequence: 72,
    title: _lt('Parameter'),
    path: 'web/app-settings/web/:id',
    name: 'AppSettingDetail_web',
    component: appSettingFormComponent,
    actions: [
      'web.action.app_setting_create',
      'web.action.app_setting_edit',
      'web.action.app_setting_delete',
      'web.action.app_setting_copy',
    ],
    requires: [{ model: 'web.AppSetting', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, appSettingApplication: 'web', pageKind: 'record', model: 'web.AppSetting', modelRouteScope: { application: 'web' } },
  }),
];
