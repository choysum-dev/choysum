// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/** Unwrap a list selection row, which may be a record or a `{ kind, payload }` wrapper. */
export function unwrapCurrencyListRecord(row: unknown): Record<string, unknown> | null {
  if (!row || typeof row !== 'object') return null;
  const record = row as Record<string, unknown>;
  if (record.payload && typeof record.payload === 'object') {
    return record.payload as Record<string, unknown>;
  }
  return record;
}

/** Currency ids from list selection, including wrapped `{ kind, key, payload }` rows. */
export function selectedCurrencyIds(selectedItems: unknown): string[] {
  const rows = Array.isArray(selectedItems) ? selectedItems : [];
  const ids: string[] = [];
  for (const row of rows) {
    const record = unwrapCurrencyListRecord(row);
    const id = String(record?.Id ?? (row as { key?: unknown })?.key ?? '').trim();
    if (id) ids.push(id);
  }
  return ids;
}
