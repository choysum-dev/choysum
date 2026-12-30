// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createTranslate } from '@/core/service/i18n';
import {
  sandboxCategoriesMenuTitle,
  sandboxRecordsMenuTitle,
  sandboxRootMenuTitle,
  sandboxTagsMenuTitle,
} from '../menu/titles';
import { sandboxRoutes } from '../route/routes';

const listRouteTitle = createTranslate('sandbox', { scope: 'web/route/routes' })._lt('Sandbox Record List');
const propertyDefinitionsRouteTitle = createTranslate('sandbox', { scope: 'web/route/routes' })._lt(
  'Property Definitions'
);
const fieldDefaultsRouteTitle = createTranslate('sandbox', { scope: 'web/route/routes' })._lt(
  'Field Defaults'
);
const parametersRouteTitle = createTranslate('sandbox', { scope: 'web/route/routes' })._lt(
  'Parameters'
);
const settingsRouteTitle = createTranslate('sandbox', { scope: 'web/route/routes' })._lt(
  'Settings: sandbox'
);
const tagListRouteTitle = createTranslate('sandbox', { scope: 'web/route/routes' })._lt(
  'Sandbox Tag List'
);
const categoryListRouteTitle = createTranslate('sandbox', { scope: 'web/route/routes' })._lt(
  'Sandbox Category List'
);

test('sandbox menu titles: titles.ts registers shared TermReferences', () => {
  expect(sandboxRootMenuTitle.src).toBe('Sandbox');
  expect(sandboxRootMenuTitle.module).toBe('sandbox');
  expect(sandboxRecordsMenuTitle.src).toBe('Field Kitchen Sink');
  expect(sandboxCategoriesMenuTitle.src).toBe('Categories');
  expect(sandboxTagsMenuTitle.src).toBe('Tags');
});

test('sandbox route titles: list route pins pageTitleText', () => {
  const list = sandboxRoutes.find(route => route.name === 'SandboxRecordList') as any;
  expect(list).toBeTruthy();
  expect(list.meta?.pageTitle).toBe('Sandbox Record List');
  expect(list.meta?.pageTitleText).toEqual(listRouteTitle);
});

test('sandbox route titles: PropertyDefinition list pins pageTitleText', () => {
  const route = sandboxRoutes.find(r => r.name === 'PropertyDefinitionList_sandbox') as any;
  expect(route).toBeTruthy();
  expect(route.meta?.pageTitle).toBe('Property Definitions');
  expect(route.meta?.pageTitleText).toEqual(propertyDefinitionsRouteTitle);
});

test('sandbox route titles: FieldDefault list pins pageTitleText', () => {
  const route = sandboxRoutes.find(r => r.name === 'FieldDefaultList_sandbox') as any;
  expect(route).toBeTruthy();
  expect(route.meta?.pageTitle).toBe('Field Defaults');
  expect(route.meta?.pageTitleText).toEqual(fieldDefaultsRouteTitle);
});

test('sandbox route titles: AppSetting parameters list pins pageTitleText', () => {
  const route = sandboxRoutes.find(r => r.name === 'AppSettingList_sandbox') as any;
  expect(route).toBeTruthy();
  expect(route.meta?.pageTitle).toBe('Parameters');
  expect(route.meta?.pageTitleText).toEqual(parametersRouteTitle);
});

test('sandbox route titles: Settings page pins pageTitleText', () => {
  const route = sandboxRoutes.find(r => r.name === 'SandboxSettings') as any;
  expect(route).toBeTruthy();
  expect(route.meta?.pageTitle).toBe('Settings: sandbox');
  expect(route.meta?.pageTitleText).toEqual(settingsRouteTitle);
});

test('sandbox route titles: category list pins pageTitleText', () => {
  const route = sandboxRoutes.find(r => r.name === 'SandboxCategoryList') as any;
  expect(route).toBeTruthy();
  expect(route.meta?.pageTitle).toBe('Sandbox Category List');
  expect(route.meta?.pageTitleText).toEqual(categoryListRouteTitle);
});

test('sandbox route titles: tag list pins pageTitleText', () => {
  const route = sandboxRoutes.find(r => r.name === 'SandboxTagList') as any;
  expect(route).toBeTruthy();
  expect(route.meta?.pageTitle).toBe('Sandbox Tag List');
  expect(route.meta?.pageTitleText).toEqual(tagListRouteTitle);
});
