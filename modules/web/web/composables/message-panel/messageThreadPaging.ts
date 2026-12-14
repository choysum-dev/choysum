// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { MessagePanelMessageRow } from './messagePanelStores';

/** Newest-window page size for channel/discussion threads (SearchByRecord clamps at 200). */
export const THREAD_PAGE_LIMIT = 40;
/** Hard cap for retained thread rows so background refresh cannot truncate further history. */
export const THREAD_MAX_LIMIT = 200;

function asId(value: unknown): string {
  return String(value ?? '').trim();
}

/** Keyset cursor from the oldest loaded row (CreatedAt asc threads). */
export function beforeCursorFromRow(
  row: MessagePanelMessageRow | undefined
): { CreatedAt: string; Id: string } | null {
  if (!row) return null;
  const id = asId(row.Id);
  if (!id || row.CreatedAt == null || row.CreatedAt === '') return null;
  let createdAt: string;
  if (row.CreatedAt instanceof Date) {
    if (Number.isNaN(row.CreatedAt.getTime())) return null;
    createdAt = row.CreatedAt.toISOString();
  } else if (typeof row.CreatedAt === 'number') {
    if (!Number.isFinite(row.CreatedAt)) return null;
    const asDate = new Date(row.CreatedAt);
    if (Number.isNaN(asDate.getTime())) return null;
    createdAt = asDate.toISOString();
  } else {
    const text = String(row.CreatedAt).trim();
    if (!text) return null;
    if (/^-?\d+$/.test(text)) {
      const asDate = new Date(Number(text));
      if (Number.isNaN(asDate.getTime())) return null;
      createdAt = asDate.toISOString();
    } else {
      createdAt = text;
    }
  }
  return { CreatedAt: createdAt, Id: id };
}

/** Prepend older SearchByRecord rows without duplicating ids already in the thread. */
export function prependUniqueMessages(
  older: MessagePanelMessageRow[],
  existing: MessagePanelMessageRow[]
): MessagePanelMessageRow[] {
  if (older.length === 0) return existing;
  const seen = new Set(existing.map(row => asId(row.Id)).filter(Boolean));
  const prefix: MessagePanelMessageRow[] = [];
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

function messageTimeMs(value: unknown): number {
  if (value == null || value === '') return 0;
  const date = value instanceof Date ? value : new Date(String(value));
  const ms = date.getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

function isStrictlyOlder(a: MessagePanelMessageRow, b: MessagePanelMessageRow): boolean {
  const delta = messageTimeMs(a.CreatedAt) - messageTimeMs(b.CreatedAt);
  if (delta !== 0) return delta < 0;
  return asId(a.Id) < asId(b.Id);
}

/**
 * Merge a newest SearchByRecord window into already-loaded history.
 * Keeps older pages that fall before the newest window; drops overlapping ids;
 * trims from the oldest end when over {@link THREAD_MAX_LIMIT}.
 */
export function reconcileNewestIntoHistory(
  newest: MessagePanelMessageRow[],
  existing: MessagePanelMessageRow[]
): MessagePanelMessageRow[] {
  if (newest.length === 0) return existing;
  if (existing.length === 0) return newest.slice();
  const newestIds = new Set(newest.map(row => asId(row.Id)).filter(Boolean));
  const oldestNew = newest[0]!;
  const older = existing.filter(row => {
    const id = asId(row.Id);
    if (!id || newestIds.has(id)) return false;
    return isStrictlyOlder(row, oldestNew);
  });
  const merged = [...older, ...newest];
  if (merged.length <= THREAD_MAX_LIMIT) return merged;
  return merged.slice(merged.length - THREAD_MAX_LIMIT);
}
