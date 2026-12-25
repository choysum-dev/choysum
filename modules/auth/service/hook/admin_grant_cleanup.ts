// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

type ChoysumDb = {
  execute?: (sql: string, params: string) => Promise<unknown>;
};

function resolveDb(): ChoysumDb | undefined {
  return (globalThis as { $choysum?: { db?: ChoysumDb } }).$choysum?.db;
}

const SEED_MAIN_GRANT_XML_IDS = ['userrole_admin_admin_main', 'userrole_admin_sys_admin_main'] as const;

/**
 * Init-data does not delete omitted xml_ids. Drop the leftover seed admin
 * main-company grant after bootstrap kept only the global auth.admin grant.
 */
export async function purgeSeedAdminMainCompanyGrant(): Promise<void> {
  const db = resolveDb();
  if (!db?.execute) return;

  const names = SEED_MAIN_GRANT_XML_IDS.map(name => `'${name}'`).join(', ');
  const statements = [
    `DELETE FROM auth_user_role WHERE id IN (
        SELECT res_id FROM meta_model_data
        WHERE module = 'auth' AND name IN (${names})
      )`,
    `DELETE FROM meta_model_data
       WHERE module = 'auth' AND name IN (${names})`,
  ];

  for (const sql of statements) {
    try {
      await db.execute(sql, '[]');
    } catch (err) {
      console.warn('[auth] seed admin main-company grant cleanup failed', err);
    }
  }
}
