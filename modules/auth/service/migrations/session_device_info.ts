// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext } from '@/core/service/api';
import { Migration } from '@/core/service/api/model';
import Session from '../models/session';

/** Must match modules/auth/package.json version for upgrade selection. */
export const SESSION_DEVICE_INFO_MIGRATION_VERSION = '0.0.0-20261222161000';

const SESSION_TABLE = 'auth_session';
const DEVICE_INFO_COLUMN = 'device_info';
const DEVICE_INFO_OBSOLETE = `${DEVICE_INFO_COLUMN}__obsolete`;

declare const $choysum: {
  schema?: {
    replaceColumnPre?: (table: string, fromColumn: string, toColumn?: string) => void;
    replaceColumnDropObsolete?: (table: string, fromColumn: string) => void;
  };
  db?: {
    dialectName?: string;
    query: (sql: string, paramsJSON: string) => Promise<string>;
  };
};

/**
 * Migration Search/Update must see every company: the upgrade JS context only
 * activates the bootstrap admin company, and Model.sudo keeps company scope.
 * install_mode skips the company layer for this backfill only.
 */
async function withMigrationAllCompanies<T>(fn: () => Promise<T>): Promise<T> {
  return await withContext({ install_mode: true } as never, fn);
}

function dialectName(): string {
  return String($choysum?.db?.dialectName || 'postgres').toLowerCase();
}

async function queryRows(sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const query = $choysum?.db?.query;
  if (typeof query !== 'function') {
    throw new Error('session_device_info migration requires $choysum.db.query during upgrade');
  }
  const raw = await query(sql, JSON.stringify(params));
  const rows = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (rows == null) return [];
  if (!Array.isArray(rows)) {
    throw new Error('session_device_info migration: unexpected query result');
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
    const rows = await queryRows(`PRAGMA table_info(${SESSION_TABLE})`);
    return rows.some(row => String(rowValue(row, 'name') || '') === column);
  }
  if (dialect === 'mysql') {
    const rows = await queryRows(
      'SELECT COLUMN_NAME AS name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ? LIMIT 1',
      [SESSION_TABLE, column]
    );
    return rows.length > 0;
  }
  const rows = await queryRows(
    'SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? AND column_name = ? LIMIT 1',
    [SESSION_TABLE, column]
  );
  return rows.length > 0;
}

async function columnPhysicalType(column: string): Promise<string> {
  const dialect = dialectName();
  if (dialect === 'sqlite' || dialect === 'sqlite3') {
    const rows = await queryRows(`PRAGMA table_info(${SESSION_TABLE})`);
    const hit = rows.find(row => String(rowValue(row, 'name') || '') === column);
    return String(rowValue(hit || {}, 'type') || '').toLowerCase();
  }
  if (dialect === 'mysql') {
    const rows = await queryRows(
      'SELECT DATA_TYPE AS data_type FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ? LIMIT 1',
      [SESSION_TABLE, column]
    );
    return String(rowValue(rows[0] || {}, 'data_type') || '').toLowerCase();
  }
  const rows = await queryRows(
    'SELECT data_type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? AND column_name = ? LIMIT 1',
    [SESSION_TABLE, column]
  );
  return String(rowValue(rows[0] || {}, 'data_type') || '').toLowerCase();
}

function isJsonPhysicalType(physical: string): boolean {
  return physical === 'jsonb' || physical === 'json' || physical === 'jsonobject';
}

/**
 * Coerce a stored DeviceInfo value into a JSON object.
 * JSON object strings stay objects; other leftovers are wrapped so no row is dropped.
 */
export function coerceStoredDeviceInfo(raw: unknown): Record<string, unknown> {
  if (raw == null) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return { value: parsed };
    } catch {
      return { raw: trimmed };
    }
  }
  return { value: raw };
}

async function copyObsoleteDeviceInfoPage(afterId: string): Promise<{ afterId: string; done: boolean }> {
  const limit = 200;
  const sql = afterId
    ? `SELECT id, ${DEVICE_INFO_OBSOLETE} FROM ${SESSION_TABLE} WHERE id > ? ORDER BY id ASC LIMIT ${limit}`
    : `SELECT id, ${DEVICE_INFO_OBSOLETE} FROM ${SESSION_TABLE} ORDER BY id ASC LIMIT ${limit}`;
  const rows = await queryRows(sql, afterId ? [afterId] : []);
  for (const row of rows) {
    const id = String(rowValue(row, 'id') || '').trim();
    if (!id) continue;
    const next = coerceStoredDeviceInfo(rowValue(row, DEVICE_INFO_OBSOLETE));
    await Session.sudo(
      () => Session.UpdateById(id, { DeviceInfo: next } as never, ['Id'] as never),
      { hint: 'auth.migration.sessionDeviceInfo.write' }
    );
  }
  if (rows.length < limit) {
    return { afterId: '', done: true };
  }
  const nextId = String(rowValue(rows[rows.length - 1] || {}, 'id') || '').trim();
  if (!nextId || nextId === afterId) {
    return { afterId: '', done: true };
  }
  return { afterId: nextId, done: false };
}

export class AuthSessionDeviceInfoMigration {
  @Migration({
    version: SESSION_DEVICE_INFO_MIGRATION_VERSION,
    phase: 'pre',
    order: 0,
    name: 'session_device_info_replace_pre',
  })
  static async prepareDeviceInfoJsonColumn(): Promise<void> {
    const replaceColumnPre = $choysum?.schema?.replaceColumnPre;
    if (typeof replaceColumnPre !== 'function') {
      throw new Error('session_device_info_replace_pre requires $choysum.schema.replaceColumnPre during upgrade');
    }

    const hasLive = await columnExists(DEVICE_INFO_COLUMN);
    const hasObsolete = await columnExists(DEVICE_INFO_OBSOLETE);
    if (!hasLive) {
      // Pre already renamed the live column, or the table is not installed yet.
      return;
    }
    if (hasObsolete) {
      // Retry after Migrate re-added the json column beside leftover obsolete text.
      return;
    }
    const physical = await columnPhysicalType(DEVICE_INFO_COLUMN);
    if (isJsonPhysicalType(physical)) {
      return;
    }
    replaceColumnPre(SESSION_TABLE, DEVICE_INFO_COLUMN);
  }

  @Migration({
    version: SESSION_DEVICE_INFO_MIGRATION_VERSION,
    phase: 'post',
    order: 0,
    name: 'session_device_info_copy_json',
  })
  static async copyDeviceInfoJsonAndDropObsolete(): Promise<void> {
    const hasObsolete = await columnExists(DEVICE_INFO_OBSOLETE);
    if (!hasObsolete) {
      return;
    }
    const hasLive = await columnExists(DEVICE_INFO_COLUMN);
    if (!hasLive) {
      throw new Error('session_device_info_copy_json: device_info column missing after schema migrate');
    }

    await withMigrationAllCompanies(async () => {
      let afterId = '';
      for (;;) {
        const page = await copyObsoleteDeviceInfoPage(afterId);
        if (page.done) break;
        afterId = page.afterId;
      }
    });

    const dropObsolete = $choysum?.schema?.replaceColumnDropObsolete;
    if (typeof dropObsolete !== 'function') {
      throw new Error(
        'session_device_info_copy_json requires $choysum.schema.replaceColumnDropObsolete during upgrade'
      );
    }
    dropObsolete(SESSION_TABLE, DEVICE_INFO_COLUMN);
  }
}
