// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Migration } from '@/core/service/api/model';

/** Must match modules/auth/package.json version for upgrade selection. */
export const USER_DROP_IS_SYSTEM_MIGRATION_VERSION = '0.0.0-20261225111000';

const USER_TABLE = 'auth_user';
const IS_SYSTEM_COLUMN = 'is_system';

declare const $choysum: {
  schema?: {
    dropColumn?: (table: string, column: string) => void;
  };
  db?: {
    dialectName?: string;
    query: (sql: string, paramsJSON: string) => Promise<string>;
  };
};

function dialectName(): string {
  return String($choysum?.db?.dialectName || 'postgres').toLowerCase();
}

async function queryRows(sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const query = $choysum?.db?.query;
  if (typeof query !== 'function') {
    throw new Error('user_drop_is_system migration requires $choysum.db.query during upgrade');
  }
  const raw = await query(sql, JSON.stringify(params));
  const rows = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (rows == null) return [];
  if (!Array.isArray(rows)) {
    throw new Error('user_drop_is_system migration: unexpected query result');
  }
  return rows as Record<string, unknown>[];
}

function rowValue(row: Record<string, unknown>, key: string): unknown {
  if (Object.prototype.hasOwnProperty.call(row, key)) return row[key];
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(row)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

async function columnExists(column: string): Promise<boolean> {
  const dialect = dialectName();
  if (dialect === 'sqlite' || dialect === 'sqlite3') {
    const rows = await queryRows(`PRAGMA table_info(${USER_TABLE})`);
    return rows.some(row => String(rowValue(row, 'name') || '') === column);
  }
  if (dialect === 'mysql') {
    const rows = await queryRows(
      'SELECT COLUMN_NAME AS name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ? LIMIT 1',
      [USER_TABLE, column]
    );
    return rows.length > 0;
  }
  const rows = await queryRows(
    'SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? AND column_name = ? LIMIT 1',
    [USER_TABLE, column]
  );
  return rows.length > 0;
}

/**
 * Drop leftover auth_user.is_system after identity moved to xml_id auth.user_choybot.
 * Schema leftover columns are not auto-dropped.
 */
export class AuthUserDropIsSystemMigration {
  @Migration({
    version: USER_DROP_IS_SYSTEM_MIGRATION_VERSION,
    phase: 'post',
    order: 0,
    name: 'user_drop_is_system',
  })
  static async dropIsSystemColumn(): Promise<void> {
    if (!(await columnExists(IS_SYSTEM_COLUMN))) return;
    const dropColumn = $choysum?.schema?.dropColumn;
    if (typeof dropColumn !== 'function') {
      throw new Error('user_drop_is_system requires $choysum.schema.dropColumn during upgrade');
    }
    dropColumn(USER_TABLE, IS_SYSTEM_COLUMN);
  }
}
