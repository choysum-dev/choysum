// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { purgeObsoleteTerminologyEditorRole } from './terminology_grant_cleanup';
import { purgeSeedAdminMainCompanyGrant } from './admin_grant_cleanup';
import { dropLeftoverUserIsSystemColumn } from './user_is_system_cleanup';
import {
  AuthSeedAdminGrantCleanupHooks,
  AuthTerminologyEditorCleanupHooks,
  AuthUserIsSystemCleanupHooks,
} from './post_upgrade';

test('purgeObsoleteTerminologyEditorRole: deletes leftover grants, role, and xml_ids', async () => {
  const calls: string[] = [];
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = {
    ...(prev || {}),
    db: {
      execute: async (sql: string) => {
        calls.push(sql);
      },
    },
  };
  try {
    await purgeObsoleteTerminologyEditorRole();
  } finally {
    (globalThis as any).$choysum = prev;
  }
  expect(calls.length).toBe(11);
  expect(calls[0]).toContain('rma_terminology_editor_tt_logical');
  expect(calls[1]).toContain('rfr_terminology_editor_tt_logical');
  expect(calls[2]).toContain('auth_user_role');
  expect(calls[3]).toContain('auth_role_inheritance');
  expect(calls[4]).toContain('auth_role_method_access');
  expect(calls[4]).toContain("code = 'terminology.editor'");
  expect(calls[5]).toContain('auth_role_field_rule');
  expect(calls[6]).toContain('auth_role_record_rule');
  expect(calls[7]).toContain('auth_role_ui_resource');
  expect(calls[8]).toContain('DELETE FROM auth_role');
  expect(calls[9]).toContain('rma_terminology_editor_tt_logical');
  expect(calls[9]).toContain('meta_model_data');
  expect(calls[10]).toContain("name = 'role_terminology_editor'");
});

test('purgeObsoleteTerminologyEditorRole: no-ops without db', async () => {
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = { ...(prev || {}), db: undefined };
  try {
    await purgeObsoleteTerminologyEditorRole();
  } finally {
    (globalThis as any).$choysum = prev;
  }
});

test('purgeObsoleteTerminologyEditorRole: continues child deletes after failures', async () => {
  let n = 0;
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = {
    ...(prev || {}),
    db: {
      execute: async () => {
        n += 1;
        throw new Error('missing table');
      },
    },
  };
  try {
    await purgeObsoleteTerminologyEditorRole();
  } finally {
    (globalThis as any).$choysum = prev;
  }
  // Two grant xml_id deletes and six role-child deletes still run; role/xml_id stay.
  expect(n).toBe(8);
});

test('purgeObsoleteTerminologyEditorRole: skips role xml_id cleanup when role delete fails', async () => {
  const calls: string[] = [];
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = {
    ...(prev || {}),
    db: {
      execute: async (sql: string) => {
        calls.push(sql);
        if (sql.includes('DELETE FROM auth_role') && !sql.includes('auth_role_')) {
          throw new Error('fk');
        }
      },
    },
  };
  try {
    await purgeObsoleteTerminologyEditorRole();
  } finally {
    (globalThis as any).$choysum = prev;
  }
  expect(
    calls.some(
      s => s.includes('DELETE FROM meta_model_data') && s.includes("name = 'role_terminology_editor'")
    )
  ).toBe(false);
  expect(calls.some(s => s.includes('rma_terminology_editor_tt_logical') && s.includes('meta_model_data'))).toBe(true);
});

test('purgeObsoleteTerminologyEditorRole: warns when leftover xml_id deletes fail', async () => {
  const calls: string[] = [];
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = {
    ...(prev || {}),
    db: {
      execute: async (sql: string) => {
        calls.push(sql);
        if (sql.includes('DELETE FROM meta_model_data')) {
          throw new Error('xml_id busy');
        }
      },
    },
  };
  try {
    await purgeObsoleteTerminologyEditorRole();
  } finally {
    (globalThis as any).$choysum = prev;
  }
  expect(calls.some(s => s.includes('DELETE FROM auth_role') && !s.includes('auth_role_'))).toBe(true);
  expect(calls.filter(s => s.includes('DELETE FROM meta_model_data')).length).toBe(2);
});

