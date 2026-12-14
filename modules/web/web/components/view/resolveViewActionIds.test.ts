// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  deriveModelOpActionId,
  resolveViewActionIds,
  storeHasDeletedAtField,
} from './resolveViewActionIds';

test('deriveModelOpActionId mirrors defineModelActions snake ids', () => {
  expect(deriveModelOpActionId('auth.User', 'restore')).toBe('auth.action.user_restore');
  expect(deriveModelOpActionId('auth.UserRole', 'restore')).toBe('auth.action.user_role_restore');
  expect(deriveModelOpActionId('partner.Partner', 'delete')).toBe('partner.action.partner_delete');
  expect(deriveModelOpActionId('invalid', 'restore')).toBeUndefined();
  expect(deriveModelOpActionId('', 'restore')).toBeUndefined();
  expect(deriveModelOpActionId(null, 'restore')).toBeUndefined();
});

test('resolveViewActionIds: auto restore when delete + DeletedAt and restore omitted', () => {
  expect(
    resolveViewActionIds({
      actionIds: { create: 'auth.action.user_create', delete: 'auth.action.user_delete' },
      modelQualifiedName: 'auth.User',
      hasDeletedAt: true,
    })
  ).toEqual({
    create: 'auth.action.user_create',
    delete: 'auth.action.user_delete',
    restore: 'auth.action.user_restore',
  });
});

test('resolveViewActionIds: explicit restore (incl empty) wins over auto', () => {
  expect(
    resolveViewActionIds({
      actionIds: {
        delete: 'auth.action.user_delete',
        restore: 'auth.action.user_restore_custom',
      },
      modelQualifiedName: 'auth.User',
      hasDeletedAt: true,
    }).restore
  ).toBe('auth.action.user_restore_custom');

  expect(
    resolveViewActionIds({
      actionIds: { delete: 'auth.action.user_delete', restore: '' },
      modelQualifiedName: 'auth.User',
      hasDeletedAt: true,
    }).restore
  ).toBe('');
});

test('resolveViewActionIds: no auto without delete or without DeletedAt', () => {
  expect(
    resolveViewActionIds({
      actionIds: { create: 'auth.action.user_create' },
      modelQualifiedName: 'auth.User',
      hasDeletedAt: true,
    }).restore
  ).toBeUndefined();

  expect(
    resolveViewActionIds({
      actionIds: { delete: 'auth.action.user_delete' },
      modelQualifiedName: 'auth.User',
      hasDeletedAt: false,
    }).restore
  ).toBeUndefined();

  expect(
    resolveViewActionIds({
      actionIds: { delete: '   ' },
      modelQualifiedName: 'auth.User',
      hasDeletedAt: true,
    }).restore
  ).toBeUndefined();
});

test('resolveViewActionIds: skips auto when model id cannot derive restore', () => {
  expect(
    resolveViewActionIds({
      actionIds: { delete: 'auth.action.user_delete' },
      modelQualifiedName: 'auth.',
      hasDeletedAt: true,
    }).restore
  ).toBeUndefined();
  expect(
    resolveViewActionIds({
      actionIds: { delete: 'auth.action.user_delete' },
      modelQualifiedName: '.User',
      hasDeletedAt: true,
    }).restore
  ).toBeUndefined();
  expect(deriveModelOpActionId('auth.', 'restore')).toBeUndefined();
  expect(deriveModelOpActionId('.User', 'restore')).toBeUndefined();
});

test('storeHasDeletedAtField', () => {
  expect(storeHasDeletedAtField(null)).toBe(false);
  expect(storeHasDeletedAtField({})).toBe(false);
  expect(storeHasDeletedAtField({ metadata: { fields: {} } })).toBe(false);
  expect(storeHasDeletedAtField({ metadata: { fields: { DeletedAt: { type: 'datetime' } } } })).toBe(
    true
  );
});
