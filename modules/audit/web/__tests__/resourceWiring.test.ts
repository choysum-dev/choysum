// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getResourceDeclarationFromMeta, getRouteActionsFromMeta } from '@/core/web/resource';
import { auditSettingsAppMenu } from '../menu/menus';
import { auditRoutes } from '../route/routes';
import { fieldChangeOpenDetailAction } from '../views/field_change_actions';

test('audit resource wiring: field-change routes are sys.admin and open-detail only', () => {
  const byName = Object.fromEntries(auditRoutes.map(route => [String(route.name), route]));

  expect(byName.FieldChangeList?.path).toBe('audit/field-changes');
  expect(getRouteActionsFromMeta(byName.FieldChangeList?.meta as any)).toEqual([
    'audit.action.field_change_open_detail',
  ]);
  expect(getResourceDeclarationFromMeta(byName.FieldChangeList?.meta as any)?.defaultRoles).toEqual([
    'sys.admin',
  ]);

  expect(byName.FieldChangeDetail?.path).toBe('audit/field-changes/:id');
  expect(getRouteActionsFromMeta(byName.FieldChangeDetail?.meta as any)).toEqual([
    'audit.action.field_change_open_detail',
  ]);
  expect(getResourceDeclarationFromMeta(byName.FieldChangeDetail?.meta as any)?.defaultRoles).toEqual([
    'sys.admin',
  ]);
});

test('audit resource wiring: open-detail action id is stable', () => {
  expect(fieldChangeOpenDetailAction).toBe('audit.action.field_change_open_detail');
});

test('audit resource wiring: Settings menu lists Field Changes for sys.admin', () => {
  const settingsDecl = getResourceDeclarationFromMeta(auditSettingsAppMenu.meta as any);
  expect(settingsDecl && settingsDecl.kind === 'menu' ? settingsDecl.parentMenu : undefined).toBe(
    'web.menu.settings',
  );
  expect(getResourceDeclarationFromMeta(auditSettingsAppMenu.meta as any)?.defaultRoles).toEqual([
    'sys.admin',
  ]);
  expect(auditSettingsAppMenu.children?.some(child => child.path === '/audit/field-changes')).toBe(
    true,
  );
  expect(auditSettingsAppMenu.children?.some(child => child.path === '/web/app-settings/audit')).toBe(
    true,
  );
  expect(auditSettingsAppMenu.children?.some(child => child.path === '/web/terminology/audit')).toBe(
    true,
  );
});
