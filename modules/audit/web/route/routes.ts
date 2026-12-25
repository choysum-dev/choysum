// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { RouteRecordRaw } from 'vue-router';
import { defineRoute } from '@/core/web/resource';
import '../views/settings_actions';
import { createTranslate } from '@/web/web/i18n';
import {
  terminologyDetailComponent,
  appSettingFormComponent, appSettingListComponent, terminologyListComponent } from '@/web/web/route';

const { _lt } = createTranslate('audit', { scope: 'web/route/routes' });

/** Route table for the auth.admin RecordEvent browser and settings catalogs. */
export const auditRoutes: RouteRecordRaw[] = [
  defineRoute('audit.route.record_event_list', {
    sequence: 10,
    title: _lt('Record Events'),
    path: 'audit/record-events',
    name: 'RecordEventList',
    component: () => import('../pages/RecordEventList.vue'),
    actions: ['audit.action.record_event_open_detail'],
    requires: [{ model: 'audit.RecordEvent', method: 'Search' }, { model: 'audit.RecordEvent', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'audit.RecordEvent', viewKind: 'list',},
  }),
  defineRoute('audit.route.record_event_detail', {
    sequence: 20,
    title: _lt('Record Event'),
    path: 'audit/record-events/:id',
    name: 'RecordEventDetail',
    component: () => import('../pages/RecordEvent.vue'),
    actions: ['audit.action.record_event_open_detail'],
    requires: [{ model: 'audit.RecordEvent', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'audit.RecordEvent',},
  }),
  defineRoute('audit.route.app_setting_list', {
    sequence: 70,
    title: _lt('Parameters'),
    path: 'web/app-settings/audit',
    name: 'AppSettingList_audit',
    component: appSettingListComponent,
    actions: [
      'audit.action.app_setting_create',
      'audit.action.app_setting_edit',
      'audit.action.app_setting_delete',
      'audit.action.app_setting_copy',
    ],
    requires: [{ model: 'audit.AppSetting', method: 'Search' }, { model: 'audit.AppSetting', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, appSettingApplication: 'audit', pageKind: 'collection', model: 'audit.AppSetting', viewKind: 'list', modelRouteScope: { application: 'audit' },},
  }),
  defineRoute('audit.route.terminology_list', {
    sequence: 40,
    title: _lt('Translations'),
    path: 'web/terminology/audit',
    name: 'TranslationTermList_audit',
    component: terminologyListComponent,
    actions: ['audit.action.translation_term_edit'],
    requires: [{ model: 'audit.TranslationTerm', method: 'Search' }, { model: 'audit.TranslationTerm', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, terminologyApplication: 'audit', pageKind: 'collection', model: 'audit.TranslationTerm', viewKind: 'list', modelRouteScope: { application: 'audit' },},
  }),
  defineRoute('audit.route.app_setting_create', {
    sequence: 71,
    title: _lt('New Parameter'),
    path: 'web/app-settings/audit/new',
    name: 'AppSettingCreate_audit',
    component: appSettingFormComponent,
    actions: [
      'audit.action.app_setting_create',
      'audit.action.app_setting_edit',
      'audit.action.app_setting_delete',
      'audit.action.app_setting_copy',
    ],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, appSettingApplication: 'audit', pageKind: 'create', model: 'audit.AppSetting', modelRouteScope: { application: 'audit' } },
  }),
  defineRoute('audit.route.app_setting_detail', {
    sequence: 72,
    title: _lt('Parameter'),
    path: 'web/app-settings/audit/:id',
    name: 'AppSettingDetail_audit',
    component: appSettingFormComponent,
    actions: [
      'audit.action.app_setting_create',
      'audit.action.app_setting_edit',
      'audit.action.app_setting_delete',
      'audit.action.app_setting_copy',
    ],
    requires: [{ model: 'audit.AppSetting', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, appSettingApplication: 'audit', pageKind: 'record', model: 'audit.AppSetting', modelRouteScope: { application: 'audit' } },
  }),

  defineRoute('audit.route.terminology_detail', {
    sequence: 60,
    title: _lt('Translation Details'),
    path: 'web/terminology/audit/:id',
    name: 'TranslationTermDetail_audit',
    component: terminologyDetailComponent,
    actions: ['audit.action.translation_term_edit'],
    requires: [{ model: 'audit.TranslationTerm', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, terminologyApplication: 'audit', pageKind: 'record', model: 'audit.TranslationTerm', modelRouteScope: { application: 'audit' } },
  }),

];
