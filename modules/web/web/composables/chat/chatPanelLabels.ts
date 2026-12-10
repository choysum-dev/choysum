// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/** True when a token looks like an opaque record id, not a login name. */
function looksLikeRecordId(value: string): boolean {
  return /^d[a-z0-9]{10,}$/i.test(value) || /^[0-9a-f-]{20,}$/i.test(value);
}

/**
 * Session list title: prefer peer/login fragments over raw `chat:user:id` Name keys.
 */
export function humanizeSessionLabel(label: unknown, channelType: unknown): string {
  const type = String(channelType ?? '').trim() || 'channel';
  const raw = String(label ?? '').trim();
  if (!raw) {
    return type === 'chat' ? 'Direct message' : type === 'group' ? 'Group' : 'Channel';
  }
  if (/^chat:/i.test(raw)) {
    const parts = raw.split(':').map(part => part.trim()).filter(Boolean);
    // chat:<login>:<id> → prefer login when it is not an opaque id.
    const candidate = parts.length >= 2 ? parts[1] : '';
    if (candidate && !looksLikeRecordId(candidate) && candidate.toLowerCase() !== 'chat') {
      return candidate;
    }
    return 'Direct message';
  }
  return raw;
}

/** Avatar fallback initials from a display label (1–2 chars). */
export function initialsFromLabel(label: unknown): string {
  const text = String(label ?? '').trim();
  if (!text) return '?';
  const words = text.split(/[\s·:_/.-]+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0]![0] ?? ''}${words[1]![0] ?? ''}`.toUpperCase();
  }
  return text.slice(0, 2).toUpperCase();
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

/** Short wall-clock label for message rows (local timezone). */
export function formatChatMessageTime(value: unknown): string {
  if (value == null || value === '') return '';
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}
