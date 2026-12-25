// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { rethrowGrantWriteError, takeGrantWrite, wantsGrantField } from './_grant_write';

test('takeGrantWrite and wantsGrantField cover payload shapes', () => {
  expect(takeGrantWrite(null, 'UserGrants')).toEqual({ present: false, operations: undefined });
  const payload: Record<string, unknown> = { Name: 'r', UserGrants: [] };
  expect(takeGrantWrite(payload, 'UserGrants')).toEqual({ present: true, operations: [] });
  expect(payload.UserGrants).toBeUndefined();

  expect(wantsGrantField(undefined, 'UserGrants')).toBe(true);
  expect(wantsGrantField('UserGrants', 'UserGrants')).toBe(true);
  expect(wantsGrantField('Id', 'UserGrants')).toBe(false);
  expect(wantsGrantField(['Id', { UserGrants: ['Id'] }], 'UserGrants')).toBe(true);
  expect(wantsGrantField({ UserGrants: true }, 'UserGrants')).toBe(true);
  expect(wantsGrantField(1, 'UserGrants')).toBe(false);
});

test('rethrowGrantWriteError unwraps savepoint causes', () => {
  const cause = new Error('inner');
  try {
    rethrowGrantWriteError({ cause, message: 'wrapped' });
    throw new Error('expected throw');
  } catch (err) {
    expect(err).toBe(cause);
  }
  try {
    rethrowGrantWriteError(cause);
    throw new Error('expected throw');
  } catch (err) {
    expect(err).toBe(cause);
  }
});
