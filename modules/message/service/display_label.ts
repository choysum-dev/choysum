// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { pickRecordDisplayLabel } from '@/core/service/orm/model';
import { normalizeRefId } from '@/core/service/utils/normalization';

/** Chrome / NameSearch label length for Message.DisplayName. */
export const MESSAGE_DISPLAY_NAME_MAX = 80;

/**
 * Coerce a chrome-label candidate to a plain string.
 * ManyToOne browse may leave relation objects on the entity; never String(object).
 */
export function asPlainLabel(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'object') {
    if (Array.isArray(value)) return '';
    const row = value as Record<string, unknown>;
    const id = normalizeRefId(row) || '';
    return pickRecordDisplayLabel(row, id) || '';
  }
  const text = String(value).trim();
  return text === '[object Object]' ? '' : text;
}

/** Collapses whitespace and truncates body text for chrome titles. */
export function truncateMessageBodyLabel(body: unknown, maxLen = MESSAGE_DISPLAY_NAME_MAX): string {
  const text = asPlainLabel(body).replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const limit = maxLen < 2 ? MESSAGE_DISPLAY_NAME_MAX : maxLen;
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}

/** Message chrome label: `type · truncated body` (omits empty parts). */
export function buildMessageDisplayName(type: unknown, body: unknown): string {
  const preview = truncateMessageBodyLabel(body);
  const kind = asPlainLabel(type);
  if (kind && preview) return `${kind} · ${preview}`;
  return preview || kind || '';
}

/** Notification chrome label from denormalized BodyPreview. */
export function buildNotificationDisplayName(bodyPreview: unknown): string {
  return asPlainLabel(bodyPreview);
}

/** Follower chrome label: `user · target` (omits empty parts). */
export function buildFollowerDisplayName(userLabel: unknown, targetLabel: unknown): string {
  const user = asPlainLabel(userLabel);
  const target = asPlainLabel(targetLabel);
  if (user && target) return `${user} · ${target}`;
  return user || target || '';
}

/** True when a token looks like an opaque record id, not a login name. */
function looksLikeRecordId(value: string): boolean {
  return /^d[a-z0-9]{10,}$/i.test(value) || /^[0-9a-f-]{20,}$/i.test(value);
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

/**
 * Soften internal `chat:${ChatPairKey}` Names for chrome when the peer label is unknown.
 * Prefer a login fragment over opaque ids; never surface the raw `chat:…` key.
 */
export function humanizeChatChannelName(name: unknown): string {
  const raw = asPlainLabel(name);
  if (!raw) return '';
  if (!/^chat:/i.test(raw)) return raw;
  const parts = raw.split(':').map(part => part.trim()).filter(Boolean);
  // chat:<login-or-id>:<id> — prefer a human login token when present.
  const candidate = parts.length >= 2 ? parts[1] : '';
  if (candidate && !looksLikeRecordId(candidate) && candidate.toLowerCase() !== 'chat') {
    return candidate;
  }
  return 'Direct message';
}

/**
 * Channel chrome label: chat prefers peer user label; otherwise a humanized Name.
 * Never String(object) — callers must pass plain labels.
 */
export function buildChannelDisplayName(channelType: unknown, name: unknown, peerLabel: unknown): string {
  const type = asPlainLabel(channelType);
  const peer = asPlainLabel(peerLabel);
  if (type === 'chat' && peer) return peer;
  if (type === 'chat') return humanizeChatChannelName(name) || 'Direct message';
  return asPlainLabel(name) || peer || type || '';
}

/** ChannelMember chrome label: `user · channel` (omits empty parts). */
export function buildChannelMemberDisplayName(userLabel: unknown, channelLabel: unknown): string {
  const user = asPlainLabel(userLabel);
  const channel = asPlainLabel(channelLabel);
  if (user && channel) return `${user} · ${channel}`;
  return user || channel || '';
}
