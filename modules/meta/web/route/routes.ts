// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { RouteRecordRaw, type RouteLocationNormalized } from 'vue-router';
import { defineRoute } from '@/core/web/resource';
import '../views/settings_actions';
import { createTranslate } from '@/web/web/i18n';
import {
  terminologyDetailComponent,
  appSettingFormComponent,
  fieldDefaultFormComponent,
  propertyDefinitionFormComponent,
  appSettingListComponent,
  fieldDefaultListComponent,
  propertyDefinitionListComponent,
  terminologyListComponent,
} from '@/web/web/route';

const { _lt } = createTranslate('meta', { scope: 'web/route/routes' });

/**
 * Route table for the meta module management surfaces.
 * Catalog kanban + list + show + operation deep-link.
 */
export const metaRoutes: RouteRecordRaw[] = [
  defineRoute('meta.route.module_catalog', {
    sequence: 10,
    title: _lt('Catalog'),
    path: 'meta/modules',
    name: 'MetaModuleCatalog',
    component: () => import('../pages/ModuleCatalogKanban.vue'),
    actions: [
      'meta.action.module_install',
      'meta.action.module_upgrade',
      'meta.action.module_uninstall',
      'meta.action.module_sync',
      'meta.action.module_load_demo',
    ],
    defaultRoles: ['auth.admin'],
    // Catalog list; Plan/Apply/RequestSync stay gated by action requires.
    requires: [{ model: 'meta.MetaModuleCatalog', method: 'Search' }, { model: 'meta.MetaModuleCatalog', method: 'Count' }],
    meta: {
      keepAlive: true,
      requiresAuth: true,
      viewKind: 'kanban',
      defaultGroups: [],
      pageKind: 'collection',
      model: 'meta.MetaModuleCatalog',
    },
  }),
  // Static /list before /:name so "list" is never captured as a module name.
  defineRoute('meta.route.module_catalog_list', {
    sequence: 11,
    title: _lt('Module List'),
    path: 'meta/modules/list',
    name: 'MetaModuleCatalogList',
    component: () => import('../pages/ModuleCatalogList.vue'),
    actions: [
      'meta.action.module_install',
      'meta.action.module_upgrade',
      'meta.action.module_uninstall',
      'meta.action.module_sync',
      'meta.action.module_load_demo',
    ],
    defaultRoles: ['auth.admin'],
    requires: [{ model: 'meta.MetaModuleCatalog', method: 'Search' }, { model: 'meta.MetaModuleCatalog', method: 'Count' }],
    meta: {
      requiresAuth: true,
      viewKind: 'list',
      defaultGroups: [],
      pageKind: 'collection',
      model: 'meta.MetaModuleCatalog',
    },
  }),
  // More specific path (operations/:id). Bare /meta/modules/operations still matches :name.
  defineRoute('meta.route.module_operation', {
    sequence: 12,
    title: _lt('Module Operation'),
    path: 'meta/modules/operations/:id',
    name: 'MetaModuleOperationDeepLink',
    component: () => import('../pages/ModuleCatalogKanban.vue'),
    actions: [
      'meta.action.module_install',
      'meta.action.module_upgrade',
      'meta.action.module_uninstall',
      'meta.action.module_sync',
      'meta.action.module_load_demo',
    ],
    defaultRoles: ['auth.admin'],
    requires: [{ model: 'meta.MetaModuleCatalog', method: 'Search' }, { model: 'meta.MetaModuleOperation', method: 'Browse' }],
    meta: {
      requiresAuth: true,
      viewKind: 'kanban',
      defaultGroups: [],
      // No model/pageKind (would duplicate catalog kanban in the index).
      // ViewSwitcher escape: ModuleCatalogKanbanView option.to when !meta.model.
    },
  }),
  defineRoute('meta.route.module_show', {
    sequence: 13,
    title: _lt('Module'),
    path: 'meta/modules/:name',
    name: 'MetaModuleShow',
    component: () => import('../pages/ModuleCatalog.vue'),
    actions: [
      'meta.action.module_install',
      'meta.action.module_upgrade',
      'meta.action.module_uninstall',
      'meta.action.module_sync',
      'meta.action.module_load_demo',
    ],
    defaultRoles: ['auth.admin'],
    // Show loads one catalog row; mutation actions stay gated by action requires.
    requires: [{ model: 'meta.MetaModuleCatalog', method: 'Search' }, { model: 'meta.MetaModuleCatalog', method: 'Browse' }],
    meta: {
      requiresAuth: true,
      // Dynamic name crumb; blank pageTitleText so static Module term does not win.
      pageTitle: (route: RouteLocationNormalized) =>
        String(route.params?.name || '').trim() || 'Module',
      pageTitleText: '' as any, pageKind: 'record', model: 'meta.MetaModuleCatalog',},
  }),

  defineRoute('meta.route.terminology_list', {
    sequence: 40,
    title: _lt('Translations'),
    path: 'web/terminology/meta',
    name: 'TranslationTermList_meta',
    component: terminologyListComponent,
    actions: ['meta.action.translation_term_edit'],
    requires: [{ model: 'meta.TranslationTerm', method: 'Search' }, { model: 'meta.TranslationTerm', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, terminologyApplication: 'meta', pageKind: 'collection', model: 'meta.TranslationTerm', viewKind: 'list', modelRouteScope: { application: 'meta' },},
  }),
  defineRoute('meta.route.property_definition_list', {
    sequence: 50,
    title: _lt('Property Definitions'),
    path: 'web/property-definitions/meta',
    name: 'PropertyDefinitionList_meta',
    component: propertyDefinitionListComponent,
    actions: [
      'meta.action.property_definition_create',
      'meta.action.property_definition_edit',
      'meta.action.property_definition_delete',
      'meta.action.property_definition_copy',
    ],
    requires: [{ model: 'meta.PropertyDefinition', method: 'Search' }, { model: 'meta.PropertyDefinition', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, propertyDefinitionApplication: 'meta', pageKind: 'collection', model: 'meta.PropertyDefinition', viewKind: 'list', modelRouteScope: { application: 'meta' },},
  }),
  defineRoute('meta.route.field_default_list', {
    sequence: 60,
    title: _lt('Field Defaults'),
    path: 'web/field-defaults/meta',
    name: 'FieldDefaultList_meta',
    component: fieldDefaultListComponent,
    actions: [
      'meta.action.field_default_create',
      'meta.action.field_default_edit',
      'meta.action.field_default_delete',
      'meta.action.field_default_copy',
    ],
    requires: [{ model: 'meta.FieldDefault', method: 'Search' }, { model: 'meta.FieldDefault', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, fieldDefaultApplication: 'meta', pageKind: 'collection', model: 'meta.FieldDefault', viewKind: 'list', modelRouteScope: { application: 'meta' },},
  }),
  defineRoute('meta.route.app_setting_list', {
    sequence: 70,
    title: _lt('Parameters'),
    path: 'web/app-settings/meta',
    name: 'AppSettingList_meta',
    component: appSettingListComponent,
    actions: [
      'meta.action.app_setting_create',
      'meta.action.app_setting_edit',
      'meta.action.app_setting_delete',
      'meta.action.app_setting_copy',
    ],
    requires: [{ model: 'meta.AppSetting', method: 'Search' }, { model: 'meta.AppSetting', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, appSettingApplication: 'meta', pageKind: 'collection', model: 'meta.AppSetting', viewKind: 'list', modelRouteScope: { application: 'meta' },},
  }),
  // Owner=meta MetaModelData ledger: read-only List + detail (no /new).
  defineRoute('meta.route.external_id_list', {
    sequence: 80,
    title: _lt('External IDs'),
    path: 'web/external-ids',
    name: 'MetaModelDataList',
    component: () => import('../pages/MetaModelDataList.vue'),
    actions: [],
    requires: [{ model: 'meta.MetaModelData', method: 'Search' }, { model: 'meta.MetaModelData', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'meta.MetaModelData', viewKind: 'list' },
  }),
  defineRoute('meta.route.external_id_detail', {
    sequence: 81,
    title: _lt('External ID'),
    path: 'web/external-ids/:id',
    name: 'MetaModelDataDetail',
    component: () => import('../pages/MetaModelData.vue'),
    actions: [],
    requires: [{ model: 'meta.MetaModelData', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'meta.MetaModelData' },
  }),
  // Catalog source snapshot ledger: read-only List + detail (no /new).
  defineRoute('meta.route.source_snapshot_list', {
    sequence: 82,
    title: _lt('Source Snapshots'),
    path: 'web/source-snapshots',
    name: 'MetaModuleSourceSnapshotList',
    component: () => import('../pages/MetaModuleSourceSnapshotList.vue'),
    actions: [],
    requires: [{ model: 'meta.MetaModuleSourceSnapshot', method: 'Search' }, { model: 'meta.MetaModuleSourceSnapshot', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'meta.MetaModuleSourceSnapshot', viewKind: 'list' },
  }),
  defineRoute('meta.route.source_snapshot_detail', {
    sequence: 83,
    title: _lt('Source Snapshot'),
    path: 'web/source-snapshots/:id',
    name: 'MetaModuleSourceSnapshotDetail',
    component: () => import('../pages/MetaModuleSourceSnapshot.vue'),
    actions: [],
    requires: [{ model: 'meta.MetaModuleSourceSnapshot', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'meta.MetaModuleSourceSnapshot' },
  }),
  defineRoute('meta.route.property_definition_create', {
    sequence: 51,
    title: _lt('New Property Definition'),
    path: 'web/property-definitions/meta/new',
    name: 'PropertyDefinitionCreate_meta',
    component: propertyDefinitionFormComponent,
    actions: [
      'meta.action.property_definition_create',
      'meta.action.property_definition_edit',
      'meta.action.property_definition_delete',
      'meta.action.property_definition_copy',
    ],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, propertyDefinitionApplication: 'meta', pageKind: 'create', model: 'meta.PropertyDefinition', modelRouteScope: { application: 'meta' } },
  }),
  defineRoute('meta.route.property_definition_detail', {
    sequence: 52,
    title: _lt('Property Definition'),
    path: 'web/property-definitions/meta/:id',
    name: 'PropertyDefinitionDetail_meta',
    component: propertyDefinitionFormComponent,
    actions: [
      'meta.action.property_definition_create',
      'meta.action.property_definition_edit',
      'meta.action.property_definition_delete',
      'meta.action.property_definition_copy',
    ],
    requires: [{ model: 'meta.PropertyDefinition', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, propertyDefinitionApplication: 'meta', pageKind: 'record', model: 'meta.PropertyDefinition', modelRouteScope: { application: 'meta' } },
  }),

  defineRoute('meta.route.field_default_create', {
    sequence: 61,
    title: _lt('New Field Default'),
    path: 'web/field-defaults/meta/new',
    name: 'FieldDefaultCreate_meta',
    component: fieldDefaultFormComponent,
    actions: [
      'meta.action.field_default_create',
      'meta.action.field_default_edit',
      'meta.action.field_default_delete',
      'meta.action.field_default_copy',
    ],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, fieldDefaultApplication: 'meta', pageKind: 'create', model: 'meta.FieldDefault', modelRouteScope: { application: 'meta' } },
  }),
  defineRoute('meta.route.field_default_detail', {
    sequence: 62,
    title: _lt('Field Default'),
    path: 'web/field-defaults/meta/:id',
    name: 'FieldDefaultDetail_meta',
    component: fieldDefaultFormComponent,
    actions: [
      'meta.action.field_default_create',
      'meta.action.field_default_edit',
      'meta.action.field_default_delete',
      'meta.action.field_default_copy',
    ],
    requires: [{ model: 'meta.FieldDefault', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, fieldDefaultApplication: 'meta', pageKind: 'record', model: 'meta.FieldDefault', modelRouteScope: { application: 'meta' } },
  }),

  defineRoute('meta.route.app_setting_create', {
    sequence: 71,
    title: _lt('New Parameter'),
    path: 'web/app-settings/meta/new',
    name: 'AppSettingCreate_meta',
    component: appSettingFormComponent,
    actions: [
      'meta.action.app_setting_create',
      'meta.action.app_setting_edit',
      'meta.action.app_setting_delete',
      'meta.action.app_setting_copy',
    ],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, appSettingApplication: 'meta', pageKind: 'create', model: 'meta.AppSetting', modelRouteScope: { application: 'meta' } },
  }),
  defineRoute('meta.route.app_setting_detail', {
    sequence: 72,
    title: _lt('Parameter'),
    path: 'web/app-settings/meta/:id',
    name: 'AppSettingDetail_meta',
    component: appSettingFormComponent,
    actions: [
      'meta.action.app_setting_create',
      'meta.action.app_setting_edit',
      'meta.action.app_setting_delete',
      'meta.action.app_setting_copy',
    ],
    requires: [{ model: 'meta.AppSetting', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, appSettingApplication: 'meta', pageKind: 'record', model: 'meta.AppSetting', modelRouteScope: { application: 'meta' } },
  }),

  defineRoute('meta.route.terminology_detail', {
    sequence: 60,
    title: _lt('Translation Details'),
    path: 'web/terminology/meta/:id',
    name: 'TranslationTermDetail_meta',
    component: terminologyDetailComponent,
    actions: ['meta.action.translation_term_edit'],
    requires: [{ model: 'meta.TranslationTerm', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, terminologyApplication: 'meta', pageKind: 'record', model: 'meta.TranslationTerm', modelRouteScope: { application: 'meta' } },
  }),

];
