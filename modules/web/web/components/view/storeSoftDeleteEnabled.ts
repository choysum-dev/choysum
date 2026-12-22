// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * True when the model uses the default/enabled soft-delete lifecycle.
 * Generated stores emit `softDelete: false` only when `@Model` opts out.
 */
export function storeSoftDeleteEnabled(store: {
  metadata?: { softDelete?: boolean } | null;
} | null | undefined): boolean {
  return store?.metadata?.softDelete !== false;
}
