// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { RouteRecordRaw } from 'vue-router';
import { defineRoute } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';
import '../views/property_definition_actions';

const { _lt } = createTranslate('web', { scope: 'web/route/propertyDefinitionRoutes' });

export const propertyDefinitionListComponent = () => import('../pages/PropertyDefinitionList.vue');
export const propertyDefinitionFormComponent = () => import('../pages/PropertyDefinition.vue');

export const propertyDefinitionRoutes: RouteRecordRaw[] = [
  defineRoute('web.route.property_definition_list', {
    sequence: 50,
    title: _lt('Property Definitions'),
    path: 'web/property-definitions/web',
    name: 'PropertyDefinitionList_web',
    component: propertyDefinitionListComponent,
    actions: [
      'web.action.property_definition_create',
      'web.action.property_definition_edit',
      'web.action.property_definition_delete',
      'web.action.property_definition_copy',
    ],
    requires: [{ model: 'web.PropertyDefinition', method: 'Search' }, { model: 'web.PropertyDefinition', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, propertyDefinitionApplication: 'web', pageKind: 'collection', model: 'web.PropertyDefinition', viewKind: 'list', modelRouteScope: { application: 'web' } },
  }),

  defineRoute('web.route.property_definition_create', {
    sequence: 51,
    title: _lt('New Property Definition'),
    path: 'web/property-definitions/web/new',
    name: 'PropertyDefinitionCreate_web',
    component: propertyDefinitionFormComponent,
    actions: [
      'web.action.property_definition_create',
      'web.action.property_definition_edit',
      'web.action.property_definition_delete',
      'web.action.property_definition_copy',
    ],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, propertyDefinitionApplication: 'web', pageKind: 'create', model: 'web.PropertyDefinition', modelRouteScope: { application: 'web' } },
  }),
  defineRoute('web.route.property_definition_detail', {
    sequence: 52,
    title: _lt('Property Definition'),
    path: 'web/property-definitions/web/:id',
    name: 'PropertyDefinitionDetail_web',
    component: propertyDefinitionFormComponent,
    actions: [
      'web.action.property_definition_create',
      'web.action.property_definition_edit',
      'web.action.property_definition_delete',
      'web.action.property_definition_copy',
    ],
    requires: [{ model: 'web.PropertyDefinition', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, propertyDefinitionApplication: 'web', pageKind: 'record', model: 'web.PropertyDefinition', modelRouteScope: { application: 'web' } },
  }),
];
