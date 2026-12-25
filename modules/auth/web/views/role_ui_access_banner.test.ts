// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Role Form UI Permissions: empty tree vs service-permission or UI-grant rows.
 */

import {
  countAccessUiResourceIds,
  relationRowCount,
  resolveRoleUiAccessBanner,
} from './role_ui_access_banner';

test('countAccessUiResourceIds: counts string ids and {Id} rows', () => {
  expect(countAccessUiResourceIds(undefined)).toBe(0);
  expect(countAccessUiResourceIds(null)).toBe(0);
  expect(countAccessUiResourceIds('x')).toBe(0);
  expect(countAccessUiResourceIds([])).toBe(0);
  expect(countAccessUiResourceIds(['', '  ', null, undefined])).toBe(0);
  expect(countAccessUiResourceIds(['a', 'b'])).toBe(2);
  expect(countAccessUiResourceIds([{ Id: 'r1' }, { Id: '' }, {}])).toBe(1);
});

test('relationRowCount: arrays and length-bearing objects', () => {
  expect(relationRowCount(undefined)).toBe(0);
  expect(relationRowCount([])).toBe(0);
  expect(relationRowCount([1, 2])).toBe(2);
  expect(relationRowCount([{ Id: 'a' }, {}, { Id: '' }, null])).toBe(1);
  expect(relationRowCount({ length: 3 })).toBe(3);
  expect(relationRowCount({ length: 0 })).toBe(0);
  expect(relationRowCount({ length: NaN })).toBe(0);
});

test('resolveRoleUiAccessBanner: none when tree has grants', () => {
  expect(
    resolveRoleUiAccessBanner({
      accessUiResourceIds: ['menu-1'],
      recordRules: [{ Id: 'rr1' }],
    }),
  ).toBe('none');
});

test('resolveRoleUiAccessBanner: empty when tree and data rules are vacant', () => {
  expect(resolveRoleUiAccessBanner({})).toBe('empty');
  expect(
    resolveRoleUiAccessBanner({
      accessUiResourceIds: [],
      recordRules: [],
      fieldRules: [],
      methodAccesses: [],
      uiResources: [],
    }),
  ).toBe('empty');
});

test('resolveRoleUiAccessBanner: empty_with_bypass when only data-rule rows exist', () => {
  expect(
    resolveRoleUiAccessBanner({
      accessUiResourceIds: [],
      recordRules: [{ Id: 'rr1' }],
    }),
  ).toBe('empty_with_bypass');
  expect(
    resolveRoleUiAccessBanner({
      accessUiResourceIds: null,
      methodAccesses: { length: 2 },
    }),
  ).toBe('empty_with_bypass');
});

test('resolveRoleUiAccessBanner: UiResources rows clear empty banners (form tree edits them)', () => {
  expect(
    resolveRoleUiAccessBanner({
      accessUiResourceIds: [],
      uiResources: [{ Id: 'uir1' }],
    }),
  ).toBe('none');
  expect(
    resolveRoleUiAccessBanner({
      accessUiResourceIds: [],
      recordRules: [{ Id: 'rr1' }],
      uiResources: [{ Id: 'uir1' }],
    }),
  ).toBe('none');
  expect(
    resolveRoleUiAccessBanner({
      accessUiResourceIds: [],
      uiResources: [{ Id: 'deny-global', Allow: false }],
    }),
  ).toBe('none');
});

test('resolveRoleUiAccessBanner: empty_system for built-in roles even with data rules', () => {
  expect(
    resolveRoleUiAccessBanner({
      accessUiResourceIds: [],
      recordRules: [{ Id: 'rr1' }],
      isSystem: true,
    }),
  ).toBe('empty_system');
  expect(
    resolveRoleUiAccessBanner({
      accessUiResourceIds: [],
      isSystem: true,
    }),
  ).toBe('empty_system');
  expect(
    resolveRoleUiAccessBanner({
      accessUiResourceIds: ['menu-1'],
      isSystem: true,
    }),
  ).toBe('none');
  expect(
    resolveRoleUiAccessBanner({
      accessUiResourceIds: [],
      uiResources: [{ Id: 'uir1' }],
      isSystem: true,
    }),
  ).toBe('none');
});
