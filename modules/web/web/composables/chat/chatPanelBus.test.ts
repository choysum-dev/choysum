// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  CHAT_PANEL_OPEN_EVENT,
  readChatPanelQuery,
  requestOpenChatPanel,
  subscribeOpenChatPanel,
} from './chatPanelBus';

test('readChatPanelQuery reads chat and chatPeer', () => {
  expect(readChatPanelQuery('')).toBeNull();
  expect(readChatPanelQuery('?chat=c1')).toEqual({ channelId: 'c1', peerUserId: '' });
  expect(readChatPanelQuery('chatPeer=u2')).toEqual({ channelId: '', peerUserId: 'u2' });
  expect(readChatPanelQuery('?chat=c1&chatPeer=u2')).toEqual({ channelId: 'c1', peerUserId: 'u2' });
  const discussionSeen: unknown[] = [];
  const stopDiscussion = subscribeOpenChatPanel(req => {
    discussionSeen.push(req);
  });
  requestOpenChatPanel({ model: 'base.Company', resId: 'cmp1' });
  stopDiscussion();
  expect(discussionSeen).toEqual([{ channelId: '', peerUserId: '', model: 'base.Company', resId: 'cmp1' }]);
});

test('requestOpenChatPanel notifies subscribers and ignores empty requests', () => {
  const seen: Array<{ channelId?: string; peerUserId?: string }> = [];
  const stop = subscribeOpenChatPanel(req => {
    seen.push(req);
  });
  requestOpenChatPanel({});
  requestOpenChatPanel({ channelId: ' c9 ' });
  requestOpenChatPanel({ peerUserId: 'u8' });
  stop();
  requestOpenChatPanel({ channelId: 'later' });
  expect(seen).toEqual([
    { channelId: 'c9', peerUserId: '', model: '', resId: '' },
    { channelId: '', peerUserId: 'u8', model: '', resId: '' },
  ]);
  expect(CHAT_PANEL_OPEN_EVENT).toBe('choysum:chat-panel-open');
});

test('requestOpenChatPanel dispatches when CustomEvent is available', () => {
  const g = globalThis as any;
  const prev = g.CustomEvent;
  const seen: unknown[] = [];
  g.CustomEvent = class {
    type: string;
    detail: unknown;
    constructor(type: string, init?: { detail?: unknown }) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
  const prevDispatch = window.dispatchEvent;
  window.dispatchEvent = ((event: { type?: string; detail?: unknown }) => {
    seen.push(event.detail ?? event.type);
    return true;
  }) as typeof window.dispatchEvent;
  try {
    requestOpenChatPanel({ channelId: 'c-event' });
  } finally {
    if (prevDispatch) window.dispatchEvent = prevDispatch;
    else delete (window as any).dispatchEvent;
    g.CustomEvent = prev;
  }
  expect(seen.length).toBe(1);
});

test('requestOpenChatPanel skips window dispatch when CustomEvent is unavailable', () => {
  const g = globalThis as any;
  const prevCE = g.CustomEvent;
  const prevDispatch = window.dispatchEvent;
  g.CustomEvent = undefined;
  window.dispatchEvent = ((() => {
    throw new Error('dispatch should not run');
  }) as typeof window.dispatchEvent);
  const seen: unknown[] = [];
  const stop = subscribeOpenChatPanel(req => {
    seen.push(req);
  });
  try {
    requestOpenChatPanel({ channelId: 'c-no-ce' });
  } finally {
    stop();
    g.CustomEvent = prevCE;
    window.dispatchEvent = prevDispatch;
  }
  expect(seen).toEqual([{ channelId: 'c-no-ce', peerUserId: '', model: '', resId: '' }]);
});

test('requestOpenChatPanel skips window dispatch when dispatchEvent is missing', () => {
  const prevDispatch = window.dispatchEvent;
  delete (window as { dispatchEvent?: unknown }).dispatchEvent;
  const seen: unknown[] = [];
  const stop = subscribeOpenChatPanel(req => {
    seen.push(req);
  });
  try {
    requestOpenChatPanel({ peerUserId: 'u9' });
  } finally {
    stop();
    window.dispatchEvent = prevDispatch;
  }
  expect(seen).toEqual([{ channelId: '', peerUserId: 'u9', model: '', resId: '' }]);
});
