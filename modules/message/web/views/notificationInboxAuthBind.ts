// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/** Drop subscribe/activate work when authBindGeneration advanced during bind. */
export function discardStaleInboxAuthBind(
  generation: number,
  authBindGeneration: number,
  stopAuthSubscribe: (() => void) | undefined,
  clearSubscribe: () => void,
  deactivate: () => void
): void {
  if (generation !== authBindGeneration) {
    stopAuthSubscribe?.();
    clearSubscribe();
    deactivate();
  }
}

export function clearInboxAuthOnBindError(
  generation: number,
  authBindGeneration: number,
  clearAuthenticated: () => void
): void {
  if (generation === authBindGeneration) clearAuthenticated();
}