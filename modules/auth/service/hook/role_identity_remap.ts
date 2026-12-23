// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

type ChoysumDb = {
  dialectName?: string;
  execute?: (sql: string, params: string) => Promise<unknown>;
};

function resolveDb(): ChoysumDb | undefined {
  return (globalThis as { $choysum?: { db?: ChoysumDb } }).$choysum?.db;
}

function dialectName(db: ChoysumDb): string {
  return String(db.dialectName || 'postgres').toLowerCase();
}

async function execSql(db: ChoysumDb, sql: string): Promise<void> {
  if (!db.execute) {
    throw new Error('auth role identity remap requires $choysum.db.execute');
  }
  await db.execute(sql, '[]');
}

function renameXmlNameSql(fromName: string, toName: string): string {
  return `UPDATE meta_model_data AS t
     SET name = '${toName}'
     WHERE t.name = '${fromName}'
       AND NOT EXISTS (
         SELECT 1 FROM meta_model_data newer
         WHERE newer.module = t.module AND newer.name = '${toName}'
       )`;
}

function replaceXmlTokenSql(fromToken: string, toToken: string): string {
  return `UPDATE meta_model_data AS t
     SET name = REPLACE(t.name, '${fromToken}', '${toToken}')
     WHERE t.name LIKE '%${fromToken}%'
       AND NOT EXISTS (
         SELECT 1 FROM meta_model_data newer
         WHERE newer.module = t.module
           AND newer.name = REPLACE(t.name, '${fromToken}', '${toToken}')
       )`;
}

function defaultRolesRemapSql(dialect: string): string {
  if (dialect === 'sqlite' || dialect === 'sqlite3') {
    return `UPDATE meta_ui_resource
       SET default_roles = REPLACE(default_roles, '"sys.admin"', '"auth.admin"')
       WHERE default_roles LIKE '%sys.admin%'`;
  }
  if (dialect === 'mysql') {
    return `UPDATE meta_ui_resource
       SET default_roles = CAST(REPLACE(CAST(default_roles AS CHAR), '"sys.admin"', '"auth.admin"') AS JSON)
       WHERE CAST(default_roles AS CHAR) LIKE '%sys.admin%'`;
  }
  return `UPDATE meta_ui_resource
     SET default_roles = REPLACE(default_roles::text, '"sys.admin"', '"auth.admin"')::jsonb
     WHERE default_roles::text LIKE '%sys.admin%'`;
}

/**
 * Init-data matches xml_id. Rename leftover sys/base role identities in place
 * before bootstrap writes the new names, otherwise upgrade seeds a second role row.
 */
export async function remapLegacyAuthRoleIdentity(): Promise<void> {
  const db = resolveDb();
  if (!db?.execute) return;

  const statements = [
    `UPDATE auth_role AS t
       SET code = 'auth.admin'
       WHERE t.code = 'sys.admin'
         AND NOT EXISTS (SELECT 1 FROM auth_role newer WHERE newer.code = 'auth.admin')`,
    `UPDATE auth_role AS t
       SET code = REPLACE(t.code, 'sys.admin', 'auth.admin')
       WHERE t.code LIKE '%sys.admin%'
         AND NOT EXISTS (
           SELECT 1 FROM auth_role newer
           WHERE newer.code = REPLACE(t.code, 'sys.admin', 'auth.admin')
         )`,
    renameXmlNameSql('role_sys_admin', 'role_admin'),
    renameXmlNameSql('role_base_user', 'role_user'),
    renameXmlNameSql('userrole_admin_sys_admin', 'userrole_admin_admin'),
    renameXmlNameSql('e2e_role_sys_admin', 'e2e_role_admin'),
    renameXmlNameSql('e2e_role_base_user', 'e2e_role_user'),
    replaceXmlTokenSql('sys_admin', 'admin'),
    replaceXmlTokenSql('base_user', 'user'),
    defaultRolesRemapSql(dialectName(db)),
  ];

  for (const sql of statements) {
    await execSql(db, sql);
  }
}
