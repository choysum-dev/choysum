// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/** Window event used to open the shell message panel from comments, notifications, or a query deep link. */
export const MESSAGE_PANEL_OPEN_EVENT = 'choysum:message-panel-open';

export type MessagePanelOpenRequest = {
  channelId?: string;
  peerUserId?: string;
  model?: string;
  resId?: string;
};

type MessagePanelOpenHandler = (req: MessagePanelOpenRequest) => void;

const handlers = new Set<MessagePanelOpenHandler>();

function asToken(value: unknown): string {
  return String(value ?? '').trim();
}

function normalizeRequest(req: MessagePanelOpenRequest): MessagePanelOpenRequest | null {
  const channelId = asToken(req.channelId);
  const peerUserId = asToken(req.peerUserId);
  const model = asToken(req.model);
  const resId = asToken(req.resId);
  if (!channelId && !peerUserId && !(model && resId)) return null;
  return { channelId, peerUserId, model, resId };
}

/** Ask the mounted message panel to open, optionally selecting a channel or peer. */
export function requestOpenMessagePanel(req: MessagePanelOpenRequest): void {
  const detail = normalizeRequest(req);
  if (!detail) return;
  for (const handler of [...handlers]) handler(detail);
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  if (typeof CustomEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent(MESSAGE_PANEL_OPEN_EVENT, {
        detail,
      })
    );
  }
}

/** Subscribe to message panel open requests. Returns an unsubscribe function. */
export function subscribeOpenMessagePanel(handler: MessagePanelOpenHandler): () => void {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

/** Read `?messageChannel=` / `?messagePeer=` from the current location. */
export function readMessagePanelQuery(search?: string): MessagePanelOpenRequest | null {
  const raw = search ?? (typeof window !== 'undefined' ? window.location?.search : '') ?? '';
  const params = new URLSearchParams(raw.startsWith('?') ? raw.slice(1) : raw);
  const channelId = asToken(params.get('messageChannel'));
  const peerUserId = asToken(params.get('messagePeer'));
  if (!channelId && !peerUserId) return null;
  return { channelId, peerUserId };
}
