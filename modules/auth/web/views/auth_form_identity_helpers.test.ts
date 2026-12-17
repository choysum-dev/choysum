// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  accessTokenIdFromSessionForm,
  fieldText,
  relationId,
  shortTokenId,
  tokenJtiFromForm,
  userStatLabel,
} from './auth_form_identity_helpers';

test('fieldText and relationId normalize ids', () => {
  expect(fieldText(null)).toBe('');
  expect(fieldText('  x ')).toBe('x');
  expect(relationId({ Id: 'u1' })).toBe('u1');
  expect(relationId('u2')).toBe('u2');
  expect(relationId(3)).toBe('3');
  expect(relationId(true)).toBe('');
});

test('userStatLabel prefers Username or DisplayName then Id', () => {
  expect(userStatLabel({ UserId: { Username: 'ada' } })).toBe('ada');
  expect(userStatLabel({ UserId: { DisplayName: 'DN' } })).toBe('DN');
  expect(userStatLabel({ UserId: { Id: 'u9' } })).toBe('u9');
  expect(userStatLabel({ UserId: 'raw' })).toBe('raw');
});

test('shortTokenId, token JTI, and session AccessTokenId', () => {
  expect(shortTokenId('1234567890ab')).toBe('12345678…');
  expect(shortTokenId('short')).toBe('short');
  expect(tokenJtiFromForm({ TokenId: ' jti ' })).toBe('jti');
  expect(accessTokenIdFromSessionForm({ AccessTokenId: 'at' })).toBe('at');
});