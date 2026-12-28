// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { dial, lockRowsById } from '@/core/service';
import type { SoftDeleteOptions } from '@/core/service/api/query';
import type { ModelCtor } from '@/core/service';
import type BaseModel from '@/core/service/orm/model/model';

/** Locks company rows so folder-tree mutations in the same company serialize. */
export async function lockCompanyTrees(companyIds: Array<string | null | undefined>): Promise<void> {
  const Company = dial('base.Company') as unknown as typeof BaseModel;
  await lockRowsById(Company as unknown as ModelCtor<BaseModel>, companyIds);
}

type ChoysumDb = {
  dialectName?: string;
  query?: (sql: string, params: string) => Promise<unknown>;
};

function libraryDb(): ChoysumDb | undefined {
  return (globalThis as { $choysum?: { db?: ChoysumDb } }).$choysum?.db;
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

/** Reads stored FK values, including pointers at soft-deleted targets. */
export async function loadStoredRefs(
  table: string,
  column: string,
  ids: Array<string | null | undefined>,
): Promise<Map<string, string>> {
  const unique = [...new Set(ids.map(id => String(id || '').trim()).filter(Boolean))];
  const found = new Map<string, string>();
  if (!unique.length) return found;
  const query = libraryDb()?.query;
  if (typeof query !== 'function') return found;
  const placeholders = sqlPlaceholders(unique.length);
  const raw = await query(
    `SELECT id, ${column} FROM ${table} WHERE id IN (${placeholders.join(', ')})`,
    JSON.stringify(unique),
  );
  const rows = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!Array.isArray(rows)) return found;
  for (const row of rows as Record<string, unknown>[]) {
    const id = rowText(row, 'id');
    if (!id) continue;
    found.set(id, rowText(row, column));
  }
  return found;
}

/** Locks model rows by id using the shared sorted forUpdate helper. */
export async function lockLibraryRows(
  ModelCtor: ModelCtor<BaseModel>,
  ids: Array<string | null | undefined>,
  options?: SoftDeleteOptions,
): Promise<string[]> {
  return lockRowsById(ModelCtor, ids, options);
}
