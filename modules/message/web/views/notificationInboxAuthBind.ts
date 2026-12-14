// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

export type InboxAuthSubscribeHandle = {
  stop?: () => void;
};

/** Drop subscribe/activate work when authBindGeneration advanced during bind. */
export function discardStaleInboxAuthBind(
  generation: number,
  authBindGeneration: number,
  subscribe: InboxAuthSubscribeHandle,
  deactivate: () => void
): void {
  if (generation !== authBindGeneration) {
    subscribe.stop?.();
    subscribe.stop = undefined;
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

export function teardownNotificationInboxAuthBinding(options: {
  bumpGeneration: () => void;
  subscribe: InboxAuthSubscribeHandle;
  deactivate: () => void;
}): void {
  options.bumpGeneration();
  options.subscribe.stop?.();
  options.subscribe.stop = undefined;
  options.deactivate();
}