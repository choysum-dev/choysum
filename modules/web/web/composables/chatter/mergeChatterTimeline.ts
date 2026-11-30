// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type {
  ChatterMessageRow,
  ChatterRecordEventRow,
  ChatterTimelineEntry,
} from './chatterTypes';

export function parseChatterTimestamp(value: unknown): number | null {
  if (value == null || value === '') return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  const raw = String(value).trim();
  if (!raw) return null;
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? null : parsed;
}

const RELATION_ENVELOPE_TYPES = new Set(['ManyToOne', 'ManyToOneRef']);

function formatTrackedDisplay(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === 'object' && !Array.isArray(value) && value !== null && 'v' in value) {
    const { t, v: inner } = value as { t?: unknown; v: unknown };
    if (inner == null) return null;
    if (
      RELATION_ENVELOPE_TYPES.has(String(t || '')) &&
      typeof inner === 'object' &&
      inner !== null &&
      'id' in inner
    ) {
      const id = String((inner as { id: unknown }).id ?? '').trim();
      return id || null;
    }
    if (typeof inner === 'object') return JSON.stringify(inner);
    return String(inner);
  }
  return String(value);
}

export function mergeChatterTimeline(
  messages: ChatterMessageRow[] | null | undefined,
  recordEvents: ChatterRecordEventRow[] | null | undefined
): ChatterTimelineEntry[] {
  const entries: ChatterTimelineEntry[] = [];

  for (const row of messages || []) {
    const id = String(row?.Id || '').trim();
    const at = parseChatterTimestamp(row?.CreatedAt);
    if (!id || at == null) continue;
    entries.push({
      kind: 'message',
      id,
      at,
      type: String(row?.Type || 'comment').trim() || 'comment',
      body: String(row?.Body ?? ''),
      authorUid: row?.AuthorUid == null || String(row.AuthorUid).trim() === '' ? null : String(row.AuthorUid).trim(),
    });
  }

  for (const row of recordEvents || []) {
    const id = String(row?.Id || '').trim();
    const at = parseChatterTimestamp(row?.CreatedAt);
    if (!id || at == null) continue;
    entries.push({
      kind: 'recordEvent',
      id,
      at,
      fieldName:
        row?.FieldName == null || String(row.FieldName).trim() === '' ? null : String(row.FieldName).trim(),
      eventType: String(row?.Type || '').trim() || 'update',
      action: row?.Action == null || String(row.Action).trim() === '' ? null : String(row.Action).trim(),
      oldValue: formatTrackedDisplay(row?.OldValue),
      newValue: formatTrackedDisplay(row?.NewValue),
      actorId: row?.ActorId == null || String(row.ActorId).trim() === '' ? null : String(row.ActorId).trim(),
    });
  }

  entries.sort(compareChatterTimelineEntries);
  return entries;
}

export function compareChatterTimelineEntries(
  left: ChatterTimelineEntry,
  right: ChatterTimelineEntry
): number {
  if (left.at !== right.at) return left.at - right.at;
  if (left.kind !== right.kind) return left.kind === 'recordEvent' ? -1 : 1;
  return left.id.localeCompare(right.id);
}
