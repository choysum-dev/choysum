// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { diffRoleChildReplace } from './_role_child_delta';
import { rewriteUnchangedRoleChildren } from './_role_child_delta';

const UI_KEYS = ['Allow', 'MetaApplicationId', 'MetaUiResourceId'];

test('diffRoleChildReplace returns null when replace rows match stored grants', () => {
  const stored = [
    { Id: 'g1', Allow: true, MetaApplicationId: null, MetaUiResourceId: 'r1' },
    { Id: 'g2', Allow: true, MetaApplicationId: { Id: 'app1' }, MetaUiResourceId: null },
  ];
  const incoming = [
    { Id: 'g1', Allow: true, MetaApplicationId: null, MetaUiResourceId: { Id: 'r1' } },
    { Id: 'g2', Allow: true, MetaApplicationId: 'app1', MetaUiResourceId: null },
  ];
  expect(diffRoleChildReplace(stored, incoming, UI_KEYS)).toBeNull();
});

test('diffRoleChildReplace keeps create, changed update, and missing delete', () => {
  const stored = [
    { Id: 'g1', Allow: true, MetaApplicationId: null, MetaUiResourceId: 'r1' },
    { Id: 'g2', Allow: true, MetaApplicationId: null, MetaUiResourceId: 'r2' },
  ];
  const incoming = [
    { Id: 'g1', Allow: false, MetaApplicationId: null, MetaUiResourceId: 'r1' },
    { Allow: true, MetaApplicationId: null, MetaUiResourceId: 'r3' },
  ];
  expect(diffRoleChildReplace(stored, incoming, UI_KEYS)).toEqual({
    create: [{ Allow: true, MetaApplicationId: null, MetaUiResourceId: 'r3' }],
    update: [{ Id: 'g1', Allow: false, MetaApplicationId: null, MetaUiResourceId: 'r1' }],
    delete: ['g2'],
  });
});

test('diffRoleChildReplace treats equivalent record-rule conditions as unchanged', () => {
  const stored = [
    {
      Id: 'rr1',
      Kind: 'grant',
      Condition: { And: [['Active', '=', true]] },
      PermRead: true,
      PermWrite: false,
      PermCreate: false,
      PermDelete: false,
      MetaApplicationId: null,
      MetaModelId: 'm1',
    },
  ];
  const incoming = [
    {
      Id: 'rr1',
      Kind: 'grant',
      Condition: '{"And":[["Active","=",true]]}',
      PermRead: true,
      PermWrite: false,
      PermCreate: false,
      PermDelete: false,
      MetaApplicationId: null,
      MetaModelId: { Id: 'm1' },
    },
  ];
  expect(
    diffRoleChildReplace(stored, incoming, [
      'Kind',
      'Condition',
      'PermRead',
      'PermWrite',
      'PermCreate',
      'PermDelete',
      'MetaApplicationId',
      'MetaModelId',
    ]),
  ).toBeNull();
});

test('diffRoleChildReplace treats unknown ids as updates and keeps leftover Allow text', () => {
  const patch = diffRoleChildReplace(
    [{ Id: 'g1', Allow: 'maybe', MetaUiResourceId: 'r1' }],
    [
      { Id: 'g1', Allow: null, MetaUiResourceId: 'r1' },
      { Id: 'missing', Allow: true, MetaUiResourceId: 'r2' },
    ],
    UI_KEYS,
  );
  expect(patch?.update?.some(row => row.Id === 'missing')).toBe(true);
  expect(patch?.update?.some(row => row.Allow == null)).toBe(true);
});

test('rewriteUnchangedRoleChildren accepts replace wrappers and ignores empty payloads', async () => {
  const values: Record<string, unknown> = { Name: 'role', UiResources: { replace: [] } };
  await rewriteUnchangedRoleChildren('', values);
  await rewriteUnchangedRoleChildren('role-1', values);
  expect(values.Name).toBe('role');
});
