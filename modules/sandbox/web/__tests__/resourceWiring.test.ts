// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getRouteActionsFromMeta } from '@/core/web/resource';
import { sandboxMenus, sandboxSettingsAppMenu } from '../menu/menus';
import { sandboxRoutes } from '../route/routes';
import { categoryActions } from '../views/sandbox_category_actions';
import { sandboxRecordActions, sandboxRecordOpenDetailAction } from '../views/sandbox_record_actions';
import { sandboxTagActions } from '../views/sandbox_tag_actions';

const recordActions = [
  'sandbox.action.sandbox_record_create',
  'sandbox.action.sandbox_record_edit',
  'sandbox.action.sandbox_record_delete',
  'sandbox.action.sandbox_record_restore',
  'sandbox.action.sandbox_record_copy',
  'sandbox.action.sandbox_record_open_detail',
];

const tagActions = [
  'sandbox.action.sandbox_tag_create',
  'sandbox.action.sandbox_tag_edit',
  'sandbox.action.sandbox_tag_delete',
  'sandbox.action.sandbox_tag_restore',
  'sandbox.action.sandbox_tag_copy',
];

const categoryRouteActions = [
  'sandbox.action.sandbox_category_create',
  'sandbox.action.sandbox_category_edit',
  'sandbox.action.sandbox_category_delete',
  'sandbox.action.sandbox_category_restore',
  'sandbox.action.sandbox_category_copy',
];

test('sandbox resource wiring: each record route declares expected actions', () => {
  const byName = Object.fromEntries(sandboxRoutes.map(route => [String(route.name), route]));

  for (const name of [
    'SandboxRecordList',
    'SandboxRecordKanban',
    'SandboxRecordChart',
    'SandboxRecordDetail',
    'SandboxRecordCreate',
  ]) {
    expect(getRouteActionsFromMeta(byName[name]?.meta as any)).toEqual(recordActions);
  }
});

test('sandbox resource wiring: category list/create/detail routes declare expected actions', () => {
  const byName = Object.fromEntries(sandboxRoutes.map(route => [String(route.name), route]));

  for (const name of ['SandboxCategoryList', 'SandboxCategoryCreate', 'SandboxCategoryDetail']) {
    expect(getRouteActionsFromMeta(byName[name]?.meta as any)).toEqual(categoryRouteActions);
  }
  expect(byName.SandboxCategoryList?.path).toBe('sandbox/categories');
  expect(byName.SandboxCategoryList?.meta).toMatchObject({
    viewKind: 'list',
    defaultGroups: [],
    pageKind: 'collection',
    model: 'sandbox.SandboxCategory',
  });
  expect(byName.SandboxCategoryCreate?.path).toBe('sandbox/categories/new');
  expect(byName.SandboxCategoryDetail?.path).toBe('sandbox/categories/:id');
});

test('sandbox resource wiring: tag list/create/detail routes declare expected actions', () => {
  const byName = Object.fromEntries(sandboxRoutes.map(route => [String(route.name), route]));

  for (const name of ['SandboxTagList', 'SandboxTagCreate', 'SandboxTagDetail']) {
    expect(getRouteActionsFromMeta(byName[name]?.meta as any)).toEqual(tagActions);
  }
  expect(byName.SandboxTagList?.path).toBe('sandbox/tags');
  expect(byName.SandboxTagList?.meta).toMatchObject({
    viewKind: 'list',
    defaultGroups: [],
    pageKind: 'collection',
    model: 'sandbox.SandboxTag',
  });
  expect(byName.SandboxTagCreate?.path).toBe('sandbox/tags/new');
  expect(byName.SandboxTagDetail?.path).toBe('sandbox/tags/:id');
});

test('sandbox resource wiring: shared sandbox_record_actions matches route actions', () => {
  expect(sandboxRecordOpenDetailAction).toBe('sandbox.action.sandbox_record_open_detail');
  expect(sandboxRecordActions.create).toBe('sandbox.action.sandbox_record_create');
  expect(sandboxRecordActions.edit).toBe('sandbox.action.sandbox_record_edit');
  expect(sandboxRecordActions.copy).toBe('sandbox.action.sandbox_record_copy');
  expect(sandboxRecordActions.delete).toBe('sandbox.action.sandbox_record_delete');
  expect(sandboxRecordActions.restore).toBe('sandbox.action.sandbox_record_restore');
});

