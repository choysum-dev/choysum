// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { RouteRecordRaw } from 'vue-router';
import { defineRoute } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';
import {
  appSettingListComponent,
  fieldDefaultListComponent,
  propertyDefinitionListComponent,
  terminologyListComponent,
} from '@/web/web/route';

const { _lt } = createTranslate('partner', { scope: 'web/route/routes' });

/**
 * Route table for the partner management pages.
 */
export const partnerRoutes: RouteRecordRaw[] = [
  defineRoute('partner.route.partner_list', {
    sequence: 10,
    title: _lt('Partner List'),
    path: 'partner/partners',
    name: 'PartnerList',
    component: () => import('../pages/PartnerList.vue'),
    actions: [
      'partner.action.partner_create',
      'partner.action.partner_edit',
      'partner.action.partner_delete',
      'partner.action.partner_restore',
      'partner.action.partner_copy',
      'partner.action.partner_open_detail',
    ],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'partner.Partner', viewKind: 'list',},
  }),
  defineRoute('partner.route.partner_detail', {
    sequence: 20,
    title: _lt('Partner Detail'),
    path: 'partner/partners/:id',
    name: 'PartnerDetail',
    component: () => import('../pages/Partner.vue'),
    actions: ['partner.action.partner_create', 'partner.action.partner_edit', 'partner.action.partner_delete', 'partner.action.partner_restore', 'partner.action.partner_copy'],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'partner.Partner',},
  }),
  defineRoute('partner.route.partner_create', {
    sequence: 30,
    title: _lt('New Partner'),
    path: 'partner/partners/new',
    name: 'PartnerCreate',
    component: () => import('../pages/Partner.vue'),
    actions: ['partner.action.partner_create', 'partner.action.partner_edit', 'partner.action.partner_delete', 'partner.action.partner_restore', 'partner.action.partner_copy'],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'partner.Partner',},
  }),
  defineRoute('partner.route.terminology_list', {
    sequence: 40,
    title: _lt('Translations'),
    path: 'web/terminology/partner',
    name: 'TranslationTermList_partner',
    component: terminologyListComponent,
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, terminologyApplication: 'partner', pageKind: 'collection', model: 'partner.TranslationTerm', viewKind: 'list', modelRouteScope: { application: 'partner' },},
  }),
  defineRoute('partner.route.property_definition_list', {
    sequence: 50,
    title: _lt('Property Definitions'),
    path: 'web/property-definitions/partner',
    name: 'PropertyDefinitionList_partner',
    component: propertyDefinitionListComponent,
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, propertyDefinitionApplication: 'partner', pageKind: 'collection', model: 'partner.PropertyDefinition', viewKind: 'list', modelRouteScope: { application: 'partner' },},
  }),
  defineRoute('partner.route.field_default_list', {
    sequence: 60,
    title: _lt('Field Defaults'),
    path: 'web/field-defaults/partner',
    name: 'FieldDefaultList_partner',
    component: fieldDefaultListComponent,
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, fieldDefaultApplication: 'partner', pageKind: 'collection', model: 'partner.FieldDefault', viewKind: 'list', modelRouteScope: { application: 'partner' },},
  }),
  defineRoute('partner.route.app_setting_list', {
    sequence: 70,
    title: _lt('Parameters'),
    path: 'web/app-settings/partner',
    name: 'AppSettingList_partner',
    component: appSettingListComponent,
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, appSettingApplication: 'partner', pageKind: 'collection', model: 'partner.AppSetting', viewKind: 'list', modelRouteScope: { application: 'partner' },},
  }),
];
