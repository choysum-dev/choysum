// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { CommentsRecordEventChange, CommentsRecordEventEntry } from './commentsTypes';
import { firstGrapheme } from '@/web/web/components/layout/appRailGlyph';
import { formatUtcInTimeZone, getUserTimeZone } from '@/web/web/utils/datetime';

/**
 * Formats a RecordEvent value envelope (or a plain display string) for Comments.
 */
const RELATION_ENVELOPE_TYPES = new Set(['ManyToOne', 'ManyToOneId']);
const RELATION_ID_LIST_TYPES = new Set(['ManyToManyIds']);

export type FormatTrackedDisplayOpts = {
  /** Prefer this lang key when the envelope holds a translate map. */
  lang?: string | null;
  /** Map selection stored values → labels (flat fallback). */
  selectionLabels?: ReadonlyMap<string, string> | Record<string, string> | null;
  /**
   * Per-field selection labels (preferred over flat `selectionLabels` when the
   * formatting call knows the FieldName).
   */
  selectionLabelsByField?: ReadonlyMap<string, ReadonlyMap<string, string>> | null;
  /** Field name used to pick `selectionLabelsByField` when set. */
  fieldName?: string | null;
  /** Map relation ids → display names. */
  relationLabels?: ReadonlyMap<string, string> | Record<string, string> | null;
  /** Boolean envelope display (defaults True/False). */
  booleanTrueLabel?: string | null;
  booleanFalseLabel?: string | null;
};

function lookupLabel(
  table: ReadonlyMap<string, string> | Record<string, string> | null | undefined,
  key: string,
): string | null {
  if (!table || !key) return null;
  if (table instanceof Map) {
    const hit = table.get(key);
    return hit == null || String(hit).trim() === '' ? null : String(hit);
  }
  const hit = (table as Record<string, string>)[key];
  return hit == null || String(hit).trim() === '' ? null : String(hit);
}

function formatTrackedNumber(inner: unknown, type: string): string {
  if (typeof inner === 'number' && Number.isFinite(inner)) {
    if (type === 'integer' || type === 'bigint') return String(Math.trunc(inner));
    return String(inner);
  }
  const raw = String(inner ?? '').trim();
  return raw;
}