test('sandbox resource wiring: shared sandbox_tag_actions matches route actions', () => {
  expect(sandboxTagActions.create).toBe('sandbox.action.sandbox_tag_create');
  expect(sandboxTagActions.edit).toBe('sandbox.action.sandbox_tag_edit');
  expect(sandboxTagActions.copy).toBe('sandbox.action.sandbox_tag_copy');
  expect(sandboxTagActions.delete).toBe('sandbox.action.sandbox_tag_delete');
  expect(sandboxTagActions.restore).toBe('sandbox.action.sandbox_tag_restore');
});

test('sandbox resource wiring: shared categoryActions matches route actions', () => {
  expect(categoryActions.create).toBe('sandbox.action.sandbox_category_create');
  expect(categoryActions.edit).toBe('sandbox.action.sandbox_category_edit');
  expect(categoryActions.copy).toBe('sandbox.action.sandbox_category_copy');
  expect(categoryActions.delete).toBe('sandbox.action.sandbox_category_delete');
  expect(categoryActions.restore).toBe('sandbox.action.sandbox_category_restore');
});

test('sandbox resource wiring: top-level menus keep stable collection paths', () => {
  const children = sandboxMenus[0]?.children || [];
  expect(children.find(child => child.id === 'sandbox.menu.records')?.path).toBe('/sandbox/records');
  expect(children.find(child => child.id === 'sandbox.menu.categories')?.path).toBe('/sandbox/categories');
  expect(children.find(child => child.id === 'sandbox.menu.tags')?.path).toBe('/sandbox/tags');
});

test('sandbox resource wiring: list/kanban/chart routes expose view switcher meta', () => {
  const byName = Object.fromEntries(sandboxRoutes.map(route => [String(route.name), route]));

  expect(byName.SandboxRecordList?.meta).toMatchObject({
    viewKind: 'list',
    defaultGroups: [],
    pageKind: 'collection',
    model: 'sandbox.SandboxRecord',
  });
  expect(byName.SandboxRecordKanban?.meta).toMatchObject({
    viewKind: 'kanban',
    defaultGroups: ['State'],
    pageKind: 'collection',
    model: 'sandbox.SandboxRecord',
  });
  expect(byName.SandboxRecordChart?.meta).toMatchObject({
    viewKind: 'chart',
    defaultGroups: ['State', 'IsActive'],
    pageKind: 'collection',
    model: 'sandbox.SandboxRecord',
  });
});

test('sandbox resource wiring: PropertyDefinition list uses shared web host path', () => {
  const byName = Object.fromEntries(sandboxRoutes.map(route => [String(route.name), route]));
  expect(byName.PropertyDefinitionList_sandbox?.path).toBe('web/property-definitions/sandbox');
  expect(byName.PropertyDefinitionList_sandbox?.meta).toMatchObject({
    requiresAuth: true,
    propertyDefinitionApplication: 'sandbox',
  });
  expect(byName.SandboxPropertyDefinitionList).toBeUndefined();
  expect(byName.PropertyDefinitionCreate_sandbox?.path).toBe('web/property-definitions/sandbox/new');
  expect(byName.PropertyDefinitionDetail_sandbox?.path).toBe('web/property-definitions/sandbox/:id');
  expect(byName.PropertyDefinitionCreate_sandbox?.meta).toMatchObject({
    model: 'sandbox.PropertyDefinition',
    pageKind: 'create',
  });
});

test('sandbox resource wiring: FieldDefault list uses shared web host path', () => {
  const byName = Object.fromEntries(sandboxRoutes.map(route => [String(route.name), route]));
  expect(byName.FieldDefaultList_sandbox?.path).toBe('web/field-defaults/sandbox');
  expect(byName.FieldDefaultList_sandbox?.meta).toMatchObject({
    requiresAuth: true,
    fieldDefaultApplication: 'sandbox',
  });
});

test('sandbox resource wiring: AppSetting parameters + settings dual views', () => {
  const byName = Object.fromEntries(sandboxRoutes.map(route => [String(route.name), route]));
  expect(byName.AppSettingList_sandbox?.path).toBe('web/app-settings/sandbox');
  expect(byName.AppSettingList_sandbox?.meta).toMatchObject({
    requiresAuth: true,
    appSettingApplication: 'sandbox',
    viewKind: 'list',
  });
  expect(byName.SandboxSettings?.path).toBe('sandbox/settings');
  expect(byName.SandboxSettings?.meta).toMatchObject({
    requiresAuth: true,
    viewKind: 'settings',
  });
  expect(sandboxSettingsAppMenu.children?.some(child => child.path === '/web/app-settings/sandbox')).toBe(
    true
  );
  expect(sandboxSettingsAppMenu.children?.some(child => child.path === '/sandbox/settings')).toBe(true);
});
