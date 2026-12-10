// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ref } from 'vue';
import { useChatPanelController, CHANNEL_HOST } from './useChatPanelController';

function makeDeps(opts?: {
  members?: Array<Record<string, unknown>>;
  channels?: Array<Record<string, unknown>>;
  messages?: Array<Record<string, unknown>>;
  getOrCreate?: (req: { PeerUserId: string }) => Promise<Record<string, unknown>>;
}) {
  const members = opts?.members ?? [
    { Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Alice' },
  ];
  const channels = opts?.channels ?? [
    { Id: 'c1', Name: 'chat-1', DisplayName: 'Alice', ChannelType: 'chat' },
  ];
  const messageRows = opts?.messages ?? [
    { Id: 'msg1', Body: 'hello', AuthorUid: 'u2', CreatedAt: '2026-01-01T00:00:00Z', Type: 'comment' },
  ];
  const calls = {
    searchMembers: 0,
    browseChannels: 0,
    searchMessages: 0,
    post: 0,
    updateMember: 0,
    getOrCreate: 0,
  };

  const channelStore = {
    BrowseMany: async (ids: string[]) => {
      calls.browseChannels += 1;
      return channels.filter(row => ids.includes(String(row.Id)));
    },
    GetOrCreateChat: async (req: { PeerUserId: string }) => {
      calls.getOrCreate += 1;
      if (opts?.getOrCreate) return opts.getOrCreate(req);
      return { Id: 'c-new', Name: 'chat-new', DisplayName: 'Peer', ChannelType: 'chat' };
    },
    CreateChannel: async () => {
      throw new Error('CreateChannel not used in panel MVP');
    },
  };

  const memberStore = {
    Search: async () => {
      calls.searchMembers += 1;
      return members;
    },
    UpdateById: async (id: string, values: { LastSeenMessageId?: string | null }) => {
      calls.updateMember += 1;
      return { Id: id, LastSeenMessageId: values.LastSeenMessageId };
    },
  };

  const messageStore = {
    Post: async (req: { Model: string; ResId: string; Body: string }) => {
      calls.post += 1;
      expect(req.Model).toBe(CHANNEL_HOST);
      messageRows.push({
        Id: `msg-${calls.post}`,
        Body: req.Body,
        AuthorUid: 'u1',
        CreatedAt: '2026-01-02T00:00:00Z',
        Type: 'comment',
      });
      return messageRows[messageRows.length - 1];
    },
    SearchByRecord: async (model: string, resId: string) => {
      calls.searchMessages += 1;
      expect(model).toBe(CHANNEL_HOST);
      expect(resId).toBeTruthy();
      return messageRows.filter(() => resId === 'c1' || resId === 'c-new');
    },
  };

  const createModelStore = (modelName: string) => {
    if (modelName === 'message.Channel') return channelStore;
    if (modelName === 'message.ChannelMember') return memberStore;
    if (modelName === 'message.Message') return messageStore;
    throw new Error(`unexpected model ${modelName}`);
  };

  return { deps: { createModelStore: createModelStore as any }, calls, members, channels, messageRows };
}

test('useChatPanelController: refreshSessions builds session list', async () => {
  const open = ref(false);
  const { deps, calls } = makeDeps();
  const ctrl = useChatPanelController({ open, deps });
  await ctrl.refreshSessions();
  expect(calls.searchMembers).toBe(1);
  expect(calls.browseChannels).toBe(1);
  expect(ctrl.sessions.value).toEqual([
    {
      memberId: 'm1',
      channelId: 'c1',
      label: 'Alice',
      channelType: 'chat',
      lastSeenMessageId: '',
      unread: false,
    },
  ]);
});

test('useChatPanelController: selectSession loads thread and advances LastSeen', async () => {
  const open = ref(false);
  const { deps, calls } = makeDeps();
  const ctrl = useChatPanelController({ open, deps });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  expect(ctrl.selectedChannelId.value).toBe('c1');
  expect(ctrl.messages.value.map(row => row.Id)).toEqual(['msg1']);
  expect(calls.updateMember).toBe(1);
  expect(ctrl.sessions.value[0]?.lastSeenMessageId).toBe('msg1');
});

test('useChatPanelController: postBody posts and refreshes thread', async () => {
  const open = ref(false);
  const { deps, calls } = makeDeps();
  const ctrl = useChatPanelController({ open, deps });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  await ctrl.postBody('  hi again  ');
  expect(calls.post).toBe(1);
  expect(ctrl.messages.value.some(row => row.Body === 'hi again')).toBe(true);
});

test('useChatPanelController: openChatWithPeer creates chat and selects it', async () => {
  const open = ref(false);
  const { deps, calls } = makeDeps({
    getOrCreate: async () => ({
      Id: 'c-new',
      Name: 'chat-new',
      DisplayName: 'Bob',
      ChannelType: 'chat',
    }),
    members: [
      { Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Alice' },
      { Id: 'm2', ChannelId: 'c-new', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Bob' },
    ],
    channels: [
      { Id: 'c1', Name: 'chat-1', DisplayName: 'Alice', ChannelType: 'chat' },
      { Id: 'c-new', Name: 'chat-new', DisplayName: 'Bob', ChannelType: 'chat' },
    ],
    messages: [],
  });
  const ctrl = useChatPanelController({ open, deps });
  ctrl.showOpenChat.value = true;
  ctrl.peerUserIdDraft.value = 'user-b';
  await ctrl.openChatWithPeer('user-b');
  expect(calls.getOrCreate).toBe(1);
  expect(ctrl.showOpenChat.value).toBe(false);
  expect(ctrl.selectedChannelId.value).toBe('c-new');
  expect(ctrl.sessions.value.some(item => item.channelId === 'c-new')).toBe(true);
});

test('useChatPanelController: onPanelOpenChange refreshes when opening', async () => {
  const open = ref(false);
  const { deps, calls } = makeDeps();
  const ctrl = useChatPanelController({ open, deps });
  await ctrl.onPanelOpenChange(true);
  expect(open.value).toBe(true);
  expect(calls.searchMembers).toBe(1);
  expect(ctrl.panelTab.value).toBe('messages');
});