function formatTranslateMap(inner: Record<string, unknown>, lang?: string | null): string | null {
  const preferred = String(lang || '').trim();
  if (preferred) {
    const hit = inner[preferred];
    if (typeof hit === 'string' && hit.trim() !== '') return hit;
  }
  for (const value of Object.values(inner)) {
    // Only string cells count as translate entries (skip numbers / nested JSON blobs).
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  return null;
}

export function formatTrackedDisplay(
  value: unknown,
  opts: FormatTrackedDisplayOpts = {},
): string | null {
  if (value == null) return null;
  if (typeof value === 'object' && !Array.isArray(value) && value !== null && 'v' in value) {
    const { t, v: inner } = value as { t?: unknown; v: unknown };
    const type = String(t || '').trim();
    if (inner == null) return null;
    if (
      RELATION_ENVELOPE_TYPES.has(type) &&
      typeof inner === 'object' &&
      inner !== null &&
      'id' in inner
    ) {
      const id = String((inner as { id: unknown }).id ?? '').trim();
      if (!id) return null;
      return lookupLabel(opts.relationLabels, id) || id;
    }
    if (RELATION_ID_LIST_TYPES.has(type) && Array.isArray(inner)) {
      const labels: string[] = [];
      for (const item of inner) {
        const id = String(item ?? '').trim();
        if (!id) continue;
        labels.push(lookupLabel(opts.relationLabels, id) || id);
      }
      return labels.length > 0 ? labels.join(', ') : null;
    }
    if (type === 'boolean') {
      const truthy = inner === true || inner === 'true' || inner === 1 || inner === '1';
      return truthy
        ? String(opts.booleanTrueLabel || 'True')
        : String(opts.booleanFalseLabel || 'False');
    }
    if (type === 'selection') {
      const raw = String(inner).trim();
      if (!raw) return null;
      const field = String(opts.fieldName || '').trim();
      if (field && opts.selectionLabelsByField) {
        const byField = opts.selectionLabelsByField.get(field);
        const hit = byField ? lookupLabel(byField, raw) : null;
        if (hit) return hit;
      }
      return lookupLabel(opts.selectionLabels, raw) || raw;
    }
    if (type === 'monetary' || type === 'float' || type === 'integer' || type === 'bigint') {
      return formatTrackedNumber(inner, type);
    }
    // jsonobject must keep full JSON (including objects that happen to have an `id` key).
    if (type.toLowerCase() === 'jsonobject') {
      if (typeof inner === 'object' && inner !== null) return JSON.stringify(inner);
      return String(inner);
    }
    if (typeof inner === 'object' && !Array.isArray(inner) && inner !== null) {
      const translated = formatTranslateMap(inner as Record<string, unknown>, opts.lang);
      if (translated != null) return translated;
      return JSON.stringify(inner);
    }
    return String(inner);
  }
  const text = String(value);
  return text === '' ? '' : text;
}

export type RecordEventSummaryLabels = {
  created: string;
  unlinked: string;
  changed: (field: string, oldValue: string, newValue: string) => string;
  action: (name: string) => string;
  fieldFallback: string;
};

export type RecordEventChangeLine = {
  field: string;
  oldValue: string;
  newValue: string;
};

function resolveRecordEventFieldName(
  name: string | null | undefined,
  fieldFallback: string,
  fieldLabel?: (fieldName: string) => string,
): string {
  const raw = String(name || '').trim();
  if (!raw) return fieldFallback;
  if (!fieldLabel) return raw;
  const labeled = String(fieldLabel(raw) || '').trim();
  return labeled || raw;
}

/**
 * Lists field change rows for an update record-event (supports folded ChangeSets).
 */
export function listRecordEventChanges(
  entry: CommentsRecordEventEntry,
  fieldFallback: string = 'Field',
  fieldLabel?: (fieldName: string) => string,
): RecordEventChangeLine[] {
  const lines: CommentsRecordEventChange[] =
    entry.changes && entry.changes.length > 0
      ? entry.changes
      : [{ fieldName: entry.fieldName, oldValue: entry.oldValue, newValue: entry.newValue }];
  return lines.map(change => ({
    field: resolveRecordEventFieldName(change.fieldName, fieldFallback, fieldLabel),
    oldValue: change.oldValue == null ? '' : change.oldValue,
    newValue: change.newValue == null ? '' : change.newValue,
  }));
}

/**
 * Formats a record-event timeline entry into a summary (single or multi-line).
 */
export function formatRecordEventSummary(
  entry: CommentsRecordEventEntry,
  labels: RecordEventSummaryLabels,
  fieldLabel?: (fieldName: string) => string,
): string {
  const eventType = String(entry.eventType || '').trim().toLowerCase();
  if (eventType === 'create') return labels.created;
  if (eventType === 'unlink') return labels.unlinked;
  if (eventType === 'action') {
    const name = String(entry.action || '').trim();
    return labels.action(name || 'action');
  }

  return listRecordEventChanges(entry, labels.fieldFallback, fieldLabel)
    .map(change => labels.changed(change.field, change.oldValue, change.newValue))
    .join('\n');
}

/**
 * Formats a timeline timestamp in the user timezone (`YYYY-MM-DD HH:mm`).
 * Falls back to UTC wall clock when zone conversion fails.
 */
export function formatChoyUtcIso(
  ms: number | null | undefined,
  tz: string = getUserTimeZone(),
): string {
  if (ms == null || !Number.isFinite(ms)) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const zoned = formatUtcInTimeZone(d, 'YYYY-MM-DD HH:mm', tz || 'UTC');
  // dayjs can emit malformed years for BCE / year 0 (e.g. `00-1-…`); only trust ISO-like padding.
  if (zoned && /^-?\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(zoned)) return zoned;
  const year = d.getUTCFullYear();
  const y = `${year < 0 ? '-' : ''}${String(Math.abs(year)).padStart(4, '0')}`;
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const h = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  return `${y}-${mo}-${day} ${h}:${mi}`;
}

export type FormatChoyRelativeTimeOpts = {
  now?: number;
  tz?: string;
  labels?: {
    justNow?: string;
    minutesAgo?: (n: number) => string;
  };
};

/**
 * Relative timeline label with absolute wall clock for tooltips.
 * Under 1m → just now; under 1h → N minutes ago; same local day → HH:mm; else absolute.
 */
export function formatChoyRelativeTime(
  ms: number | null | undefined,
  opts: FormatChoyRelativeTimeOpts = {},
): { relative: string; absolute: string } {
  const tz = opts.tz || getUserTimeZone();
  const absolute = formatChoyUtcIso(ms, tz);
  if (!absolute || ms == null || !Number.isFinite(ms)) return { relative: '', absolute: '' };
  const now = opts.now ?? Date.now();
  if (!Number.isFinite(now)) return { relative: absolute, absolute };
  const delta = now - ms;
  if (delta < 0) return { relative: absolute, absolute };
  if (delta < 60_000) {
    return { relative: opts.labels?.justNow || 'just now', absolute };
  }
  if (delta < 3_600_000) {
    const n = Math.max(1, Math.floor(delta / 60_000));
    const text = opts.labels?.minutesAgo?.(n) || `${n} minutes ago`;
    return { relative: text, absolute };
  }
  const nowDay = formatUtcInTimeZone(now, 'YYYY-MM-DD', tz);
  const thenDay = formatUtcInTimeZone(ms, 'YYYY-MM-DD', tz);
  if (nowDay && thenDay && nowDay === thenDay) {
    const hm = formatUtcInTimeZone(ms, 'HH:mm', tz);
    return { relative: hm || absolute.slice(-5), absolute };
  }
  return { relative: absolute, absolute };
}

/**
 * Derives avatar initials aligned with the sidebar user menu:
 * two letters for ASCII given+family names, otherwise the first grapheme.
 */
export function resolveChoyCommentsInitials(label: string | null | undefined): string {
  const normalized = String(label || '').trim();
  if (!normalized) return '?';
  const parts = normalized.split(/\s+/).filter(Boolean);
  const isAscii = (part: string) => /^[\x00-\x7F]+$/.test(part);
  if (parts.length >= 2 && isAscii(parts[0] || '') && isAscii(parts[1] || '')) {
    const a = firstGrapheme(parts[0] || '');
    const b = firstGrapheme(parts[1] || '');
    return `${a}${b}`.toUpperCase() || firstGrapheme(normalized);
  }
  return firstGrapheme(normalized);
}

/**
 * Resolves a display label for a comments author / actor uid.
 * Always prefers a real display name (Odoo-style); never substitutes "You".
 */
export function resolveChoyCommentsAuthorLabel(
  userId: string | null | undefined,
  opts: {
    currentUserId?: string | null;
    currentUserName?: string | null;
    /** Optional cache of other users' display names. */
    userLabels?: ReadonlyMap<string, string> | Record<string, string> | null;
    systemLabel?: string;
  } = {},
): string {
  const normalized = String(userId || '').trim();
  if (!normalized) return opts.systemLabel || 'System';
  const currentId = String(opts.currentUserId || '').trim();
  if (currentId && normalized === currentId) {
    const name = String(opts.currentUserName || '').trim();
    if (name) return name;
  }
  return lookupLabel(opts.userLabels, normalized) || normalized;
}
