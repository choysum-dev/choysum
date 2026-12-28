// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { MenuItem } from '@/core/web/menu';
import { defineMenu } from '@/core/web/resource';
import { FileText } from 'lucide-vue-next';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('document', { scope: 'web/menu/menus' });

/** Top-level Documents library for internal users and admins. */
export const documentMenus: MenuItem[] = [
  defineMenu('document.menu.root', {
    title: _lt('Documents'),
    sequence: 50,
    icon: FileText,
    defaultRoles: ['auth.user', 'auth.admin'],
    children: [
      defineMenu('document.menu.document_list', {
        title: _lt('Documents'),
        path: '/document/documents',
        sequence: 10,
        defaultRoles: ['auth.user', 'auth.admin'],
      }),
      defineMenu('document.menu.folder_list', {
        title: _lt('Folders'),
        path: '/document/folders',
        sequence: 20,
        defaultRoles: ['auth.user', 'auth.admin'],
      }),
      defineMenu('document.menu.tag_list', {
        title: _lt('Tags'),
        path: '/document/tags',
        sequence: 30,
        defaultRoles: ['auth.user', 'auth.admin'],
      }),
    ],
  }),
];

/** Settings → document: platform catalogs then storage-plane browsers. */
export const documentSettingsAppMenu: MenuItem = defineMenu('document.menu.settings_app', {
  // Settings app row is the application id; do not wrap in _lt.
  title: 'document',
  sequence: 27,
  parentMenu: 'web.menu.settings',
  defaultRoles: ['auth.admin'],
  children: [
    defineMenu('document.menu.app_settings_parameters', {
      title: _lt('Parameters'),
      path: '/web/app-settings/document',
      sequence: 10,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('document.menu.terminology', {
      title: _lt('Translations'),
      path: '/web/terminology/document',
      sequence: 20,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('document.menu.property_definitions', {
      title: _lt('Property Definitions'),
      path: '/web/property-definitions/document',
      sequence: 40,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('document.menu.field_defaults', {
      title: _lt('Field Defaults'),
      path: '/web/field-defaults/document',
      sequence: 50,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('document.menu.upload_session_list', {
      title: _lt('Upload Sessions'),
      path: '/document/upload-sessions',
      sequence: 60,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('document.menu.binding_list', {
      title: _lt('Bindings'),
      path: '/document/bindings',
      sequence: 70,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('document.menu.attachment_content_list', {
      title: _lt('Attachment Contents'),
      path: '/document/attachment-contents',
      sequence: 80,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('document.menu.stored_content_list', {
      title: _lt('Stored Contents'),
      path: '/document/stored-contents',
      sequence: 90,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('document.menu.mutation_ledger_list', {
      title: _lt('Mutation Ledgers'),
      path: '/document/mutation-ledgers',
      sequence: 100,
      defaultRoles: ['auth.admin'],
    }),
  ],
});
