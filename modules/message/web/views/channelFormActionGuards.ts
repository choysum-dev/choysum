// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/** Unwrap Form Browse RecordRow `{ key, payload }` or flat rows. */
export function unwrapChannelRow(row: unknown): Record<string, unknown> | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as Record<string, unknown>;
  if (r.payload && typeof r.payload === 'object') return r.payload as Record<string, unknown>;
  return r;
}

/** Whether Copy is allowed for the current channel detail row. */
export function shouldAllowChannelCopy(rows: unknown[], recordId: string): boolean {
  const currentId = String(recordId ?? '').trim();
  if (!currentId) return true;
  const fields = (Array.isArray(rows) ? rows : [])
    .map(unwrapChannelRow)
    .find(data => data && String(data.Id ?? '').trim() === currentId);
  if (!fields) return false;
  const channelType = String(fields.ChannelType ?? '').trim().toLowerCase();
  const pair = String(fields.ChatPairKey ?? '').trim();
  if (channelType === 'chat' || pair) return false;
  return true;
}

/** Form `can-action` hook: ACL first, then copy policy for the loaded browse row. */
export function canChannelFormAction(
  actionId: string | undefined,
  rows: unknown[],
  recordId: string,
  aclCheck: ((actionId: string) => boolean) | undefined,
  copyActionId: string | undefined
): boolean {
  if (typeof aclCheck !== 'function') return false;
  const id = String(actionId ?? '').trim();
  if (!id || !aclCheck(id)) return false;
  const copyId = String(copyActionId ?? '').trim();
  if (copyId && id === copyId && !shouldAllowChannelCopy(rows, recordId)) return false;
  return true;
}