test('purgeObsoleteTerminologyEditorRole: skips grant xml_id cleanup when a grant delete fails', async () => {
  const calls: string[] = [];
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = {
    ...(prev || {}),
    db: {
      execute: async (sql: string) => {
        calls.push(sql);
        if (sql.includes('auth_role_field_rule') && sql.includes('rfr_terminology_editor_tt_logical')) {
          throw new Error('transient');
        }
      },
    },
  };
  try {
    await purgeObsoleteTerminologyEditorRole();
  } finally {
    (globalThis as any).$choysum = prev;
  }
  expect(calls.some(s => s.includes('DELETE FROM meta_model_data') && s.includes('rfr_terminology_editor_tt_logical'))).toBe(
    false
  );
});

test('purgeSeedAdminMainCompanyGrant: deletes leftover xml_id grant rows', async () => {
  const calls: string[] = [];
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = {
    ...(prev || {}),
    db: {
      execute: async (sql: string) => {
        calls.push(sql);
      },
    },
  };
  try {
    await purgeSeedAdminMainCompanyGrant();
  } finally {
    (globalThis as any).$choysum = prev;
  }
  expect(calls.length).toBe(2);
  expect(calls[0]).toContain('userrole_admin_admin_main');
  expect(calls[0]).toContain('auth_user_role');
  expect(calls[1]).toContain('meta_model_data');
});

test('purgeSeedAdminMainCompanyGrant: no-ops without db', async () => {
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = { ...(prev || {}), db: undefined };
  try {
    await purgeSeedAdminMainCompanyGrant();
  } finally {
    (globalThis as any).$choysum = prev;
  }
});

test('dropLeftoverUserIsSystemColumn: drops leftover is_system', async () => {
  const calls: string[] = [];
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = {
    ...(prev || {}),
    db: {
      execute: async (sql: string) => {
        calls.push(sql);
      },
    },
  };
  try {
    await dropLeftoverUserIsSystemColumn();
  } finally {
    (globalThis as any).$choysum = prev;
  }
  expect(calls.length).toBe(1);
  expect(calls[0]).toContain('DROP COLUMN IF EXISTS is_system');
});

test('dropLeftoverUserIsSystemColumn: no-ops without db', async () => {
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = { ...(prev || {}), db: undefined };
  try {
    await dropLeftoverUserIsSystemColumn();
  } finally {
    (globalThis as any).$choysum = prev;
  }
});

test('post-upgrade hooks run cleanup helpers', async () => {
  const calls: string[] = [];
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = {
    ...(prev || {}),
    db: {
      execute: async (sql: string) => {
        calls.push(sql);
      },
    },
  };
  try {
    await AuthTerminologyEditorCleanupHooks.cleanupObsoleteTerminologyEditorRole();
    await AuthSeedAdminGrantCleanupHooks.cleanupSeedAdminMainCompanyGrant();
    await AuthUserIsSystemCleanupHooks.cleanupLeftoverUserIsSystemColumn();
  } finally {
    (globalThis as any).$choysum = prev;
  }
  expect(calls.length).toBe(14);
});

test('cleanup helpers warn when leftover deletes fail', async () => {
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = {
    ...(prev || {}),
    db: {
      execute: async (sql: string) => {
        if (sql.includes('role_terminology_editor') || sql.includes('userrole_admin_admin_main') || sql.includes('is_system')) {
          throw new Error('locked');
        }
      },
    },
  };
  try {
    await purgeObsoleteTerminologyEditorRole();
    await purgeSeedAdminMainCompanyGrant();
    await dropLeftoverUserIsSystemColumn();
  } finally {
    (globalThis as any).$choysum = prev;
  }
});
