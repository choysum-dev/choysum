// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Write trimmed text to the system clipboard.
 * Empty / whitespace-only strings are a no-op (resolves without writing).
 */
export async function copyTextToClipboard(raw: unknown): Promise<void> {
  const text = String(raw ?? '').trim();
  if (!text) return;
  const clipboard = globalThis.navigator?.clipboard;
  if (!clipboard?.writeText) {
    throw new Error('clipboard unavailable');
  }
  await clipboard.writeText(text);
}
