// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/** Chrome / NameSearch label length for Message.DisplayName. */
export const MESSAGE_DISPLAY_NAME_MAX = 80;

/** Collapses whitespace and truncates body text for chrome titles. */
export function truncateMessageBodyLabel(body: unknown, maxLen = MESSAGE_DISPLAY_NAME_MAX): string {
  const text = body == null ? '' : String(body).replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const limit = maxLen < 2 ? MESSAGE_DISPLAY_NAME_MAX : maxLen;
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}

/** Message chrome label: `type · truncated body` (omits empty parts). */
export function buildMessageDisplayName(type: unknown, body: unknown): string {
  const preview = truncateMessageBodyLabel(body);
  const kind = String(type ?? '').trim();
  if (kind && preview) return `${kind} · ${preview}`;
  return preview || kind || '';
}

/** Notification chrome label from denormalized BodyPreview. */
export function buildNotificationDisplayName(bodyPreview: unknown): string {
  return String(bodyPreview ?? '').trim();
}

/** Follower chrome label: `user · target` (omits empty parts). */
export function buildFollowerDisplayName(userLabel: unknown, targetLabel: unknown): string {
  const user = String(userLabel ?? '').trim();
  const target = String(targetLabel ?? '').trim();
  if (user && target) return `${user} · ${target}`;
  return user || target || '';
}
