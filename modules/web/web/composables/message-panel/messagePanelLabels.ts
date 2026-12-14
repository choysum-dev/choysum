// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { firstGrapheme } from '@/web/web/components/layout/appRailGlyph';

/**
 * Session list title: chat pair names never surface id fragments.
 */
export function humanizeSessionLabel(label: unknown, channelType: unknown): string {
  const type = String(channelType ?? '').trim() || 'channel';
  const raw = String(label ?? '').trim();
  if (!raw) {
    return type === 'chat' ? 'Direct message' : type === 'group' ? 'Group' : 'Channel';
  }
  if (type === 'chat' && /^chat:/i.test(raw)) return 'Direct message';
  return raw;
}

/**
 * Avatar fallback initials — aligned with AuthSidebarUserMenu:
 * two ASCII words → two letters; otherwise first grapheme only.
 */
export function initialsFromLabel(label: unknown): string {
  const text = String(label ?? '').trim();
  if (!text) return '?';
  const parts = text.split(/\s+/).filter(Boolean);
  const isAscii = (part: string) => /^[\x00-\x7F]+$/.test(part);
  if (parts.length >= 2 && isAscii(parts[0] || '') && isAscii(parts[1] || '')) {
    const a = firstGrapheme(parts[0] || '');
    const b = firstGrapheme(parts[1] || '');
    return `${a}${b}`.toUpperCase() || firstGrapheme(text);
  }
  return firstGrapheme(text);
}

/** Whether a message row was authored by the signed-in user. */
export function isOwnChatMessage(authorUid: unknown, selfUserId: unknown, selfUsername?: unknown): boolean {
  const author = String(authorUid ?? '').trim();
  if (!author) return false;
  const id = String(selfUserId ?? '').trim();
  if (id && author === id) return true;
  const username = String(selfUsername ?? '').trim();
  return !!username && author === username;
}

/** Compact channel-type label for thread chrome (avoid repeating on every session row). */
export function channelTypeLabel(channelType: unknown): string {
  const type = String(channelType ?? '').trim();
  if (type === 'chat') return 'Direct message';
  if (type === 'group') return 'Group';
  if (type === 'channel') return 'Channel';
  return type || 'Channel';
}

/**
 * Peer user id from chat pair key `uidA:uidB` (unordered) given the signed-in user.
 * Empty when self is unknown or not in the pair.
 */
export function peerIdFromChatPairKey(pairKey: unknown, selfUserId: unknown): string {
  const self = String(selfUserId ?? '').trim();
  if (!self) return '';
  const parts = String(pairKey ?? '')
    .split(':')
    .map(part => part.trim())
    .filter(Boolean);
  if (parts.length !== 2) return '';
  if (parts[0] === self) return parts[1] || '';
  if (parts[1] === self) return parts[0] || '';
  return '';
}

