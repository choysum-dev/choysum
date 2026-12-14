// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  MESSAGE_PANEL_OPEN_EVENT,
  readMessagePanelQuery,
  requestOpenMessagePanel,
  subscribeOpenMessagePanel,
} from './messagePanelBus';

test('readMessagePanelQuery reads messageChannel and messagePeer', () => {
  expect(readMessagePanelQuery('')).toBeNull();
  expect(readMessagePanelQuery('?messageChannel=c1')).toEqual({ channelId: 'c1', peerUserId: '' });
  expect(readMessagePanelQuery('messagePeer=u2')).toEqual({ channelId: '', peerUserId: 'u2' });
  expect(readMessagePanelQuery('?messageChannel=c1&messagePeer=u2')).toEqual({ channelId: 'c1', peerUserId: 'u2' });
  const discussionSeen: unknown[] = [];
  const stopDiscussion = subscribeOpenMessagePanel(req => {
    discussionSeen.push(req);
  });
  requestOpenMessagePanel({ model: 'base.Company', resId: 'cmp1' });
  stopDiscussion();
  expect(discussionSeen).toEqual([{ channelId: '', peerUserId: '', model: 'base.Company', resId: 'cmp1' }]);
});

test('requestOpenMessagePanel notifies subscribers and ignores empty requests', () => {
  const seen: Array<{ channelId?: string; peerUserId?: string }> = [];
  const stop = subscribeOpenMessagePanel(req => {
    seen.push(req);
  });
  requestOpenMessagePanel({});
  requestOpenMessagePanel({ channelId: ' c9 ' });
  requestOpenMessagePanel({ peerUserId: 'u8' });
  stop();
  requestOpenMessagePanel({ channelId: 'later' });
  expect(seen).toEqual([
    { channelId: 'c9', peerUserId: '', model: '', resId: '' },
    { channelId: '', peerUserId: 'u8', model: '', resId: '' },
  ]);
  expect(MESSAGE_PANEL_OPEN_EVENT).toBe('choysum:message-panel-open');
});

test('requestOpenMessagePanel dispatches when CustomEvent is available', () => {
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
    requestOpenMessagePanel({ channelId: 'c-event' });
  } finally {
    if (prevDispatch) window.dispatchEvent = prevDispatch;
    else delete (window as any).dispatchEvent;
    g.CustomEvent = prev;
  }
  expect(seen.length).toBe(1);
});

test('requestOpenMessagePanel skips window dispatch when CustomEvent is unavailable', () => {
  const g = globalThis as any;
  const prevCE = g.CustomEvent;
  const prevDispatch = window.dispatchEvent;
  g.CustomEvent = undefined;
  window.dispatchEvent = ((() => {
    throw new Error('dispatch should not run');
  }) as typeof window.dispatchEvent);
  const seen: unknown[] = [];
  const stop = subscribeOpenMessagePanel(req => {
    seen.push(req);
  });
  try {
    requestOpenMessagePanel({ channelId: 'c-no-ce' });
  } finally {
    stop();
    g.CustomEvent = prevCE;
    window.dispatchEvent = prevDispatch;
  }
  expect(seen).toEqual([{ channelId: 'c-no-ce', peerUserId: '', model: '', resId: '' }]);
});

test('requestOpenMessagePanel skips window dispatch when dispatchEvent is missing', () => {
  const prevDispatch = window.dispatchEvent;
  delete (window as { dispatchEvent?: unknown }).dispatchEvent;
  const seen: unknown[] = [];
  const stop = subscribeOpenMessagePanel(req => {
    seen.push(req);
  });
  try {
    requestOpenMessagePanel({ peerUserId: 'u9' });
  } finally {
    stop();
    window.dispatchEvent = prevDispatch;
  }
  expect(seen).toEqual([{ channelId: '', peerUserId: 'u9', model: '', resId: '' }]);
});
