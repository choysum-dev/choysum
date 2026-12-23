// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  propertyDefinitionFormComponent,
  propertyDefinitionListComponent,
  propertyDefinitionRoutes,
} from './propertyDefinitionRoutes';

test('propertyDefinitionListComponent is exported for domain list routes', () => {
  expect(typeof propertyDefinitionListComponent).toBe('function');
  expect(typeof propertyDefinitionFormComponent).toBe('function');
});

test('propertyDefinitionRoutes host web list plus web create/detail; no core', () => {
  const names = propertyDefinitionRoutes.map(r => String(r.name));
  expect(names).toEqual([
    'PropertyDefinitionList_web',
    'PropertyDefinitionCreate_web',
    'PropertyDefinitionDetail_web',
  ]);

  const webList = propertyDefinitionRoutes.find(
    r => r.name === 'PropertyDefinitionList_web'
  ) as any;
  expect(webList.path).toBe('web/property-definitions/web');
  expect(webList.meta?.propertyDefinitionApplication).toBe('web');
  expect(webList.meta?.resource?.defaultRoles).toEqual(['auth.admin']);
  expect(webList.component).toBe(propertyDefinitionListComponent);

  const create = propertyDefinitionRoutes.find(r => r.name === 'PropertyDefinitionCreate_web') as any;
  expect(create.path).toBe('web/property-definitions/web/new');
  expect(create.meta?.model).toBe('web.PropertyDefinition');

  const detail = propertyDefinitionRoutes.find(r => r.name === 'PropertyDefinitionDetail_web') as any;
  expect(detail.path).toBe('web/property-definitions/web/:id');
  expect(detail.meta?.model).toBe('web.PropertyDefinition');

  expect(names.some(n => n.includes('core'))).toBe(false);
});
