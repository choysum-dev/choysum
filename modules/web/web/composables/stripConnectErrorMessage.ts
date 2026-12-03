// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Prefer Connect `rawMessage` when present; otherwise strip a leading `[code]`
 * prefix from Error.message so dialog banners stay human-readable.
 */
export function stripConnectErrorMessage(error: unknown): string {
  if (error != null && typeof error === 'object') {
    const raw = (error as { rawMessage?: unknown }).rawMessage;
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (trimmed) return trimmed;
    }
  }
  const msg =
    error instanceof Error
      ? String(error.message || '')
      : error == null
        ? ''
        : String(error);
  const trimmed = msg.trim();
  if (!trimmed) return '';
  return trimmed.replace(/^\[[^\]]+\]\s*/u, '').trim() || trimmed;
}
