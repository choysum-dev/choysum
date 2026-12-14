// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { roleActions } from './role_actions';
import { sessionActions } from './session_actions';
import { tokenActions } from './token_actions';
import { userActions } from './user_actions';

test('auth view action wiring: defineModelActions yields ids for User', () => {
  expect(userActions.create).toBeTruthy();
  expect(userActions.delete).toBeTruthy();
  expect(userActions.edit).toBeTruthy();
  expect(userActions.restore).toBe('auth.action.user_restore');
});

test('auth view action wiring: defineModelActions yields ids for Role', () => {
  expect(roleActions.create).toBeTruthy();
  expect(roleActions.delete).toBeTruthy();
});

test('auth view action wiring: defineModelActions yields ids for Session', () => {
  expect(sessionActions.create).toBeTruthy();
  expect(sessionActions.delete).toBeTruthy();
});

test('auth view action wiring: defineModelActions yields ids for Token', () => {
  expect(tokenActions.create).toBeTruthy();
  expect(tokenActions.delete).toBeTruthy();
});