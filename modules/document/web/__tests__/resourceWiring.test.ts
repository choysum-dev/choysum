// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getResourceDeclarationFromMeta, getRouteActionsFromMeta } from '@/core/web/resource';
import { documentMenus, documentSettingsAppMenu } from '../menu/menus';
import { documentRoutes } from '../route/routes';

test('document resource wiring: storage browsers are not registered', () => {
  const byName = Object.fromEntries(documentRoutes.map(route => [String(route.name), route]));
  expect(byName.UploadSessionList).toBeUndefined();
  expect(byName.AttachmentList).toBeUndefined();
  expect(byName.AttachmentList).toBeUndefined();
  expect(byName.StoredContentList).toBeUndefined();
  expect(byName.AttachmentList).toBeUndefined();
});

test('document resource wiring: Settings menu lists catalogs for auth.admin', () => {
  const settingsDecl = getResourceDeclarationFromMeta(documentSettingsAppMenu.meta as any);
  expect(settingsDecl && settingsDecl.kind === 'menu' ? settingsDecl.parentMenu : undefined).toBe(
    'web.menu.settings',
  );
  expect(getResourceDeclarationFromMeta(documentSettingsAppMenu.meta as any)?.defaultRoles).toEqual([
    'auth.admin',
  ]);
  expect(getResourceDeclarationFromMeta(documentSettingsAppMenu.meta as any)?.sequence).toBe(27);
  const paths = (documentSettingsAppMenu.children || []).map(child => child.path);
  expect(paths).toEqual([
    '/web/app-settings/document',
    '/web/terminology/document',
    '/web/property-definitions/document',
    '/web/field-defaults/document',
  ]);
  const sequences = (documentSettingsAppMenu.children || []).map(child =>
    getResourceDeclarationFromMeta(child.meta as any)?.sequence,
  );
  expect(sequences).toEqual([10, 20, 40, 50]);
});

test('document resource wiring: library routes include user roles and restore actions', () => {
  const byName = Object.fromEntries(documentRoutes.map(route => [String(route.name), route]));
  const collections = [
    { name: 'DocumentList', path: 'document/documents', model: 'document.Document', restore: 'document.action.document_restore' },
    { name: 'FolderList', path: 'document/folders', model: 'document.Folder', restore: 'document.action.folder_restore' },
    { name: 'DocumentTagList', path: 'document/tags', model: 'document.Tag', restore: 'document.action.tag_restore' },
  ] as const;

  for (const item of collections) {
    expect(byName[item.name]?.path).toBe(item.path);
    expect((byName[item.name]?.meta as any)?.pageKind).toBe('collection');
    expect((byName[item.name]?.meta as any)?.model).toBe(item.model);
    expect(getResourceDeclarationFromMeta(byName[item.name]?.meta as any)?.defaultRoles).toEqual([
      'auth.user',
      'auth.admin',
    ]);
    expect(getRouteActionsFromMeta(byName[item.name]?.meta as any)).toContain(item.restore);
  }
});

test('document resource wiring: Documents menu is top-level for user and admin', () => {
  expect(documentMenus).toHaveLength(1);
  const root = documentMenus[0];
  expect(getResourceDeclarationFromMeta(root.meta as any)?.defaultRoles).toEqual(['auth.user', 'auth.admin']);
  expect((root.children || []).map(child => child.path)).toEqual([
    '/document/documents',
    '/document/folders',
    '/document/tags',
  ]);
});

test('document resource wiring: property definition and field default routes are auth.admin', () => {
  const byName = Object.fromEntries(documentRoutes.map(route => [String(route.name), route]));

  expect(byName.PropertyDefinitionList_document?.path).toBe('web/property-definitions/document');
  expect(byName.PropertyDefinitionCreate_document?.path).toBe('web/property-definitions/document/new');
  expect(byName.PropertyDefinitionDetail_document?.path).toBe('web/property-definitions/document/:id');
  expect(getResourceDeclarationFromMeta(byName.PropertyDefinitionList_document?.meta as any)?.defaultRoles).toEqual([
    'auth.admin',
  ]);

  expect(byName.FieldDefaultList_document?.path).toBe('web/field-defaults/document');
  expect(byName.FieldDefaultCreate_document?.path).toBe('web/field-defaults/document/new');
  expect(byName.FieldDefaultDetail_document?.path).toBe('web/field-defaults/document/:id');
  expect(getResourceDeclarationFromMeta(byName.FieldDefaultList_document?.meta as any)?.defaultRoles).toEqual([
    'auth.admin',
  ]);
});
