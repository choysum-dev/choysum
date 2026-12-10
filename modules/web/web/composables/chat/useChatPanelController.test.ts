// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ref } from 'vue';
import { useChatPanelController, CHANNEL_HOST } from './useChatPanelController';

function makeDeps(opts?: {
  members?: Array<Record<string, unknown>>;
  channels?: Array<Record<string, unknown>>;
  messages?: Array<Record<string, unknown>>;
  users?: Array<Record<string, unknown>>;
  getOrCreate?: (req: { PeerUserId: string }) => Promise<Record<string, unknown>>;
}) {
  const members = opts?.members ?? [
    { Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'me · chat' },
    { Id: 'm-peer', ChannelId: 'c1', UserId: 'u2', LastSeenMessageId: '', DisplayName: 'peer · chat' },
  ];
  const channels = opts?.channels ?? [
    {
      Id: 'c1',
      Name: 'chat:u1:u2',
      DisplayName: 'admin',
      ChannelType: 'chat',
      ChatPairKey: 'u1:u2',
    },
  ];
  const users = opts?.users ?? [
    { Id: 'u1', Username: 'admin', DisplayName: 'Admin' },
    { Id: 'u2', Username: 'bob', DisplayName: 'Bob' },
  ];
  const messageRows = opts?.messages ?? [
    { Id: 'msg1', Body: 'hello', AuthorUid: 'u2', CreatedAt: '2026-01-01T00:00:00Z', Type: 'comment' },
    { Id: 'msg2', Body: 'hi', AuthorUid: 'u1', CreatedAt: '2026-01-01T00:01:00Z', Type: 'comment' },
  ];
  const calls = {
    searchMembers: 0,
    browseChannels: 0,
    browseUsers: 0,
    searchUsers: 0,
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
      return {
        Id: 'c-new',
        Name: 'chat-new',
        DisplayName: 'Peer',
        ChannelType: 'chat',
        ChatPairKey: 'u1:u2',
      };
    },
    CreateChannel: async () => {
      throw new Error('CreateChannel not used in panel MVP');
    },
  };

  const memberStore = {
    Search: async (condition: any) => {
      calls.searchMembers += 1;
      if (condition?.And) {
        const inClause = condition.And.find((part: any) => Array.isArray(part) && part[1] === 'in');
        const ids = new Set((inClause?.[2] as string[]) || []);
        return members.filter(row => ids.has(String(row.ChannelId)));
      }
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

  const userStore = {
    BrowseMany: async (ids: string[]) => {
      calls.browseUsers += 1;
      return users.filter(row => ids.includes(String(row.Id)));
    },
    Search: async () => {
      calls.searchUsers += 1;
      return users.filter(row => String(row.Id) !== 'u1');
    },
  };

  const createModelStore = (modelName: string) => {
    if (modelName === 'message.Channel') return channelStore;
    if (modelName === 'message.ChannelMember') return memberStore;
    if (modelName === 'message.Message') return messageStore;
    if (modelName === 'auth.User') return userStore;
    throw new Error(`unexpected model ${modelName}`);
  };

  return { deps: { createModelStore: createModelStore as any }, calls, members, channels, messageRows };
}

test('useChatPanelController: ChatPairKey labels peer even when DisplayName is self', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps } = makeDeps();
  const ctrl = useChatPanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  expect(ctrl.sessions.value).toEqual([
    {
      memberId: 'm1',
      channelId: 'c1',
      label: 'Bob',
      channelType: 'chat',
      peerUserId: 'u2',
      lastSeenMessageId: '',
      unread: false,
    },
  ]);
});

test('useChatPanelController: selectSession loads thread authors and LastSeen', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps, calls } = makeDeps();
  const ctrl = useChatPanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  expect(ctrl.selectedChannelId.value).toBe('c1');
  expect(ctrl.messages.value.map(row => row.Id)).toEqual(['msg1', 'msg2']);
  expect(ctrl.authorLabels.value.u2).toBe('Bob');
  expect(calls.updateMember).toBe(1);
  expect(ctrl.sessions.value[0]?.lastSeenMessageId).toBe('msg2');
});

test('useChatPanelController: clearSelectedSession returns to list', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps } = makeDeps();
  const ctrl = useChatPanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  ctrl.clearSelectedSession();
  expect(ctrl.selectedChannelId.value).toBe('');
  expect(ctrl.messages.value).toEqual([]);
});

test('useChatPanelController: postBody posts and refreshes thread', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps, calls } = makeDeps();
  const ctrl = useChatPanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  await ctrl.postBody('  hi again  ');
  expect(calls.post).toBe(1);
  expect(ctrl.messages.value.some(row => row.Body === 'hi again')).toBe(true);
});

test('useChatPanelController: searchPeers + openChatWithPeer', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps, calls } = makeDeps({
    getOrCreate: async () => ({
      Id: 'c-new',
      Name: 'chat-new',
      DisplayName: 'Bob',
      ChannelType: 'chat',
      ChatPairKey: 'u1:u2',
    }),
    members: [
      { Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Alice' },
      { Id: 'm2', ChannelId: 'c-new', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Bob' },
      { Id: 'm3', ChannelId: 'c-new', UserId: 'u2', LastSeenMessageId: '', DisplayName: 'Bob peer' },
    ],
    channels: [
      { Id: 'c1', Name: 'chat-1', DisplayName: 'Alice', ChannelType: 'chat', ChatPairKey: 'u1:u2' },
      { Id: 'c-new', Name: 'chat-new', DisplayName: 'Bob', ChannelType: 'chat', ChatPairKey: 'u1:u2' },
    ],
    messages: [],
  });
  const ctrl = useChatPanelController({ open, deps, selfUserId });
  await ctrl.searchPeers('bo');
  expect(calls.searchUsers).toBe(1);
  expect(ctrl.peerCandidates.value.some(row => row.id === 'u2')).toBe(true);

  ctrl.showOpenChat.value = true;
  await ctrl.openChatWithPeer('u2');
  expect(calls.getOrCreate).toBe(1);
  expect(ctrl.showOpenChat.value).toBe(false);
  expect(ctrl.selectedChannelId.value).toBe('c-new');
});

test('useChatPanelController: rejects opening chat with self', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps, calls } = makeDeps();
  const ctrl = useChatPanelController({ open, deps, selfUserId });
  await ctrl.openChatWithPeer('u1');
  expect(calls.getOrCreate).toBe(0);
  expect(ctrl.error.value).toMatch(/yourself/i);
});
