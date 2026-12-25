// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { RouteRecordRaw } from 'vue-router';
import { defineRoute } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';
import '../views/field_default_actions';

const { _lt } = createTranslate('web', { scope: 'web/route/fieldDefaultRoutes' });

export const fieldDefaultListComponent = () => import('../pages/FieldDefaultList.vue');
export const fieldDefaultFormComponent = () => import('../pages/FieldDefault.vue');

export const fieldDefaultRoutes: RouteRecordRaw[] = [
  defineRoute('web.route.field_default_list', {
    sequence: 60,
    title: _lt('Field Defaults'),
    path: 'web/field-defaults/web',
    name: 'FieldDefaultList_web',
    component: fieldDefaultListComponent,
    actions: [
      'web.action.field_default_create',
      'web.action.field_default_edit',
      'web.action.field_default_delete',
      'web.action.field_default_copy',
    ],
    requires: [{ model: 'web.FieldDefault', method: 'Search' }, { model: 'web.FieldDefault', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, fieldDefaultApplication: 'web', pageKind: 'collection', model: 'web.FieldDefault', viewKind: 'list', modelRouteScope: { application: 'web' } },
  }),

  defineRoute('web.route.field_default_create', {
    sequence: 61,
    title: _lt('New Field Default'),
    path: 'web/field-defaults/web/new',
    name: 'FieldDefaultCreate_web',
    component: fieldDefaultFormComponent,
    actions: [
      'web.action.field_default_create',
      'web.action.field_default_edit',
      'web.action.field_default_delete',
      'web.action.field_default_copy',
    ],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, fieldDefaultApplication: 'web', pageKind: 'create', model: 'web.FieldDefault', modelRouteScope: { application: 'web' } },
  }),
  defineRoute('web.route.field_default_detail', {
    sequence: 62,
    title: _lt('Field Default'),
    path: 'web/field-defaults/web/:id',
    name: 'FieldDefaultDetail_web',
    component: fieldDefaultFormComponent,
    actions: [
      'web.action.field_default_create',
      'web.action.field_default_edit',
      'web.action.field_default_delete',
      'web.action.field_default_copy',
    ],
    requires: [{ model: 'web.FieldDefault', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, fieldDefaultApplication: 'web', pageKind: 'record', model: 'web.FieldDefault', modelRouteScope: { application: 'web' } },
  }),
];
