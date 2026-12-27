// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getResourceDeclarationFromMeta, getRouteActionsFromMeta } from '@/core/web/resource';
import { auditSettingsAppMenu } from '../menu/menus';
import { auditRoutes } from '../route/routes';
import { recordEventOpenDetailAction } from '../views/record_event_actions';

test('audit resource wiring: record-event routes are auth.admin and open-detail only', () => {
  const byName = Object.fromEntries(auditRoutes.map(route => [String(route.name), route]));

  expect(byName.RecordEventList?.path).toBe('audit/record-events');
  expect(getRouteActionsFromMeta(byName.RecordEventList?.meta as any)).toEqual([
    'audit.action.record_event_open_detail',
  ]);
  expect(getResourceDeclarationFromMeta(byName.RecordEventList?.meta as any)?.defaultRoles).toEqual([
    'auth.admin',
  ]);
  expect((byName.RecordEventList?.meta as any)?.pageKind).toBe('collection');
  expect((byName.RecordEventList?.meta as any)?.viewKind).toBe('list');
  expect((byName.RecordEventList?.meta as any)?.model).toBe('audit.RecordEvent');
  expect((byName.RecordEventList?.meta as any)?.defaultGroups).toEqual([]);

  expect(byName.RecordEventDetail?.path).toBe('audit/record-events/:id');
  expect(getRouteActionsFromMeta(byName.RecordEventDetail?.meta as any)).toEqual([
    'audit.action.record_event_open_detail',
  ]);
  expect(getResourceDeclarationFromMeta(byName.RecordEventDetail?.meta as any)?.defaultRoles).toEqual([
    'auth.admin',
  ]);
});

test('audit resource wiring: open-detail action id is stable', () => {
  expect(recordEventOpenDetailAction).toBe('audit.action.record_event_open_detail');
});

test('audit resource wiring: Settings menu lists catalogs then Record Events for auth.admin', () => {
  const settingsDecl = getResourceDeclarationFromMeta(auditSettingsAppMenu.meta as any);
  expect(settingsDecl && settingsDecl.kind === 'menu' ? settingsDecl.parentMenu : undefined).toBe(
    'web.menu.settings',
  );
  expect(getResourceDeclarationFromMeta(auditSettingsAppMenu.meta as any)?.defaultRoles).toEqual([
    'auth.admin',
  ]);
  const paths = (auditSettingsAppMenu.children || []).map(child => child.path);
  expect(paths).toEqual([
    '/web/app-settings/audit',
    '/web/terminology/audit',
    '/web/property-definitions/audit',
    '/web/field-defaults/audit',
    '/audit/record-events',
  ]);
  const sequences = (auditSettingsAppMenu.children || []).map(child =>
    getResourceDeclarationFromMeta(child.meta as any)?.sequence
  );
  expect(sequences).toEqual([10, 20, 40, 50, 60]);
});

test('audit resource wiring: property definition and field default routes are auth.admin', () => {
  const byName = Object.fromEntries(auditRoutes.map(route => [String(route.name), route]));

  expect(byName.PropertyDefinitionList_audit?.path).toBe('web/property-definitions/audit');
  expect(byName.PropertyDefinitionCreate_audit?.path).toBe('web/property-definitions/audit/new');
  expect(byName.PropertyDefinitionDetail_audit?.path).toBe('web/property-definitions/audit/:id');
  expect(getResourceDeclarationFromMeta(byName.PropertyDefinitionList_audit?.meta as any)?.defaultRoles).toEqual([
    'auth.admin',
  ]);

  expect(byName.FieldDefaultList_audit?.path).toBe('web/field-defaults/audit');
  expect(byName.FieldDefaultCreate_audit?.path).toBe('web/field-defaults/audit/new');
  expect(byName.FieldDefaultDetail_audit?.path).toBe('web/field-defaults/audit/:id');
  expect(getResourceDeclarationFromMeta(byName.FieldDefaultList_audit?.meta as any)?.defaultRoles).toEqual([
    'auth.admin',
  ]);
});