function asDate(value: unknown): Date | null {
  if (value == null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Short wall-clock label for message rows (local timezone). */
export function formatChatMessageTime(value: unknown): string {
  const date = asDate(value);
  if (!date) return '';
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export type ChatSessionTimeLabel =
  | { kind: 'empty' }
  | { kind: 'justNow' }
  | { kind: 'minutes'; n: number }
  | { kind: 'hours'; n: number }
  | { kind: 'absolute'; text: string };

/** Session-list time: relative for the current day, short date otherwise. */
export function chatSessionTimeLabel(value: unknown, now = new Date()): ChatSessionTimeLabel {
  const date = asDate(value);
  if (!date) return { kind: 'empty' };
  const diff = now.getTime() - date.getTime();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay && diff >= 0 && diff < 60_000) return { kind: 'justNow' };
  if (sameDay && diff >= 0 && diff < 60 * 60_000) return { kind: 'minutes', n: Math.max(1, Math.floor(diff / 60_000)) };
  if (sameDay && diff >= 0) return { kind: 'hours', n: Math.max(1, Math.floor(diff / 3_600_000)) };
  return { kind: 'absolute', text: formatChatSessionTime(value, now) };
}

/** Session-list timestamp: clock for today, short date otherwise. */
export function formatChatSessionTime(value: unknown, now = new Date()): string {
  const date = asDate(value);
  if (!date) return '';
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** One-line preview for the session list (whitespace collapsed). */
export function previewMessageBody(body: unknown, maxLen = 72): string {
  const text = String(body ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  if (text.length <= maxLen) return text;
  const SegmenterCtor =
    typeof Intl !== 'undefined'
      ? (Intl as unknown as {
          Segmenter?: new (
            locale?: string,
            opts?: { granularity: string }
          ) => { segment: (t: string) => Iterable<{ segment: string }> };
        }).Segmenter
      : undefined;
  if (!SegmenterCtor) {
    if (text.length <= maxLen) return text;
    return `${text.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
  }
  let out = '';
  try {
    const segmenter = new SegmenterCtor(undefined, { granularity: 'grapheme' });
    for (const part of segmenter.segment(text)) {
      const g = part.segment;
      if (out.length + g.length > Math.max(1, maxLen - 1)) break;
      out += g;
    }
  } catch {
    if (text.length <= maxLen) return text;
    return `${text.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
  }
  if (!out) return '…';
  if (out === text) return text;
  return `${out.trimEnd()}…`;
}

/**
 * Human label for auth.User rows in chat chrome.
 * Prefer FullName / name parts over DisplayName when DisplayName merely mirrors Username.
 */
export function messagePanelUserLabel(
  row:
    | {
        DisplayName?: unknown;
        FullName?: unknown;
        FirstName?: unknown;
        LastName?: unknown;
        Username?: unknown;
        Id?: unknown;
      }
    | undefined,
  fallback = ''
): string {
  if (!row) return fallback;
  const full =
    String(row.FullName ?? '').trim() ||
    [String(row.FirstName ?? '').trim(), String(row.LastName ?? '').trim()].filter(Boolean).join(' ');
  const username = String(row.Username ?? '').trim();
  const display = String(row.DisplayName ?? '').trim();
  if (full) return full;
  if (display && display.toLowerCase() !== username.toLowerCase()) return display;
  return username || String(row.Id ?? '').trim() || fallback;
}

/** Show @username under the primary label only when it adds information. */
export function shouldShowPeerUsername(label: unknown, username: unknown): boolean {
  const name = String(label ?? '').trim();
  const login = String(username ?? '').trim();
  if (!login) return false;
  if (!name) return true;
  return name.toLowerCase() !== login.toLowerCase();
}

/** Calendar-day key for grouping thread messages (local timezone). */
export function chatDayKey(value: unknown): string {
  const date = asDate(value);
  if (!date) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Classify a message day relative to `now` for separator copy. */
export function classifyChatDay(
  value: unknown,
  now = new Date()
): 'today' | 'yesterday' | 'other' {
  const date = asDate(value);
  if (!date) return 'other';
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startMsg = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round((startToday.getTime() - startMsg.getTime()) / 86_400_000);
  if (diffDays === 0) return 'today';
  if (diffDays === 1) return 'yesterday';
  return 'other';
}

/** Locale date heading when the day is neither today nor yesterday. */
export function formatChatDayOther(value: unknown): string {
  const date = asDate(value);
  if (!date) return '';
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Session-list preview line. When the latest message is own, callers pass a
 * translated "You: …" / "我：…" prefix via `ownPrefix`.
 */
export function formatSessionPreview(
  preview: unknown,
  opts?: { lastMessageOwn?: boolean; ownPrefix?: string }
): string {
  const text = String(preview ?? '').trim();
  if (!text) return '';
  if (opts?.lastMessageOwn && opts.ownPrefix) {
    return `${opts.ownPrefix}${text}`;
  }
  return text;
}

export type ChatTimelineDay = { kind: 'day'; key: string; at: string | number | Date };
export type ChatTimelineMessage<T> = { kind: 'message'; row: T };
export type ChatTimelineItem<T> = ChatTimelineDay | ChatTimelineMessage<T>;

/** Insert day separators ahead of the first message of each local calendar day. */
export function buildChatTimeline<T extends { Id?: unknown; CreatedAt?: unknown }>(
  rows: T[]
): ChatTimelineItem<T>[] {
  const out: ChatTimelineItem<T>[] = [];
  let prevKey = '';
  for (const row of rows) {
    const key = chatDayKey(row.CreatedAt);
    if (key && key !== prevKey) {
      out.push({ kind: 'day', key, at: row.CreatedAt as string | number | Date });
      prevKey = key;
    }
    out.push({ kind: 'message', row });
  }
  return out;
}
