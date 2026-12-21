// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { RouteRecordRaw } from 'vue-router';
import { defineRoute } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';
import {
  appSettingListComponent,
  fieldDefaultListComponent,
  propertyDefinitionListComponent,
  terminologyListComponent,
} from '@/web/web/route';

const { _lt } = createTranslate('auth', { scope: 'web/route/routes' });

/**
 * Auth-only routes that do not require the main application layout.
 */
export const authRoutes: RouteRecordRaw[] = [
  // Login page.
  defineRoute('auth.route.login', {
    title: _lt('Login'),
    path: 'login',
    name: 'login',
    component: () => import('../pages/Login.vue'),
    meta: {
      requiresAuth: false,
      navLoading: 'route',
    },
  }),

  // First-run setup page (SetupPending only; Ready redirects to login).
  defineRoute('auth.route.setup', {
    title: _lt('Initial Setup'),
    path: 'setup',
    name: 'setup',
    component: () => import('../pages/Setup.vue'),
    meta: {
      requiresAuth: false,
      navLoading: 'route',
    },
  }),

  // Logout page.
  defineRoute('auth.route.logout', {
    title: _lt('Logout'),
    path: 'logout',
    name: 'logout',
    component: () => import('../pages/Logout.vue'),
    meta: {
      requiresAuth: false,
      navLoading: 'route',
    },
  }),
];

/**
 * Auth application routes mounted under the authenticated layout.
 */
