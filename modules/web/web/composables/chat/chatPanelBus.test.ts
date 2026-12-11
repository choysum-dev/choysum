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
    { channelId: 'c9', peerUserId: '' },
    { channelId: '', peerUserId: 'u8' },
  ]);
  expect(CHAT_PANEL_OPEN_EVENT).toBe('choysum:chat-panel-open');
});
