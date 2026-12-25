// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { AuthUserDropIsSystemMigration } from './user_drop_is_system';

function withChoysum<T>(patch: Record<string, unknown>, fn: () => Promise<T>): Promise<T> {
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = { ...(prev || {}), ...patch };
  return fn().finally(() => {
    (globalThis as any).$choysum = prev;
  });
}

test('user_drop_is_system drops leftover column across dialects', async () => {
  const dropped: string[] = [];
  const dropColumn = (table: string, column: string) => dropped.push(`${table}.${column}`);

  await withChoysum(
    {
      db: {
        dialectName: 'sqlite',
        query: async () => JSON.stringify([{ cid: 0 }, { NAME: 'is_system' }]),
      },
      schema: { dropColumn },
    },
    async () => {
      await AuthUserDropIsSystemMigration.dropIsSystemColumn();
    },
  );

  await withChoysum(
    {
      db: {
        dialectName: 'mysql',
        query: async () => JSON.stringify([{ name: 'is_system' }]),
      },
      schema: { dropColumn },
    },
    async () => {
      await AuthUserDropIsSystemMigration.dropIsSystemColumn();
    },
  );

  await withChoysum(
    {
      db: {
        dialectName: 'postgres',
        query: async () => [{ COLUMN_NAME: 'is_system' }],
      },
      schema: { dropColumn },
    },
    async () => {
      await AuthUserDropIsSystemMigration.dropIsSystemColumn();
    },
  );

  expect(dropped).toEqual(['auth_user.is_system', 'auth_user.is_system', 'auth_user.is_system']);
});

test('user_drop_is_system no-ops when the leftover column is gone', async () => {
  let dropped = 0;
  await withChoysum(
    {
      db: { dialectName: 'sqlite3', query: async () => '[]' },
      schema: { dropColumn: () => { dropped += 1; } },
    },
    async () => {
      await AuthUserDropIsSystemMigration.dropIsSystemColumn();
    },
  );
  await withChoysum(
    {
      db: { query: async () => null },
      schema: { dropColumn: () => { dropped += 1; } },
    },
    async () => {
      await AuthUserDropIsSystemMigration.dropIsSystemColumn();
    },
  );
  expect(dropped).toBe(0);
});

test('user_drop_is_system rejects missing query, bad payloads, and missing dropColumn', async () => {
  const messages: string[] = [];
  const cases: Array<Record<string, unknown>> = [
    { db: {}, schema: { dropColumn: () => undefined } },
    { db: { query: async () => '{"x":1}' }, schema: { dropColumn: () => undefined } },
    {
      db: { dialectName: 'sqlite', query: async () => JSON.stringify([{ name: 'is_system' }]) },
      schema: {},
    },
  ];
  for (const patch of cases) {
    try {
      await withChoysum(patch, async () => {
        await AuthUserDropIsSystemMigration.dropIsSystemColumn();
      });
    } catch (err: any) {
      messages.push(String(err?.message || err));
    }
  }
  expect(messages.some(m => m.includes('db.query'))).toBe(true);
  expect(messages.some(m => m.includes('unexpected query result'))).toBe(true);
  expect(messages.some(m => m.includes('dropColumn'))).toBe(true);
});
