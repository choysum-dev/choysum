// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getResourceDeclaration, getRouteActionsFromMeta } from '@/core/web/resource';
import { appRoutes } from '../route/routes';
import { fieldRuleActions } from './role_field_rule_actions';
import { methodAccessActions } from './role_method_access_actions';
import { recordRuleActions } from './role_record_rule_actions';
import { roleActions } from './role_actions';
import { uiResourceGrantActions } from './role_ui_resource_actions';
import { sessionActions } from './session_actions';
import {
  tokenActions,
  tokenChartActionIds,
  tokenCollectionActionIds,
  tokenFormActionIds,
} from './token_actions';
import { userActions, userActivateAction, userDeactivateAction, userSetPasswordAction } from './user_actions';
import { roleActivateAction, roleDeactivateAction } from './role_actions';
import { userRoleActions } from './user_role_actions';

test('auth view action wiring: defineModelActions yields ids for User', () => {
  expect(userActions.create).toBeTruthy();
  expect(userActions.delete).toBeTruthy();
  expect(userActions.edit).toBeTruthy();
  expect(userActions.restore).toBe('auth.action.user_restore');
  expect(getResourceDeclaration('auth.action.user_edit')?.defaultRoles).toEqual(['auth.user']);
});

test('auth resource wiring: registered users get user list and detail routes', () => {
  const byName = Object.fromEntries(appRoutes.map(route => [String(route.name), route]));
  expect((byName.UserList?.meta as any)?.resource?.defaultRoles).toEqual(['auth.admin', 'auth.user']);
  expect((byName.UserDetail?.meta as any)?.resource?.defaultRoles).toEqual(['auth.admin', 'auth.user']);
  expect((byName.UserCreate?.meta as any)?.resource?.defaultRoles).toEqual(['auth.admin']);
});

test('auth view action wiring: defineModelActions yields ids for Role', () => {
  expect(roleActions.create).toBeTruthy();
  expect(roleActions.delete).toBeTruthy();
});

test('auth view action wiring: defineModelActions yields ids for Session', () => {
  expect(sessionActions.create).toBeTruthy();
  expect(sessionActions.delete).toBeTruthy();
});

test('auth view action wiring: defineModelActions yields ids for Token', () => {
  expect(tokenActions.create).toBeTruthy();
  expect(tokenActions.delete).toBeTruthy();
  expect(tokenActions.copy).toBeUndefined();
  expect(sessionActions.copy).toBeUndefined();
  expect(sessionActions.restore).toBe('auth.action.session_restore');
  expect(tokenActions.restore).toBe('auth.action.token_restore');
});

test('auth view action wiring: Token collection/chart omit create; form keeps CRUD without restore', () => {
  expect(tokenCollectionActionIds).toEqual({
    delete: tokenActions.delete,
  });
  expect(tokenChartActionIds).toEqual({});
  expect(tokenFormActionIds).toEqual({
    create: tokenActions.create,
    edit: tokenActions.edit,
    delete: tokenActions.delete,
  });
  expect('create' in tokenCollectionActionIds).toBe(false);
  expect('create' in tokenChartActionIds).toBe(false);
  expect('restore' in tokenCollectionActionIds).toBe(false);
  expect('restore' in tokenChartActionIds).toBe(false);
  expect('restore' in tokenFormActionIds).toBe(false);
});

