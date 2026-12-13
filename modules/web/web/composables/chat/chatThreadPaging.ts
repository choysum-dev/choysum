// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { ChatMessageRow } from './chatStores';

/** Newest-window page size for channel/discussion threads (SearchByRecord clamps at 200). */
export const THREAD_PAGE_LIMIT = 40;
/** Hard cap for retained thread rows so background refresh cannot truncate further history. */
export const THREAD_MAX_LIMIT = 200;

function asId(value: unknown): string {
  return String(value ?? '').trim();
}

/** Keyset cursor from the oldest loaded row (CreatedAt asc threads). */
export function beforeCursorFromRow(
  row: ChatMessageRow | undefined
): { CreatedAt: string | number | Date; Id: string } | null {
  if (!row) return null;
  const id = asId(row.Id);
  if (!id || row.CreatedAt == null || row.CreatedAt === '') return null;
  return { CreatedAt: row.CreatedAt as string | number | Date, Id: id };
}

/** Prepend older SearchByRecord rows without duplicating ids already in the thread. */
export function prependUniqueMessages(
  older: ChatMessageRow[],
  existing: ChatMessageRow[]
): ChatMessageRow[] {
  if (older.length === 0) return existing;
  const seen = new Set(existing.map(row => asId(row.Id)).filter(Boolean));
  const prefix: ChatMessageRow[] = [];
  for (const row of older) {
    const id = asId(row.Id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    prefix.push(row);
  }
  return prefix.length === 0 ? existing : [...prefix, ...existing];
}

/** How many older rows may still be appended before hitting {@link THREAD_MAX_LIMIT}. */
export function roomForOlderMessages(currentCount: number): number {
  return Math.max(0, THREAD_MAX_LIMIT - Math.max(0, currentCount));
}
