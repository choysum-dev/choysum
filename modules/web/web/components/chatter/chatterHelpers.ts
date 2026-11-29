// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { ChatterRecordEventEntry } from './chatterTypes';

/**
 * Formats a RecordEvent value envelope (or a plain display string) for Chatter.
 */
const RELATION_ENVELOPE_TYPES = new Set(['ManyToOne', 'ManyToOneRef']);

export function formatTrackedDisplay(value: unknown): string | null {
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
  const text = String(value);
  return text === '' ? '' : text;
}

/**
 * Formats a record-event timeline entry into a single summary line.
 */
export function formatRecordEventSummary(
  entry: ChatterRecordEventEntry,
  labels: {
    created: string;
    unlinked: string;
    changed: (field: string, oldValue: string, newValue: string) => string;
    action: (name: string) => string;
    fieldFallback: string;
  },
): string {
  const eventType = String(entry.eventType || '').trim().toLowerCase();
  if (eventType === 'create') return labels.created;
  if (eventType === 'unlink') return labels.unlinked;
  if (eventType === 'action') {
    const name = String(entry.action || '').trim();
    return labels.action(name || 'action');
  }
  const field = entry.fieldName || labels.fieldFallback;
  const oldValue = entry.oldValue == null ? '' : entry.oldValue;
  const newValue = entry.newValue == null ? '' : entry.newValue;
  return labels.changed(field, oldValue, newValue);
}

/**
 * Formats a UTC epoch ms as `YYYY-MM-DD HH:mm` (UTC wall clock).
 */
export function formatChoyUtcIso(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const year = d.getUTCFullYear();
  const y = `${year < 0 ? '-' : ''}${String(Math.abs(year)).padStart(4, '0')}`;
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const h = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  return `${y}-${mo}-${day} ${h}:${mi}`;
}

/**
 * Derives compact avatar initials from a chatter author display label.
 */
export function resolveChoyChatterInitials(label: string | null | undefined): string {
  const normalized = String(label || '').trim();
  if (!normalized) return '?';
  const firstChar = (part: string): string => Array.from(part.toUpperCase()).slice(0, 1).join('');
  const parts = normalized.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${firstChar(parts[0]!)}${firstChar(parts[1]!)}`;
  }
  return Array.from(normalized.toUpperCase()).slice(0, 2).join('');
}

/**
 * Resolves a display label for a chatter author / actor uid.
 */
export function resolveChoyChatterAuthorLabel(
  userId: string | null | undefined,
  opts: {
    currentUserId?: string | null;
    currentUserName?: string | null;
    systemLabel?: string;
    youLabel?: string;
  } = {},
): string {
  const normalized = String(userId || '').trim();
  if (!normalized) return opts.systemLabel || 'System';
  const currentId = String(opts.currentUserId || '').trim();
  if (currentId && normalized === currentId) {
    const name = String(opts.currentUserName || '').trim();
    return name || opts.youLabel || 'You';
  }
  return normalized;
}