export const appRoutes: RouteRecordRaw[] = [
  defineRoute('auth.route.user_list', {
    sequence: 10,
    title: _lt('Users'),
    path: 'auth/users',
    name: 'UserList',
    component: () => import('../pages/UserList.vue'),
    actions: ['auth.action.user_create', 'auth.action.user_edit', 'auth.action.user_delete', 'auth.action.user_copy', 'auth.action.user_restore', 'auth.action.user_set_password'],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'auth.User', viewKind: 'list',},
  }),
  defineRoute('auth.route.user_detail', {
    sequence: 20,
    title: _lt('User'),
    path: 'auth/users/:id',
    name: 'UserDetail',
    component: () => import('../pages/User.vue'),
    actions: ['auth.action.user_create', 'auth.action.user_edit', 'auth.action.user_delete', 'auth.action.user_copy', 'auth.action.user_restore', 'auth.action.user_set_password'],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'auth.User',},
  }),
  defineRoute('auth.route.user_create', {
    sequence: 30,
    title: _lt('Create User'),
    path: 'auth/users/new',
    name: 'UserCreate',
    component: () => import('../pages/User.vue'),
    actions: ['auth.action.user_create', 'auth.action.user_edit', 'auth.action.user_delete', 'auth.action.user_copy', 'auth.action.user_restore', 'auth.action.user_set_password'],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'auth.User',},
  }),

  // Role routes.
  defineRoute('auth.route.role_list', {
    sequence: 10,
    title: _lt('Roles'),
    path: 'auth/roles',
    name: 'RoleList',
    component: () => import('../pages/RoleList.vue'),
    actions: ['auth.action.role_create', 'auth.action.role_edit', 'auth.action.role_delete', 'auth.action.role_restore', 'auth.action.role_copy'],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'auth.Role', viewKind: 'list',},
  }),
  defineRoute('auth.route.role_detail', {
    sequence: 20,
    title: _lt('Role'),
    path: 'auth/roles/:id',
    name: 'RoleDetail',
    component: () => import('../pages/Role.vue'),
    actions: ['auth.action.role_create', 'auth.action.role_edit', 'auth.action.role_delete', 'auth.action.role_restore', 'auth.action.role_copy'],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'auth.Role',},
  }),
  defineRoute('auth.route.role_create', {
    sequence: 30,
    title: _lt('Create Role'),
    path: 'auth/roles/new',
    name: 'RoleCreate',
    component: () => import('../pages/Role.vue'),
    actions: ['auth.action.role_create', 'auth.action.role_edit', 'auth.action.role_delete', 'auth.action.role_restore', 'auth.action.role_copy'],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'auth.Role',},
  }),
  defineRoute('auth.route.session_list', {
    sequence: 10,
    title: _lt('Login Sessions'),
    path: 'auth/sessions',
    name: 'SessionList',
    component: () => import('../pages/SessionList.vue'),
    actions: ['auth.action.session_create', 'auth.action.session_edit', 'auth.action.session_delete', 'auth.action.session_restore'],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'auth.Session', viewKind: 'list',},
  }),
  defineRoute('auth.route.session_detail', {
    sequence: 20,
    title: _lt('Login Session'),
    path: 'auth/sessions/:id',
    name: 'SessionDetail',
    component: () => import('../pages/Session.vue'),
    actions: ['auth.action.session_create', 'auth.action.session_edit', 'auth.action.session_delete', 'auth.action.session_restore'],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'auth.Session',},
  }),
  defineRoute('auth.route.session_create', {
    sequence: 30,
    title: _lt('Create Login Session'),
    path: 'auth/sessions/new',
    name: 'SessionCreate',
    component: () => import('../pages/Session.vue'),
    actions: ['auth.action.session_create', 'auth.action.session_edit', 'auth.action.session_delete', 'auth.action.session_restore'],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'auth.Session',},
  }),

  // Token routes.
  defineRoute('auth.route.token_list', {
    sequence: 10,
    title: _lt('Access Tokens'),
    path: 'auth/tokens',
    name: 'TokenList',
    component: () => import('../pages/TokenList.vue'),
    actions: ['auth.action.token_create', 'auth.action.token_edit', 'auth.action.token_delete', 'auth.action.token_restore'],
    defaultRoles: ['sys.admin'],
    meta: {
      requiresAuth: true,
      viewKind: 'list',
      defaultGroups: [],
      pageKind: 'collection',
      model: 'auth.Token',
    },
  }),
  defineRoute('auth.route.token_detail', {
    sequence: 20,
    title: _lt('Access Token'),
    path: 'auth/tokens/:id',
    name: 'TokenDetail',
    component: () => import('../pages/Token.vue'),
    actions: ['auth.action.token_create', 'auth.action.token_edit', 'auth.action.token_delete', 'auth.action.token_restore'],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'auth.Token',},
  }),
  defineRoute('auth.route.token_create', {
    sequence: 30,
    title: _lt('Create Access Token'),
    path: 'auth/tokens/new',
    name: 'TokenCreate',
    component: () => import('../pages/Token.vue'),
    actions: ['auth.action.token_create', 'auth.action.token_edit', 'auth.action.token_delete', 'auth.action.token_restore'],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'auth.Token',},
  }),
  defineRoute('auth.route.token_kanban', {
    sequence: 40,
    title: _lt('Token Board'),
    path: 'auth/tokens/kanban',
    name: 'TokenKanban',
    component: () => import('../pages/TokenKanban.vue'),
    actions: ['auth.action.token_create', 'auth.action.token_edit', 'auth.action.token_delete', 'auth.action.token_restore'],
    defaultRoles: ['sys.admin'],
    meta: {
      requiresAuth: true,
      viewKind: 'kanban',
      defaultGroups: ['Revoked'],
      pageKind: 'collection',
      model: 'auth.Token',
    },
  }),
  defineRoute('auth.route.token_chart', {
    sequence: 50,
    title: _lt('Token Chart'),
    path: 'auth/tokens/chart',
    name: 'TokenChart',
    component: () => import('../pages/TokenChart.vue'),
    actions: ['auth.action.token_create', 'auth.action.token_edit', 'auth.action.token_delete', 'auth.action.token_restore'],
    defaultRoles: ['sys.admin'],
    meta: {
      requiresAuth: true,
      viewKind: 'chart',
      defaultGroups: ['TokenType', 'Revoked'],
      pageKind: 'collection',
      model: 'auth.Token',
    },
  }),

  // Access-rule routes use flat paths under /auth/*.
  defineRoute('auth.route.record_rule_list', {
    sequence: 10,
    title: _lt('Records'),
    path: 'auth/record-rules',
    name: 'RecordRuleList',
    component: () => import('../pages/RoleRecordRuleList.vue'),
    actions: [
      'auth.action.role_record_rule_create',
      'auth.action.role_record_rule_edit',
      'auth.action.role_record_rule_delete',
      'auth.action.role_record_rule_restore',
      'auth.action.role_record_rule_copy',
    ],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'auth.RoleRecordRule', viewKind: 'list',},
  }),
  defineRoute('auth.route.record_rule_detail', {
    sequence: 20,
    title: _lt('Record'),
    path: 'auth/record-rules/:id',
    name: 'RecordRuleDetail',
    component: () => import('../pages/RoleRecordRule.vue'),
    actions: [
      'auth.action.role_record_rule_create',
      'auth.action.role_record_rule_edit',
      'auth.action.role_record_rule_delete',
      'auth.action.role_record_rule_restore',
      'auth.action.role_record_rule_copy',
    ],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'auth.RoleRecordRule',},
  }),
  defineRoute('auth.route.record_rule_create', {
    sequence: 30,
    title: _lt('Create Record'),
    path: 'auth/record-rules/new',
    name: 'RecordRuleCreate',
    component: () => import('../pages/RoleRecordRule.vue'),
    actions: [
      'auth.action.role_record_rule_create',
      'auth.action.role_record_rule_edit',
      'auth.action.role_record_rule_delete',
      'auth.action.role_record_rule_restore',
      'auth.action.role_record_rule_copy',
    ],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'auth.RoleRecordRule',},
  }),

  defineRoute('auth.route.field_rule_list', {
    sequence: 10,
    title: _lt('Fields'),
    path: 'auth/field-rules',
    name: 'FieldRuleList',
    component: () => import('../pages/RoleFieldRuleList.vue'),
    actions: [
      'auth.action.role_field_rule_create',
      'auth.action.role_field_rule_edit',
      'auth.action.role_field_rule_delete',
      'auth.action.role_field_rule_restore',
      'auth.action.role_field_rule_copy',
    ],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'auth.RoleFieldRule', viewKind: 'list',},
  }),
  defineRoute('auth.route.field_rule_detail', {
    sequence: 20,
    title: _lt('Field'),
    path: 'auth/field-rules/:id',
    name: 'FieldRuleDetail',
    component: () => import('../pages/RoleFieldRule.vue'),
    actions: [
      'auth.action.role_field_rule_create',
      'auth.action.role_field_rule_edit',
      'auth.action.role_field_rule_delete',
      'auth.action.role_field_rule_restore',
      'auth.action.role_field_rule_copy',
    ],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'auth.RoleFieldRule',},
  }),
  defineRoute('auth.route.field_rule_create', {
    sequence: 30,
    title: _lt('Create Field'),
    path: 'auth/field-rules/new',
    name: 'FieldRuleCreate',
    component: () => import('../pages/RoleFieldRule.vue'),
    actions: [
      'auth.action.role_field_rule_create',
      'auth.action.role_field_rule_edit',
      'auth.action.role_field_rule_delete',
      'auth.action.role_field_rule_restore',
      'auth.action.role_field_rule_copy',
    ],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'auth.RoleFieldRule',},
  }),

  defineRoute('auth.route.method_access_list', {
    sequence: 10,
    title: _lt('Methods'),
    path: 'auth/method-accesses',
    name: 'MethodAccessList',
    component: () => import('../pages/RoleMethodAccessList.vue'),
    actions: [
      'auth.action.role_method_access_create',
      'auth.action.role_method_access_edit',
      'auth.action.role_method_access_delete',
      'auth.action.role_method_access_restore',
      'auth.action.role_method_access_copy',
    ],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'auth.RoleMethodAccess', viewKind: 'list',},
  }),
  defineRoute('auth.route.method_access_detail', {
    sequence: 20,
    title: _lt('Method'),
    path: 'auth/method-accesses/:id',
    name: 'MethodAccessDetail',
    component: () => import('../pages/RoleMethodAccess.vue'),
    actions: [
      'auth.action.role_method_access_create',
      'auth.action.role_method_access_edit',
      'auth.action.role_method_access_delete',
      'auth.action.role_method_access_restore',
      'auth.action.role_method_access_copy',
    ],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'auth.RoleMethodAccess',},
  }),
  defineRoute('auth.route.method_access_create', {
    sequence: 30,
    title: _lt('Create Method'),
    path: 'auth/method-accesses/new',
    name: 'MethodAccessCreate',
    component: () => import('../pages/RoleMethodAccess.vue'),
    actions: [
      'auth.action.role_method_access_create',
      'auth.action.role_method_access_edit',
      'auth.action.role_method_access_delete',
      'auth.action.role_method_access_restore',
      'auth.action.role_method_access_copy',
    ],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'auth.RoleMethodAccess',},
  }),

  defineRoute('auth.route.ui_resource_grant_list', {
    sequence: 10,
    title: _lt('UI Resources'),
    path: 'auth/ui-resource-grants',
    name: 'UiResourceGrantList',
    component: () => import('../pages/RoleUiResourceList.vue'),
    actions: [
      'auth.action.role_ui_resource_create',
      'auth.action.role_ui_resource_edit',
      'auth.action.role_ui_resource_delete',
      'auth.action.role_ui_resource_restore',
      'auth.action.role_ui_resource_copy',
    ],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'auth.RoleUiResource', viewKind: 'list',},
  }),
  defineRoute('auth.route.ui_resource_grant_detail', {
    sequence: 20,
    title: _lt('UI Resource'),
    path: 'auth/ui-resource-grants/:id',
    name: 'UiResourceGrantDetail',
    component: () => import('../pages/RoleUiResource.vue'),
    actions: [
      'auth.action.role_ui_resource_create',
      'auth.action.role_ui_resource_edit',
      'auth.action.role_ui_resource_delete',
      'auth.action.role_ui_resource_restore',
      'auth.action.role_ui_resource_copy',
    ],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'auth.RoleUiResource',},
  }),
  defineRoute('auth.route.ui_resource_grant_create', {
    sequence: 30,
    title: _lt('Create UI Resource'),
    path: 'auth/ui-resource-grants/new',
    name: 'UiResourceGrantCreate',
    component: () => import('../pages/RoleUiResource.vue'),
    actions: [
      'auth.action.role_ui_resource_create',
      'auth.action.role_ui_resource_edit',
      'auth.action.role_ui_resource_delete',
      'auth.action.role_ui_resource_restore',
      'auth.action.role_ui_resource_copy',
    ],
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'auth.RoleUiResource',},
  }),

  defineRoute('auth.route.terminology_list', {
    sequence: 40,
    title: _lt('Translations'),
    path: 'web/terminology/auth',
    name: 'TranslationTermList_auth',
    component: terminologyListComponent,
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, terminologyApplication: 'auth', pageKind: 'collection', model: 'auth.TranslationTerm', viewKind: 'list', modelRouteScope: { application: 'auth' },},
  }),
  defineRoute('auth.route.property_definition_list', {
    sequence: 50,
    title: _lt('Property Definitions'),
    path: 'web/property-definitions/auth',
    name: 'PropertyDefinitionList_auth',
    component: propertyDefinitionListComponent,
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, propertyDefinitionApplication: 'auth', pageKind: 'collection', model: 'auth.PropertyDefinition', viewKind: 'list', modelRouteScope: { application: 'auth' },},
  }),
  defineRoute('auth.route.field_default_list', {
    sequence: 60,
    title: _lt('Field Defaults'),
    path: 'web/field-defaults/auth',
    name: 'FieldDefaultList_auth',
    component: fieldDefaultListComponent,
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, fieldDefaultApplication: 'auth', pageKind: 'collection', model: 'auth.FieldDefault', viewKind: 'list', modelRouteScope: { application: 'auth' },},
  }),
  defineRoute('auth.route.app_setting_list', {
    sequence: 70,
    title: _lt('Parameters'),
    path: 'web/app-settings/auth',
    name: 'AppSettingList_auth',
    component: appSettingListComponent,
    defaultRoles: ['sys.admin'],
    meta: {
      requiresAuth: true,
      appSettingApplication: 'auth',
      viewKind: 'list', pageKind: 'collection', model: 'auth.AppSetting', modelRouteScope: { application: 'auth' },},
  }),
];

// Add the registration route when self-service registration is enabled.
if (import.meta.env.CHOYSUM_ENABLE_REGISTRATION !== false) {
  authRoutes.push(
    defineRoute('auth.route.register', {
      title: _lt('Register'),
      path: 'register',
      name: 'register',
      component: () => import('../pages/Register.vue'),
      meta: {
        requiresAuth: false,
        navLoading: 'route',
      },
    })
  );
}

export default authRoutes;
