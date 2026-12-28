// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { dial, lockRowsById } from '@/core/service';
import type { SoftDeleteOptions } from '@/core/service/api/query';
import type { ModelCtor } from '@/core/service';
import type BaseModel from '@/core/service/orm/model/model';

const SQL_IDENT = /^[a-z_][a-z0-9_]*$/;

/** Locks company rows so folder-tree mutations in the same company serialize. */
export async function lockCompanyTrees(companyIds: Array<string | null | undefined>): Promise<void> {
  const Company = dial('base.Company') as unknown as typeof BaseModel;
  await lockRowsById(Company as unknown as ModelCtor<BaseModel>, companyIds);
}

type ChoysumDb = {
  dialectName?: string;
  query?: (sql: string, params: string) => Promise<unknown>;
  execute?: (sql: string, params: string) => Promise<unknown>;
};

function libraryDb(): ChoysumDb | undefined {
  return (globalThis as { $choysum?: { db?: ChoysumDb } }).$choysum?.db;
}

function requireDbQuery(): (sql: string, params: string) => Promise<unknown> {
  const query = libraryDb()?.query;
  if (typeof query !== 'function') {
    throw new Error('library lock helpers require $choysum.db.query');
  }
  return query;
}

function requireDbExecute(): (sql: string, params: string) => Promise<unknown> {
  const execute = libraryDb()?.execute;
  if (typeof execute !== 'function') {
    throw new Error('library lock helpers require $choysum.db.execute');
  }
  return execute;
}

function sqlPlaceholders(count: number): string[] {
  const dialect = String(libraryDb()?.dialectName || 'sqlite').toLowerCase();
  if (dialect === 'postgres' || dialect === 'postgresql') {
    return Array.from({ length: count }, (_, index) => `$${index + 1}`);
  }
  return Array.from({ length: count }, () => '?');
}

function rowText(row: Record<string, unknown>, key: string): string {
  if (Object.prototype.hasOwnProperty.call(row, key)) return String(row[key] || '').trim();
  const lower = key.toLowerCase();
  for (const [entryKey, value] of Object.entries(row)) {
    if (entryKey.toLowerCase() === lower) return String(value || '').trim();
  }
  return '';
}

function sqlIdent(value: string): string {
  const ident = String(value || '').trim();
  if (!SQL_IDENT.test(ident)) {
    throw new Error(`invalid SQL identifier: ${ident}`);
  }
  return ident;
}

function parseQueryRows(raw: unknown): Record<string, unknown>[] {
  const rows = typeof raw === 'string' ? JSON.parse(raw) : raw;
  return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
}

/** Reads stored FK values, including pointers at soft-deleted targets. */
export async function loadStoredRefs(
  table: string,
  column: string,
  ids: Array<string | null | undefined>,
): Promise<Map<string, string>> {
  const unique = [...new Set(ids.map(id => String(id || '').trim()).filter(Boolean))];
  const found = new Map<string, string>();
  if (!unique.length) return found;
  const query = requireDbQuery();
  const tableName = sqlIdent(table);
  const columnName = sqlIdent(column);
  const placeholders = sqlPlaceholders(unique.length);
  const raw = await query(
    `SELECT id, ${columnName} FROM ${tableName} WHERE id IN (${placeholders.join(', ')})`,
    JSON.stringify(unique),
  );
  for (const row of parseQueryRows(raw)) {
    const id = rowText(row, 'id');
    if (!id) continue;
    found.set(id, rowText(row, columnName));
  }
  return found;
}

/** Lists child folder ids whose stored parent_id matches, including deleted rows. */
export async function loadFolderChildIds(parentIds: Array<string | null | undefined>): Promise<string[]> {
  const unique = [...new Set(parentIds.map(id => String(id || '').trim()).filter(Boolean))];
  if (!unique.length) return [];
  const query = requireDbQuery();
  const placeholders = sqlPlaceholders(unique.length);
  const raw = await query(
    `SELECT id FROM document_folder WHERE parent_id IN (${placeholders.join(', ')})`,
    JSON.stringify(unique),
  );
  return parseQueryRows(raw)
    .map(row => rowText(row, 'id'))
    .filter(Boolean);
}

/** Writes a stored folder parent_path without going through model Update. */
export async function writeFolderParentPath(id: string, parentPath: string): Promise<void> {
  const folderId = String(id || '').trim();
  if (!folderId) return;
  const execute = requireDbExecute();
  const dialect = String(libraryDb()?.dialectName || 'sqlite').toLowerCase();
  const pathPlaceholder = dialect === 'postgres' || dialect === 'postgresql' ? '$1' : '?';
  const idPlaceholder = dialect === 'postgres' || dialect === 'postgresql' ? '$2' : '?';
  await execute(
    `UPDATE document_folder SET parent_path = ${pathPlaceholder} WHERE id = ${idPlaceholder}`,
    JSON.stringify([parentPath, folderId]),
  );
}

/** Locks model rows by id using the shared sorted forUpdate helper. */
export async function lockLibraryRows(
  ModelCtor: ModelCtor<BaseModel>,
  ids: Array<string | null | undefined>,
  options?: SoftDeleteOptions,
): Promise<string[]> {
  return lockRowsById(ModelCtor, ids, options);
}
