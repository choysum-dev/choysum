// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { AuthRoleIdentityRemapMigration } from './role_identity_remap';

test('role_identity_remap migration rewrites leftover role identities', async () => {
  const calls: string[] = [];
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = {
    ...(prev || {}),
    db: {
      dialectName: 'mysql',
      execute: async (sql: string) => {
        calls.push(sql);
      },
    },
  };
  try {
    await AuthRoleIdentityRemapMigration.remapLegacyAuthRoleIdentity();
  } finally {
    (globalThis as any).$choysum = prev;
  }
  expect(calls.length).toBe(10);
  expect(calls[9]).toContain('CAST(default_roles AS CHAR)');
});