test('auth resource wiring: soft-delete routes include restore', () => {
  const byName = Object.fromEntries(appRoutes.map(route => [String(route.name), route]));
  const groups: Array<{ names: string[]; actions: string[]; restore: string | undefined }> = [
    {
      names: ['UserList', 'UserDetail', 'UserCreate'],
      actions: [
        'auth.action.user_create',
        'auth.action.user_edit',
        'auth.action.user_delete',
        'auth.action.user_copy',
        'auth.action.user_restore',
        userSetPasswordAction,
        userActivateAction,
        userDeactivateAction,
      ],
      restore: userActions.restore,
    },
    {
      names: ['RoleList', 'RoleDetail', 'RoleCreate'],
      actions: [
        'auth.action.role_create',
        'auth.action.role_edit',
        'auth.action.role_delete',
        'auth.action.role_restore',
        'auth.action.role_copy',
        roleActivateAction,
        roleDeactivateAction,
      ],
      restore: roleActions.restore,
    },
    {
      names: ['SessionList', 'SessionDetail', 'SessionCreate'],
      actions: [
        'auth.action.session_create',
        'auth.action.session_edit',
        'auth.action.session_delete',
        'auth.action.session_restore',
      ],
      restore: sessionActions.restore,
    },
    {
      names: ['TokenList', 'TokenDetail', 'TokenCreate', 'TokenKanban', 'TokenChart'],
      actions: [
        'auth.action.token_create',
        'auth.action.token_edit',
        'auth.action.token_delete',
        'auth.action.token_restore',
      ],
      restore: tokenActions.restore,
    },
    {
      names: ['RecordRuleList', 'RecordRuleDetail', 'RecordRuleCreate'],
      actions: [
        'auth.action.role_record_rule_create',
        'auth.action.role_record_rule_edit',
        'auth.action.role_record_rule_delete',
        'auth.action.role_record_rule_restore',
        'auth.action.role_record_rule_copy',
      ],
      restore: recordRuleActions.restore,
    },
    {
      names: ['FieldRuleList', 'FieldRuleDetail', 'FieldRuleCreate'],
      actions: [
        'auth.action.role_field_rule_create',
        'auth.action.role_field_rule_edit',
        'auth.action.role_field_rule_delete',
        'auth.action.role_field_rule_restore',
        'auth.action.role_field_rule_copy',
      ],
      restore: fieldRuleActions.restore,
    },
    {
      names: ['MethodAccessList', 'MethodAccessDetail', 'MethodAccessCreate'],
      actions: [
        'auth.action.role_method_access_create',
        'auth.action.role_method_access_edit',
        'auth.action.role_method_access_delete',
        'auth.action.role_method_access_restore',
        'auth.action.role_method_access_copy',
      ],
      restore: methodAccessActions.restore,
    },
    {
      names: ['UserRoleList', 'UserRoleDetail', 'UserRoleCreate'],
      actions: [
        'auth.action.user_role_create',
        'auth.action.user_role_edit',
        'auth.action.user_role_delete',
        'auth.action.user_role_restore',
        'auth.action.user_role_copy',
      ],
      restore: userRoleActions.restore,
    },
    {
      names: ['UiResourceGrantList', 'UiResourceGrantDetail', 'UiResourceGrantCreate'],
      actions: [
        'auth.action.role_ui_resource_create',
        'auth.action.role_ui_resource_edit',
        'auth.action.role_ui_resource_delete',
        'auth.action.role_ui_resource_restore',
        'auth.action.role_ui_resource_copy',
      ],
      restore: uiResourceGrantActions.restore,
    },
  ];

  for (const group of groups) {
    expect(group.restore).toBeTruthy();
    for (const name of group.names) {
      const actions = getRouteActionsFromMeta(byName[name]?.meta as any) ?? [];
      expect(actions).toEqual(group.actions);
      expect(actions.includes(group.restore!)).toBe(true);
    }
  }
  expect(userActions.restore).toBe('auth.action.user_restore');
  expect(roleActions.restore).toBe('auth.action.role_restore');
  expect(recordRuleActions.restore).toBe('auth.action.role_record_rule_restore');
  expect(fieldRuleActions.restore).toBe('auth.action.role_field_rule_restore');
  expect(methodAccessActions.restore).toBe('auth.action.role_method_access_restore');
  expect(uiResourceGrantActions.restore).toBe('auth.action.role_ui_resource_restore');
  expect(userRoleActions.restore).toBe('auth.action.user_role_restore');
  expect(getRouteActionsFromMeta(byName.SessionList?.meta as any)).not.toContain('auth.action.session_copy');
  expect(getRouteActionsFromMeta(byName.TokenList?.meta as any)).not.toContain('auth.action.token_copy');
});