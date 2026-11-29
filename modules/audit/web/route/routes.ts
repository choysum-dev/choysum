// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { RouteRecordRaw } from 'vue-router';
import { defineRoute } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';
import { appSettingListComponent, terminologyListComponent } from '@/web/web/route';

const { _lt } = createTranslate('audit', { scope: 'web/route/routes' });

/** Route table for the sys.admin FieldChange browser and settings catalogs. */
export const auditRoutes: RouteRecordRaw[] = [
  defineRoute('audit.route.field_change_list', {
    sequence: 10,
    title: _lt('Field Changes'),
    path: 'audit/field-changes',
    name: 'FieldChangeList',
    component: () => import('../pages/FieldChangeList.vue'),
    actions: ['audit.action.field_change_open_detail'],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true },
  }),
  defineRoute('audit.route.field_change_detail', {
    sequence: 20,
    title: _lt('Field Change'),
    path: 'audit/field-changes/:id',
    name: 'FieldChangeDetail',
    component: () => import('../pages/FieldChange.vue'),
    actions: ['audit.action.field_change_open_detail'],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true },
  }),
  defineRoute('audit.route.app_setting_list', {
    sequence: 70,
    title: _lt('Parameters'),
    path: 'web/app-settings/audit',
    name: 'AppSettingList_audit',
    component: appSettingListComponent,
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, appSettingApplication: 'audit' },
  }),
  defineRoute('audit.route.terminology_list', {
    sequence: 40,
    title: _lt('Translations'),
    path: 'web/terminology/audit',
    name: 'TranslationTermList_audit',
    component: terminologyListComponent,
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, terminologyApplication: 'audit' },
  }),
];
