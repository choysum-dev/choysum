// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getResourceDeclarationFromMeta, getRouteActionsFromMeta } from '@/core/web/resource';
import { documentMenus, documentSettingsAppMenu } from '../menu/menus';
import { documentRoutes } from '../route/routes';
import { attachmentUploadSessionOpenDetailAction } from '../views/attachment_upload_session_actions';
import { attachmentBindingOpenDetailAction } from '../views/attachment_binding_actions';
import { attachmentContentOpenDetailAction } from '../views/attachment_content_actions';
import { storedContentOpenDetailAction } from '../views/stored_content_actions';
import { attachmentMutationLedgerOpenDetailAction } from '../views/attachment_mutation_ledger_actions';

const browsers = [
  {
    list: 'AttachmentUploadSessionList',
    detail: 'AttachmentUploadSessionDetail',
    listPath: 'document/upload-sessions',
    detailPath: 'document/upload-sessions/:id',
    model: 'document.AttachmentUploadSession',
    action: 'document.action.attachment_upload_session_open_detail',
  },
  {
    list: 'AttachmentBindingList',
    detail: 'AttachmentBindingDetail',
    listPath: 'document/bindings',
    detailPath: 'document/bindings/:id',
    model: 'document.AttachmentBinding',
    action: 'document.action.attachment_binding_open_detail',
  },
  {
    list: 'AttachmentContentList',
    detail: 'AttachmentContentDetail',
    listPath: 'document/attachment-contents',
    detailPath: 'document/attachment-contents/:id',
    model: 'document.AttachmentContent',
    action: 'document.action.attachment_content_open_detail',
  },
  {
    list: 'StoredContentList',
    detail: 'StoredContentDetail',
    listPath: 'document/stored-contents',
    detailPath: 'document/stored-contents/:id',
    model: 'document.StoredContent',
    action: 'document.action.stored_content_open_detail',
  },
  {
    list: 'AttachmentMutationLedgerList',
    detail: 'AttachmentMutationLedgerDetail',
    listPath: 'document/mutation-ledgers',
    detailPath: 'document/mutation-ledgers/:id',
    model: 'document.AttachmentMutationLedger',
    action: 'document.action.attachment_mutation_ledger_open_detail',
  },
] as const;

test('document resource wiring: storage browsers are auth.admin and open-detail only', () => {
  const byName = Object.fromEntries(documentRoutes.map(route => [String(route.name), route]));

  for (const browser of browsers) {
    expect(byName[browser.list]?.path).toBe(browser.listPath);
    expect(byName[`${browser.list.replace('List', 'Create')}`]).toBeUndefined();
    expect(getRouteActionsFromMeta(byName[browser.list]?.meta as any)).toEqual([browser.action]);
    expect(getResourceDeclarationFromMeta(byName[browser.list]?.meta as any)?.defaultRoles).toEqual([
      'auth.admin',
    ]);
    expect((byName[browser.list]?.meta as any)?.pageKind).toBe('collection');
    expect((byName[browser.list]?.meta as any)?.viewKind).toBe('list');
    expect((byName[browser.list]?.meta as any)?.model).toBe(browser.model);

    expect(byName[browser.detail]?.path).toBe(browser.detailPath);
    expect(getRouteActionsFromMeta(byName[browser.detail]?.meta as any)).toEqual([browser.action]);
    expect(getResourceDeclarationFromMeta(byName[browser.detail]?.meta as any)?.defaultRoles).toEqual([
      'auth.admin',
    ]);
    expect((byName[browser.detail]?.meta as any)?.pageKind).toBe('record');
    expect((byName[browser.detail]?.meta as any)?.model).toBe(browser.model);
  }
});

test('document resource wiring: open-detail action ids are stable', () => {
  expect(attachmentUploadSessionOpenDetailAction).toBe('document.action.attachment_upload_session_open_detail');
  expect(attachmentBindingOpenDetailAction).toBe('document.action.attachment_binding_open_detail');
  expect(attachmentContentOpenDetailAction).toBe('document.action.attachment_content_open_detail');
  expect(storedContentOpenDetailAction).toBe('document.action.stored_content_open_detail');
  expect(attachmentMutationLedgerOpenDetailAction).toBe('document.action.attachment_mutation_ledger_open_detail');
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
    '/document/bindings',
    '/document/attachment-contents',
    '/document/stored-contents',
    '/document/mutation-ledgers',
  ]);
  const sequences = (documentSettingsAppMenu.children || []).map(child =>
    getResourceDeclarationFromMeta(child.meta as any)?.sequence,
  );
  expect(sequences).toEqual([10, 20, 40, 50, 60, 70, 80, 90, 100]);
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
