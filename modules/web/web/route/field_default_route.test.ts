// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  fieldDefaultFormComponent,
  fieldDefaultListComponent,
  fieldDefaultRoutes,
} from './fieldDefaultRoutes';

test('fieldDefaultListComponent is exported for domain list routes', () => {
  expect(typeof fieldDefaultListComponent).toBe('function');
  expect(typeof fieldDefaultFormComponent).toBe('function');
});

test('fieldDefaultRoutes host web list plus web create/detail; no core', () => {
  const names = fieldDefaultRoutes.map(r => String(r.name));
  expect(names).toEqual(['FieldDefaultList_web', 'FieldDefaultCreate_web', 'FieldDefaultDetail_web']);

  const webList = fieldDefaultRoutes.find(r => r.name === 'FieldDefaultList_web') as any;
  expect(webList.path).toBe('web/field-defaults/web');
  expect(webList.meta?.fieldDefaultApplication).toBe('web');
  expect(webList.meta?.resource?.defaultRoles).toEqual(['auth.admin']);
  expect(webList.component).toBe(fieldDefaultListComponent);

  const create = fieldDefaultRoutes.find(r => r.name === 'FieldDefaultCreate_web') as any;
  expect(create.path).toBe('web/field-defaults/web/new');
  expect(create.meta?.model).toBe('web.FieldDefault');

  const detail = fieldDefaultRoutes.find(r => r.name === 'FieldDefaultDetail_web') as any;
  expect(detail.path).toBe('web/field-defaults/web/:id');
  expect(detail.meta?.model).toBe('web.FieldDefault');

  expect(names.some(n => n.includes('core'))).toBe(false);
});
