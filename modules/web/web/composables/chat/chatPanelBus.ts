// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/** Window event used to open the shell Chat panel from Bell, comments, or a query deep link. */
export const CHAT_PANEL_OPEN_EVENT = 'choysum:chat-panel-open';

export type ChatPanelOpenRequest = {
  channelId?: string;
  peerUserId?: string;
  model?: string;
  resId?: string;
};

type ChatPanelOpenHandler = (req: ChatPanelOpenRequest) => void;

const handlers = new Set<ChatPanelOpenHandler>();

function asToken(value: unknown): string {
  return String(value ?? '').trim();
}

function normalizeRequest(req: ChatPanelOpenRequest): ChatPanelOpenRequest | null {
  const channelId = asToken(req.channelId);
  const peerUserId = asToken(req.peerUserId);
  const model = asToken(req.model);
  const resId = asToken(req.resId);
  if (!channelId && !peerUserId && !(model && resId)) return null;
  return { channelId, peerUserId, model, resId };
}

/** Ask the mounted Chat panel to open, optionally selecting a channel or peer. */
export function requestOpenChatPanel(req: ChatPanelOpenRequest): void {
  const detail = normalizeRequest(req);
  if (!detail) return;
  for (const handler of [...handlers]) handler(detail);
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  if (typeof CustomEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent(CHAT_PANEL_OPEN_EVENT, {
        detail,
      })
    );
  }
}

/** Subscribe to Chat panel open requests. Returns an unsubscribe function. */
export function subscribeOpenChatPanel(handler: ChatPanelOpenHandler): () => void {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

/** Read `?chat=` / `?chatPeer=` from the current location. */
export function readChatPanelQuery(search?: string): ChatPanelOpenRequest | null {
  const raw = search ?? (typeof window !== 'undefined' ? window.location?.search : '') ?? '';
  const params = new URLSearchParams(raw.startsWith('?') ? raw.slice(1) : raw);
  const channelId = asToken(params.get('chat'));
  const peerUserId = asToken(params.get('chatPeer'));
  if (!channelId && !peerUserId) return null;
  return { channelId, peerUserId };
}
