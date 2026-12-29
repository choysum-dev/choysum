// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getResourceDeclarationFromMeta, getRouteActionsFromMeta } from '@/core/web/resource';
import { documentMenus, documentSettingsAppMenu } from '../menu/menus';
import { documentRoutes } from '../route/routes';
import { uploadSessionOpenDetailAction } from '../views/upload_session_actions';
import { attachmentOpenDetailAction } from '../views/attachment_actions';
import { storedContentOpenDetailAction } from '../views/stored_content_actions';

const browsers = [
  {
    list: 'UploadSessionList',
    detail: 'UploadSessionDetail',
    listPath: 'document/upload-sessions',
    detailPath: 'document/upload-sessions/:id',
    model: 'document.UploadSession',
    action: 'document.action.upload_session_open_detail',
  },
  {
    list: 'AttachmentList',
    detail: 'AttachmentDetail',
    listPath: 'document/attachments',
    detailPath: 'document/attachments/:id',
    model: 'document.Attachment',
    action: 'document.action.attachment_open_detail',
  },
  {
    list: 'StoredContentList',
    detail: 'StoredContentDetail',
    listPath: 'document/stored-contents',
    detailPath: 'document/stored-contents/:id',
    model: 'document.StoredContent',
    action: 'document.action.stored_content_open_detail',
  },
] as const;

test('document resource wiring: storage browsers are admin collection and record routes', () => {
  const byName = Object.fromEntries(documentRoutes.map(route => [String(route.name), route]));
  for (const browser of browsers) {
    expect(byName[browser.list]?.path).toBe(browser.listPath);
    expect((byName[browser.list]?.meta as any)?.pageKind).toBe('collection');
    expect((byName[browser.list]?.meta as any)?.model).toBe(browser.model);
    expect((byName[browser.list]?.meta as any)?.viewKind).toBe('list');
    expect(getResourceDeclarationFromMeta(byName[browser.list]?.meta as any)?.defaultRoles).toEqual([
      'auth.admin',
    ]);
    expect(getRouteActionsFromMeta(byName[browser.list]?.meta as any)).toContain(browser.action);

    expect(byName[browser.detail]?.path).toBe(browser.detailPath);
    expect((byName[browser.detail]?.meta as any)?.pageKind).toBe('record');
    expect((byName[browser.detail]?.meta as any)?.model).toBe(browser.model);
    expect(getResourceDeclarationFromMeta(byName[browser.detail]?.meta as any)?.defaultRoles).toEqual([
      'auth.admin',
    ]);
  }
  expect(uploadSessionOpenDetailAction).toBe('document.action.upload_session_open_detail');
  expect(attachmentOpenDetailAction).toBe('document.action.attachment_open_detail');
  expect(storedContentOpenDetailAction).toBe('document.action.stored_content_open_detail');
});

test('document resource wiring: Settings menu lists catalogs then storage browsers for auth.admin', () => {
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
    '/document/upload-sessions',
    '/document/attachments',
    '/document/stored-contents',
  ]);
  const sequences = (documentSettingsAppMenu.children || []).map(child =>
    getResourceDeclarationFromMeta(child.meta as any)?.sequence,
  );
  expect(sequences).toEqual([10, 20, 40, 50, 60, 70, 80]);
});

test('document resource wiring: library routes include user roles and restore actions', () => {
  const byName = Object.fromEntries(documentRoutes.map(route => [String(route.name), route]));
  const collections = [
    { name: 'DocumentList', path: 'document/documents', model: 'document.Document', restore: 'document.action.document_restore' },
    { name: 'DocumentTrash', path: 'document/trash', model: 'document.Document', restore: 'document.action.document_restore' },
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
  expect((root.children || []).map(child => child.path || child.id)).toEqual([
    '/document/documents',
    '/document/trash',
    'document.menu.config',
  ]);
  const config = (root.children || []).find(child => child.id === 'document.menu.config');
  expect((config?.children || []).map(child => child.path)).toEqual([
    '/document/folders',
    '/document/tags',
  ]);
  const documentListActions = getRouteActionsFromMeta(byNameSafe(documentRoutes, 'DocumentList')?.meta as any) || [];
  expect(documentListActions).toContain('document.action.folder_create');
  expect(documentListActions).toContain('document.action.folder_edit');
  expect(documentListActions).toContain('document.action.folder_delete');
});

function byNameSafe(routes: typeof documentRoutes, name: string) {
  return routes.find(route => String(route.name) === name);
}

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
