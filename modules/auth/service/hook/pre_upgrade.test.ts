// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { AuthRoleIdentityRemapHooks } from './pre_upgrade';
import { remapLegacyAuthRoleIdentity } from './role_identity_remap';

test('remapLegacyAuthRoleIdentity: rewrites leftover role codes, xml_ids, and defaultRoles', async () => {
  const calls: string[] = [];
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = {
    ...(prev || {}),
    db: {
      dialectName: 'postgres',
      execute: async (sql: string) => {
        calls.push(sql);
      },
    },
  };
  try {
    await remapLegacyAuthRoleIdentity();
  } finally {
    (globalThis as any).$choysum = prev;
  }
  expect(calls.length).toBe(10);
  expect(calls[0]).toContain("code = 'auth.admin'");
  expect(calls[0]).toContain("code = 'sys.admin'");
  expect(calls[2]).toContain("name = 'role_admin'");
  expect(calls[2]).toContain("name = 'role_sys_admin'");
  expect(calls[3]).toContain("name = 'role_user'");
  expect(calls[3]).toContain("name = 'role_base_user'");
  expect(calls[7]).toContain("REPLACE(t.name, 'sys_admin', 'admin')");
  expect(calls[8]).toContain("REPLACE(t.name, 'base_user', 'user')");
  expect(calls[9]).toContain('meta_ui_resource');
  expect(calls[9]).toContain('"auth.admin"');
});

test('remapLegacyAuthRoleIdentity: uses sqlite defaultRoles rewrite', async () => {
  const calls: string[] = [];
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = {
    ...(prev || {}),
    db: {
      dialectName: 'sqlite',
      execute: async (sql: string) => {
        calls.push(sql);
      },
    },
  };
  try {
    await remapLegacyAuthRoleIdentity();
  } finally {
    (globalThis as any).$choysum = prev;
  }
  expect(calls[9]).toContain("REPLACE(default_roles, '\"sys.admin\"', '\"auth.admin\"')");
});

test('remapLegacyAuthRoleIdentity: no-ops without db', async () => {
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = { ...(prev || {}), db: undefined };
  try {
    await remapLegacyAuthRoleIdentity();
  } finally {
    (globalThis as any).$choysum = prev;
  }
});

test('remapLegacyAuthRoleIdentity: uses mysql defaultRoles rewrite', async () => {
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
    await AuthRoleIdentityRemapHooks.remapLegacyAuthRoleIdentity();
  } finally {
    (globalThis as any).$choysum = prev;
  }
  expect(calls[9]).toContain('CAST(default_roles AS CHAR)');
});
