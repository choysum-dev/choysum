// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { AuthTokenTypeNotNullMigration } from './token_type_not_null';

test('token_type_not_null calls schema.setNotNull', async () => {
  const calls: string[] = [];
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = {
    ...(prev || {}),
    schema: {
      setNotNull: (table: string, column: string) => calls.push(`${table}.${column}`),
    },
  };
  try {
    await AuthTokenTypeNotNullMigration.tightenTokenTypeNotNull();
  } finally {
    (globalThis as any).$choysum = prev;
  }
  expect(calls).toEqual(['auth_token.token_type']);
});

test('token_type_not_null requires schema.setNotNull', async () => {
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = { ...(prev || {}), schema: {} };
  let threw = '';
  try {
    await AuthTokenTypeNotNullMigration.tightenTokenTypeNotNull();
  } catch (err: any) {
    threw = String(err?.message || err);
  } finally {
    (globalThis as any).$choysum = prev;
  }
  expect(threw.includes('setNotNull')).toBe(true);
});
