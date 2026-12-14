// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ref } from 'vue';
import { useMessagePanelController, CHANNEL_HOST, THREAD_PAGE_LIMIT } from './useMessagePanelController';
import { THREAD_MAX_LIMIT } from './messageThreadPaging';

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
    { Id: 'u2', Username: 'bob', DisplayName: 'Bob', FullName: 'Bob Smith' },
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
    lastPeerSearch: null as unknown,
    searchMessages: 0,
    post: 0,
    updateMember: 0,
    getOrCreate: 0,
    createChannel: 0,
    invite: 0,
    leave: 0,
    kick: 0,
    lastCreateChannel: null as unknown,
    lastInvite: null as unknown,
    lastKick: null as unknown,
    lastUserSearchCondition: null as unknown,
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
        MemberCount: 2,
      };
    },
    CreateChannel: async (req: {
      Name: string;
      ChannelType: 'channel' | 'group';
      MemberUserIds?: string[] | null;
    }) => {
      calls.createChannel += 1;
      calls.lastCreateChannel = req;
      const id = 'c-created';
      const memberIds = Array.isArray(req.MemberUserIds) ? req.MemberUserIds.map(String) : [];
      channels.push({
        Id: id,
        Name: req.Name,
        DisplayName: req.Name,
        ChannelType: req.ChannelType,
        ChatPairKey: '',
        MemberCount: 1 + memberIds.length,
      });
      members.push({
        Id: 'm-created',
        ChannelId: id,
        UserId: 'u1',
        Role: 'owner',
        LastSeenMessageId: '',
        DisplayName: req.Name,
      });
      for (const userId of memberIds) {
        members.push({
          Id: `m-${userId}`,
          ChannelId: id,
          UserId: userId,
          Role: 'member',
          LastSeenMessageId: '',
          DisplayName: userId,
        });
      }
      return channels[channels.length - 1]!;
    },
    Join: async () => {
      throw new Error('Join not used in panel UI');
    },
    Leave: async (req: { ChannelId: string }) => {
      calls.leave += 1;
      const channelId = String(req.ChannelId);
      for (let i = members.length - 1; i >= 0; i--) {
        if (String(members[i]!.ChannelId) === channelId && String(members[i]!.UserId) === 'u1') {
          members.splice(i, 1);
        }
      }
      return 1;
    },
    Invite: async (req: { ChannelId: string; UserIds: string[] }) => {
      calls.invite += 1;
      calls.lastInvite = req;
      const channel = channels.find(row => String(row.Id) === String(req.ChannelId));
      for (const userId of req.UserIds) {
        members.push({
          Id: `m-inv-${userId}`,
          ChannelId: req.ChannelId,
          UserId: userId,
          Role: 'member',
          LastSeenMessageId: '',
          DisplayName: userId,
        });
      }
      if (channel) {
        channel.MemberCount = Number(channel.MemberCount || 0) + req.UserIds.length;
      }
      return channel ?? { Id: req.ChannelId, MemberCount: req.UserIds.length };
    },
    Kick: async (req: { ChannelId: string; UserId: string }) => {
      calls.kick += 1;
      calls.lastKick = req;
      const channelId = String(req.ChannelId);
      const userId = String(req.UserId);
      for (let i = members.length - 1; i >= 0; i--) {
        if (String(members[i]!.ChannelId) === channelId && String(members[i]!.UserId) === userId) {
          members.splice(i, 1);
        }
      }
      const channel = channels.find(row => String(row.Id) === channelId);
      if (channel && Number(channel.MemberCount || 0) > 0) {
        channel.MemberCount = Number(channel.MemberCount) - 1;
      }
      return 1;
    },
    SearchChatPeers: async (req?: { Query?: string; Ids?: string[]; Limit?: number }) => {
      calls.searchUsers += 1;
      calls.lastPeerSearch = req ?? null;
      let rows = users;
      if (req?.Ids?.length) {
        const ids = new Set(req.Ids.map(String));
        rows = users.filter(row => ids.has(String(row.Id)));
      } else if (req?.Query) {
        const q = String(req.Query).toLowerCase();
        rows = users.filter(row =>
          [row.Username, row.FullName, row.FirstName, row.LastName, row.DisplayName].some(value =>
            String(value ?? '')
              .toLowerCase()
              .includes(q)
          )
        );
      }
      const limit = req?.Limit ?? rows.length;
      return rows.slice(0, limit);
    },
  };

  const memberStore = {
    Search: async (condition: any) => {
      calls.searchMembers += 1;
      let rows = members;
      if (condition?.And) {
        const inClause = condition.And.find((part: any) => Array.isArray(part) && part[1] === 'in');
        if (inClause) {
          const ids = new Set((inClause?.[2] as string[]) || []);
          rows = rows.filter(row => ids.has(String(row.ChannelId)));
        }
        for (const part of condition.And) {
          if (!Array.isArray(part) || part[1] !== '=') continue;
          if (part[0] === 'UserId') rows = rows.filter(row => String(row.UserId) === String(part[2]));
          if (part[0] === 'ChannelId') rows = rows.filter(row => String(row.ChannelId) === String(part[2]));
        }
      }
      return rows;
    },
    ListChannelMembers: async (req: { ChannelId: string; Limit?: number }) => {
      calls.searchMembers += 1;
      const channelId = String(req.ChannelId || '');
      const rows = members.filter(row => String(row.ChannelId) === channelId);
      const limit = typeof req.Limit === 'number' && req.Limit > 0 ? req.Limit : rows.length;
      return rows.slice(0, limit);
    },
    UpdateById: async (
      id: string,
      values: { LastSeenMessageId?: string | null; LastInterestAt?: string | null; Folded?: boolean }
    ) => {
      calls.updateMember += 1;
      const row = members.find(member => String(member.Id) === String(id));
      if (row) {
        if (values.LastSeenMessageId !== undefined) row.LastSeenMessageId = values.LastSeenMessageId;
        if (values.LastInterestAt !== undefined) row.LastInterestAt = values.LastInterestAt;
        if (values.Folded !== undefined) row.Folded = values.Folded;
      }
      return {
        Id: id,
        LastSeenMessageId: values.LastSeenMessageId,
        LastInterestAt: values.LastInterestAt,
        Folded: values.Folded,
      };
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
    Search: async (condition?: any) => {
      calls.searchUsers += 1;
      calls.lastUserSearchCondition = condition;
      // Return all hits; controller filters out the signed-in user.
      return users;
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

test('useMessagePanelController: ChatPairKey prefers FullName over DisplayName=Username', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps } = makeDeps({
    users: [
      { Id: 'u1', Username: 'admin', DisplayName: 'admin' },
      { Id: 'u2', Username: 'alice', DisplayName: 'alice', FullName: 'Alice Chen' },
    ],
  });
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  expect(ctrl.sessions.value).toEqual([
    {
      memberId: 'm1',
      channelId: 'c1',
      label: 'Alice Chen',
      channelType: 'chat',
      peerUserId: 'u2',
      role: 'member',
      memberCount: 0,
      lastSeenMessageId: '',
      lastMessageId: 'msg2',
      lastMessagePreview: 'hi',
      lastMessageAt: '2026-01-01T00:01:00Z',
      lastMessageOwn: true,
      // Latest is from self → not unread for the session owner.
      unread: false,
      lastInterestAt: null,
    },
  ]);
  expect(ctrl.unreadSessionCount.value).toBe(0);
});

test('useMessagePanelController: unread when peer message is ahead of LastSeen', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps } = makeDeps({
    members: [
      { Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: 'msg1', DisplayName: 'me' },
      { Id: 'm-peer', ChannelId: 'c1', UserId: 'u2', LastSeenMessageId: '', DisplayName: 'peer' },
    ],
    messages: [
      { Id: 'msg1', Body: 'hello', AuthorUid: 'u1', CreatedAt: '2026-01-01T00:00:00Z', Type: 'comment' },
      {
        Id: 'msg2',
        Body: 'are you there?',
        AuthorUid: 'u2',
        CreatedAt: '2026-01-01T00:02:00Z',
        Type: 'comment',
      },
    ],
  });
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  expect(ctrl.sessions.value[0]?.unread).toBe(true);
  expect(ctrl.sessions.value[0]?.lastMessagePreview).toBe('are you there?');
  expect(ctrl.sessions.value[0]?.lastMessageOwn).toBe(false);
  expect(ctrl.unreadSessionCount.value).toBe(1);
});

test('useMessagePanelController: selectSession loads thread authors and LastSeen', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const { deps, calls } = makeDeps();
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  expect(ctrl.selectedChannelId.value).toBe('c1');
  expect(ctrl.messages.value.map(row => row.Id)).toEqual(['msg1', 'msg2']);
  expect(ctrl.authorLabels.value.u2).toBe('Bob Smith');
  expect(calls.updateMember).toBe(2);
  expect(ctrl.sessions.value[0]?.lastSeenMessageId).toBe('msg2');
  expect(ctrl.sessions.value[0]?.unread).toBe(false);
});

test('useMessagePanelController: clearSelectedSession returns to list', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps } = makeDeps();
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  ctrl.clearSelectedSession();
  expect(ctrl.selectedChannelId.value).toBe('');
  expect(ctrl.messages.value).toEqual([]);
});

test('useMessagePanelController: postBody does not refresh a switched thread', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps({
    members: [
      { Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Room' },
      { Id: 'm2', ChannelId: 'c2', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Ops' },
    ],
    channels: [
      { Id: 'c1', Name: 'General', DisplayName: 'General', ChannelType: 'channel' },
      { Id: 'c2', Name: 'Ops', DisplayName: 'Ops', ChannelType: 'channel' },
    ],
  });
  let releasePost: (() => void) | undefined;
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Message') return store;
    return {
      ...store,
      Post: async (req: { Model: string; ResId: string; Body: string }) => {
        made.calls.post += 1;
        await new Promise<void>(resolve => {
          releasePost = resolve;
        });
        return store.Post(req);
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  const pending = ctrl.postBody('hold');
  await ctrl.selectSession('c2');
  releasePost?.();
  await pending;
  expect(ctrl.selectedChannelId.value).toBe('c2');
});

test('useMessagePanelController: postBody skips thread refresh when member selection changes', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps();
  let releasePost: (() => void) | undefined;
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Message') return store;
    return {
      ...store,
      Post: async (req: { Model: string; ResId: string; Body: string }) => {
        made.calls.post += 1;
        await new Promise<void>(resolve => {
          releasePost = resolve;
        });
        return store.Post(req);
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  const updatesBefore = made.calls.updateMember;
  const pending = ctrl.postBody('hold-member');
  ctrl.selectedMemberId.value = 'm-other';
  releasePost?.();
  await pending;
  expect(ctrl.selectedChannelId.value).toBe('c1');
  expect(ctrl.selectedMemberId.value).toBe('m-other');
  expect(made.calls.updateMember).toBe(updatesBefore + 1);
});

test('useMessagePanelController: postBody stamps interest for the posted membership', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps();
  const stamps: Array<{ id: string; values: Record<string, unknown> }> = [];
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.ChannelMember') return store;
    return {
      ...store,
      UpdateById: async (id: string, values: Record<string, unknown>) => {
        made.calls.updateMember += 1;
        stamps.push({ id, values });
        return { Id: id, ...values };
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  await ctrl.postBody('stamp me');
  expect(stamps.some(row => row.id === 'm1' && typeof row.values.LastInterestAt === 'string')).toBe(true);
  expect(ctrl.sessions.value[0]?.lastInterestAt).toBeTruthy();

  open.value = false;
  await ctrl.postBody('stamp while closed');
  expect(stamps.filter(row => typeof row.values.LastInterestAt === 'string').length).toBeGreaterThan(1);
});

test('useMessagePanelController: openChannel retries when the session is still missing', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps();
  const original = made.deps.createModelStore as any;
  let pinnedLookups = 0;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.ChannelMember') return store;
    return {
      ...store,
      Search: async (condition: any, options?: unknown) => {
        const channelEq = condition?.And?.find((part: any) => Array.isArray(part) && part[0] === 'ChannelId');
        if (channelEq && String(channelEq[2]) === 'c-retry') {
          pinnedLookups += 1;
          throw new Error('pinned lookup failed');
        }
        return store.Search(condition, options);
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  expect(await ctrl.openChannel('c-retry')).toBe(false);
  expect(pinnedLookups).toBeGreaterThan(1);
});

test('useMessagePanelController: openChannel stops if selection changes during the retry refresh', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps({
    members: [
      { Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Room' },
      { Id: 'm2', ChannelId: 'c2', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Ops' },
    ],
    channels: [
      { Id: 'c1', Name: 'General', DisplayName: 'General', ChannelType: 'channel' },
      { Id: 'c2', Name: 'Ops', DisplayName: 'Ops', ChannelType: 'channel' },
    ],
  });
  const original = made.deps.createModelStore as any;
  let pinnedLookups = 0;
  let releaseRetry: (() => void) | undefined;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.ChannelMember') return store;
    return {
      ...store,
      Search: async (condition: any, options?: unknown) => {
        const channelEq = condition?.And?.find((part: any) => Array.isArray(part) && part[0] === 'ChannelId');
        if (channelEq && String(channelEq[2]) === 'c-retry') {
          pinnedLookups += 1;
          throw new Error('pinned lookup failed');
        }
        const listSearch =
          Array.isArray(condition?.And) &&
          condition.And.some((part: any) => Array.isArray(part) && part[0] === 'UserId' && part[1] === '=');
        if (listSearch && pinnedLookups >= 1 && !releaseRetry) {
          await new Promise<void>(resolve => {
            releaseRetry = resolve;
          });
        }
        return store.Search(condition, options);
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  const opening = ctrl.openChannel('c-retry');
  for (let i = 0; i < 40 && !releaseRetry; i++) await Promise.resolve();
  ctrl.selectedChannelId.value = 'c2';
  releaseRetry?.();
  expect(await opening).toBe(false);
  expect(ctrl.selectedChannelId.value).toBe('c2');
});

test('useMessagePanelController: openChannel does not override a newer selection', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps({
    members: [
      { Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Room' },
      { Id: 'm2', ChannelId: 'c2', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Ops' },
    ],
    channels: [
      { Id: 'c1', Name: 'General', DisplayName: 'General', ChannelType: 'channel' },
      { Id: 'c2', Name: 'Ops', DisplayName: 'Ops', ChannelType: 'channel' },
    ],
  });
  let releaseList: (() => void) | undefined;
  let armed = false;
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.ChannelMember') return store;
    return {
      ...store,
      Search: async (condition: any, options?: unknown) => {
        const listSearch =
          Array.isArray(condition?.And) &&
          condition.And.some((part: any) => Array.isArray(part) && part[0] === 'UserId' && part[1] === '=');
        if (armed && listSearch) {
          armed = false;
          await new Promise<void>(resolve => {
            releaseList = resolve;
          });
        }
        return store.Search(condition, options);
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  armed = true;
  const opening = ctrl.openChannel('c1');
  for (let i = 0; i < 20 && !releaseList; i++) await Promise.resolve();
  await ctrl.selectSession('c2');
  releaseList?.();
  expect(await opening).toBe(false);
  expect(ctrl.selectedChannelId.value).toBe('c2');
});

test('useMessagePanelController: postBody posts and refreshes thread', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps, calls } = makeDeps();
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  await ctrl.postBody('  hi again  ');
  expect(calls.post).toBe(1);
  expect(ctrl.messages.value.some(row => row.Body === 'hi again')).toBe(true);
});

test('useMessagePanelController: searchPeers + openDirectMessageWithPeer', async () => {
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
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.searchPeers('bo');
  expect(calls.searchUsers).toBe(1);
  expect(calls.lastPeerSearch).toEqual({ Query: 'bo', Limit: 12 });
  expect(ctrl.peerCandidates.value.some(row => row.id === 'u2')).toBe(true);
  expect(ctrl.peerHitSelfOnly.value).toBe(false);

  ctrl.showOpenDirectMessage.value = true;
  await ctrl.openDirectMessageWithPeer('u2');
  expect(calls.getOrCreate).toBe(1);
  expect(ctrl.showOpenDirectMessage.value).toBe(false);
  expect(ctrl.selectedChannelId.value).toBe('c-new');
});

test('useMessagePanelController: loadSuggestedPeers excludes self and marks existing chats', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps, calls } = makeDeps();
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  const searchesBefore = calls.searchUsers;
  await ctrl.loadSuggestedPeers();
  expect(calls.searchUsers).toBe(searchesBefore + 1);
  expect(ctrl.peerCandidates.value.map(row => row.id)).toEqual(['u2']);
  expect(ctrl.peerCandidates.value[0]?.label).toBe('Bob Smith');
  expect(ctrl.peerCandidates.value[0]?.existingChat).toBe(true);
});

test('useMessagePanelController: closing panel keeps selected thread for resume', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps, calls } = makeDeps();
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  expect(ctrl.selectedChannelId.value).toBe('c1');
  const searchAfterSelect = calls.searchMessages;
  await ctrl.onPanelOpenChange(false);
  expect(ctrl.selectedChannelId.value).toBe('c1');
  await ctrl.onPanelOpenChange(true);
  expect(ctrl.selectedChannelId.value).toBe('c1');
  expect(calls.searchMessages).toBe(searchAfterSelect);
  expect(ctrl.messages.value.map(row => row.Id)).toEqual(['msg1', 'msg2']);
});

test('useMessagePanelController: background session refresh keeps the list visible', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const made = makeDeps();
  let release: (() => void) | undefined;
  let hold = false;
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.ChannelMember') return store;
    return {
      ...store,
      Search: async (condition: unknown, options?: unknown) => {
        if (hold) {
          await new Promise<void>(resolve => {
            release = resolve;
          });
        }
        return store.Search(condition, options);
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  expect(ctrl.sessionsLoaded.value).toBe(true);
  const before = ctrl.sessions.value.map(row => row.channelId);
  hold = true;
  const pending = ctrl.refreshSessions({ background: true });
  await Promise.resolve();
  expect(ctrl.loadingSessions.value).toBe(false);
  expect(ctrl.sessions.value.map(row => row.channelId)).toEqual(before);
  release?.();
  await pending;
  expect(ctrl.sessions.value.length).toBeGreaterThan(0);
});

test('useMessagePanelController: background session refresh keeps rows when it fails', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const made = makeDeps();
  let fail = false;
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.ChannelMember') return store;
    return {
      ...store,
      Search: async (condition: unknown, options?: unknown) => {
        if (fail) throw new Error('background member search failed');
        return store.Search(condition, options);
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  const before = ctrl.sessions.value.map(row => row.channelId);
  fail = true;
  const ok = await ctrl.refreshSessions({ background: true });
  expect(ok).toBe(false);
  expect(ctrl.error.value).toMatch(/background member search failed/);
  expect(ctrl.sessions.value.map(row => row.channelId)).toEqual(before);
  expect(ctrl.sessionsLoaded.value).toBe(true);
});

test('useMessagePanelController: background thread refresh keeps messages when it fails', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps();
  let fail = false;
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Message') return store;
    return {
      ...store,
      SearchByRecord: async (model: string, resId: string) => {
        if (fail) throw new Error('background thread failed');
        return store.SearchByRecord(model, resId);
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  const before = ctrl.messages.value.map(row => row.Id);
  expect(before.length).toBeGreaterThan(0);
  fail = true;
  const ok = await ctrl.refreshThread({ background: true });
  expect(ok).toBe(false);
  expect(ctrl.messages.value.map(row => row.Id)).toEqual(before);
  expect(ctrl.loadingThread.value).toBe(false);
});

test('useMessagePanelController: searchPeers marks self-only hits', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps } = makeDeps({
    users: [{ Id: 'u1', Username: 'admin', DisplayName: 'Admin' }],
  });
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.searchPeers('admin');
  expect(ctrl.peerCandidates.value).toHaveLength(0);
  expect(ctrl.peerHitSelfOnly.value).toBe(true);
});

test('useMessagePanelController: rejects opening chat with self', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps, calls } = makeDeps();
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.openDirectMessageWithPeer('u1');
  expect(calls.getOrCreate).toBe(0);
  expect(ctrl.error.value).toMatch(/yourself/i);
});

test('useMessagePanelController: refreshSessions error clears sessions', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps } = makeDeps();
  (deps.createModelStore as any) = ((original => (modelName: string) => {
    const store = original(modelName);
    if (modelName === 'message.ChannelMember') {
      return {
        ...store,
        Search: async () => {
          throw new Error('member search failed');
        },
      };
    }
    return store;
  })(deps.createModelStore)) as any;
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  expect(ctrl.error.value).toMatch(/member search failed/);
  expect(ctrl.sessions.value).toEqual([]);
});

test('useMessagePanelController: refreshThread error clears messages', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const made = makeDeps();
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName === 'message.Message') {
      return {
        ...store,
        SearchByRecord: async () => {
          throw new Error('thread failed');
        },
      };
    }
    return store;
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  expect(ctrl.error.value).toMatch(/thread failed/);
  expect(ctrl.messages.value).toEqual([]);
});

test('useMessagePanelController: postBody error sets error and rethrows', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const made = makeDeps();
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName === 'message.Message') {
      return {
        ...store,
        Post: async () => {
          throw new Error('post failed');
        },
      };
    }
    return store;
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  let thrown = false;
  try {
    await ctrl.postBody('nope');
  } catch {
    thrown = true;
  }
  expect(thrown).toBe(true);
  expect(ctrl.error.value).toMatch(/post failed/);
});

test('useMessagePanelController: openDirectMessageWithPeer keeps picker when selection misses', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps } = makeDeps({
    getOrCreate: async () => ({
      Id: 'c-missing',
      Name: 'chat-missing',
      DisplayName: 'Bob',
      ChannelType: 'chat',
      ChatPairKey: 'u1:u2',
    }),
  });
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  ctrl.showOpenDirectMessage.value = true;
  ctrl.peerQuery.value = 'bob';
  await ctrl.openDirectMessageWithPeer('u2');
  expect(ctrl.showOpenDirectMessage.value).toBe(true);
  expect(ctrl.selectedChannelId.value).not.toBe('c-missing');
});

test('useMessagePanelController: openDirectMessageWithPeer keeps picker when thread load fails', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps({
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
    ],
    channels: [
      { Id: 'c1', Name: 'chat-1', DisplayName: 'Alice', ChannelType: 'chat', ChatPairKey: 'u1:u2' },
      { Id: 'c-new', Name: 'chat-new', DisplayName: 'Bob', ChannelType: 'chat', ChatPairKey: 'u1:u2' },
    ],
  });
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Message') return store;
    return {
      ...store,
      SearchByRecord: async () => {
        throw new Error('thread failed');
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  ctrl.showOpenDirectMessage.value = true;
  await ctrl.openDirectMessageWithPeer('u2');
  expect(ctrl.showOpenDirectMessage.value).toBe(true);
  expect(ctrl.selectedChannelId.value).toBe('');
});

test('useMessagePanelController: openDirectMessageWithPeer aborts after company scope change', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const companyScopeKey = ref('co-a|co-a');
  const made = makeDeps();
  let releaseCreate: (() => void) | undefined;
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Channel') return store;
    return {
      ...store,
      GetOrCreateChat: async () => {
        await new Promise<void>(resolve => {
          releaseCreate = resolve;
        });
        return {
          Id: 'c-new',
          Name: 'chat-new',
          DisplayName: 'Peer',
          ChannelType: 'chat',
          ChatPairKey: 'u1:u2',
        };
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId, companyScopeKey });
  ctrl.showOpenDirectMessage.value = true;
  const pending = ctrl.openDirectMessageWithPeer('u2');
  companyScopeKey.value = 'co-b|co-b';
  releaseCreate?.();
  await pending;
  expect(ctrl.sessions.value.some(item => item.channelId === 'c-new')).toBe(false);
  expect(ctrl.selectedChannelId.value).toBe('');
});

test('useMessagePanelController: touchInterest skips local reorder after company scope change', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const companyScopeKey = ref('co-a|co-a');
  const made = makeDeps();
  let releaseUpdate: (() => void) | undefined;
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.ChannelMember') return store;
    return {
      ...store,
      UpdateById: async (id: string, values: { LastInterestAt?: string | null }) => {
        if (values.LastInterestAt !== undefined) {
          await new Promise<void>(resolve => {
            releaseUpdate = resolve;
          });
        }
        return store.UpdateById(id, values);
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId, companyScopeKey });
  await ctrl.refreshSessions();
  const before = ctrl.sessions.value[0]?.lastInterestAt ?? null;
  const pending = ctrl.selectSession('c1');
  for (let i = 0; i < 20 && !releaseUpdate; i += 1) await Promise.resolve();
  companyScopeKey.value = 'co-b|co-b';
  releaseUpdate?.();
  await pending;
  expect(ctrl.sessions.value[0]?.lastInterestAt).toBe(before);
});

test('useMessagePanelController: failed thread load does not stamp interest', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps();
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Message') return store;
    return {
      ...store,
      SearchByRecord: async () => {
        throw new Error('thread unavailable');
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  const interestBefore = ctrl.sessions.value[0]?.lastInterestAt ?? null;
  expect(await ctrl.selectSession('c1')).toBe(false);
  expect(ctrl.sessions.value[0]?.lastInterestAt ?? null).toBe(interestBefore);
  expect(ctrl.selectedChannelId.value).toBe('');
});

test('useMessagePanelController: stale open request does not replace a newer selection', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const { deps } = makeDeps();
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  let current = true;
  const pending = ctrl.openChannel('c1', () => current);
  current = false;
  expect(await pending).toBe(false);
  expect(await ctrl.openChannel('c1', () => false)).toBe(false);
  await ctrl.selectSession('c1');
  current = true;
  const selecting = ctrl.selectSession('c1', () => current);
  current = false;
  await selecting;
});

test('useMessagePanelController: postBody stamps the selected membership without opening first', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const made = makeDeps();
  const stamps: Array<{ id: string; values: Record<string, unknown> }> = [];
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.ChannelMember') return store;
    return {
      ...store,
      UpdateById: async (id: string, values: Record<string, unknown>) => {
        made.calls.updateMember += 1;
        stamps.push({ id, values });
        return store.UpdateById(id, values);
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  ctrl.selectedChannelId.value = 'c1';
  ctrl.selectedMemberId.value = 'm1';
  await ctrl.postBody('direct stamp');
  expect(stamps.some(row => row.id === 'm1' && typeof row.values.LastInterestAt === 'string')).toBe(true);
});

test('useMessagePanelController: stale peer search does not overwrite newer results', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const made = makeDeps();
  let releaseFirst: (() => void) | undefined;
  const original = made.deps.createModelStore as any;
  let calls = 0;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Channel') return store;
    return {
      ...store,
      SearchChatPeers: async (req?: { Query?: string }) => {
        calls += 1;
        if (calls === 1) {
          await new Promise<void>(resolve => {
            releaseFirst = resolve;
          });
          return [{ Id: 'u2', Username: 'bob', DisplayName: 'Bob', FullName: 'Bob Smith' }];
        }
        return [{ Id: 'u2', Username: 'bobby', DisplayName: 'Bobby', FullName: 'Bobby' }];
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  const first = ctrl.searchPeers('bo');
  const second = ctrl.searchPeers('bob');
  await second;
  releaseFirst?.();
  await first;
  expect(ctrl.peerCandidates.value[0]?.label).toBe('Bobby');
});

test('useMessagePanelController: label lookup failure keeps sessions', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const made = makeDeps();
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Channel') return store;
    return {
      ...store,
      SearchChatPeers: async () => {
        throw new Error('labels failed');
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  expect(ctrl.sessions.value).toHaveLength(1);
  expect(ctrl.sessions.value[0]?.label).toBeTruthy();
});

test('useMessagePanelController: fallback labels, sort, and same-time messages', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps } = makeDeps({
    members: [
      { Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Room' },
      { Id: 'm2', ChannelId: 'c2', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Ops' },
      { Id: 'm3', ChannelId: 'c3', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Chat' },
    ],
    channels: [
      { Id: 'c1', Name: 'General', DisplayName: 'General', ChannelType: 'channel', ChatPairKey: '' },
      { Id: 'c2', Name: '', DisplayName: '', ChannelType: '', ChatPairKey: '' },
      { Id: 'c3', Name: 'chat:u1:u9', DisplayName: 'chat:u1:u9', ChannelType: 'chat', ChatPairKey: '' },
    ],
    messages: [
      { Id: 'b', Body: 'later-id', AuthorUid: 'u2', CreatedAt: '2026-01-01T00:00:00Z', Type: 'comment' },
      { Id: 'a', Body: 'earlier-id', AuthorUid: 'u2', CreatedAt: '2026-01-01T00:00:00Z', Type: 'comment' },
      { Id: 'c', Body: 'bad-time', AuthorUid: '', CreatedAt: 'not-a-date', Type: 'comment' },
    ],
    users: [
      { Id: 'u1', Username: 'admin', DisplayName: 'Admin' },
      { Id: 'u3', Username: 'zoe', DisplayName: 'Zoe', FullName: 'Zoe' },
      { Id: 'u2', Username: 'bob', DisplayName: 'Bob', FullName: 'Bob' },
      { Id: 'u4', Username: 'amy', DisplayName: 'Amy', FullName: 'Amy' },
    ],
  });
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  expect(ctrl.sessions.value.map(row => row.channelId).sort()).toEqual(['c1', 'c2', 'c3']);
  expect(ctrl.sessions.value.find(row => row.channelId === 'c3')?.label).toBe('Direct message');
  await ctrl.loadSuggestedPeers();
  expect(ctrl.peerCandidates.value.map(row => row.id)).toEqual(['u4', 'u2', 'u3']);
});

test('useMessagePanelController: membership rows supply peer when pair key is absent', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps({
    members: [
      { Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'me' },
      { Id: 'm-peer', ChannelId: 'c1', UserId: 'u2', LastSeenMessageId: '', DisplayName: 'peer' },
    ],
    channels: [
      { Id: 'c1', Name: 'chat:legacy', DisplayName: 'legacy', ChannelType: 'chat', ChatPairKey: '' },
    ],
  });
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.ChannelMember') return store;
    return {
      ...store,
      Search: async (condition: any, options?: unknown) => {
        const rows = await store.Search(condition, options);
        if (condition?.And?.some((part: any) => Array.isArray(part) && part[0] === 'UserId')) {
          return [
            ...rows,
            { Id: 'm-peer', ChannelId: 'c1', UserId: 'u2', LastSeenMessageId: '', DisplayName: 'peer' },
          ];
        }
        return rows;
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  expect(ctrl.sessions.value[0]?.peerUserId).toBe('u2');
});

test('useMessagePanelController: pinned membership without channel id clears selection', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps({
    members: [{ Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'me' }],
  });
  made.channels.push({
    Id: 'c-out',
    Name: 'chat-out',
    DisplayName: 'Bob',
    ChannelType: 'chat',
    ChatPairKey: 'u1:u2',
  });
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.ChannelMember') return store;
    return {
      ...store,
      Search: async (condition: any, options?: unknown) => {
        const channelEq = condition?.And?.find((part: any) => Array.isArray(part) && part[0] === 'ChannelId');
        const channelId = channelEq ? String(channelEq[2]) : '';
        if (channelId === 'c-out') {
          return [{ Id: 'm-out', ChannelId: '', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'out' }];
        }
        return store.Search(condition, options);
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  ctrl.selectedChannelId.value = 'c-out';
  ctrl.selectedMemberId.value = 'm-out';
  await ctrl.refreshSessions();
  expect(ctrl.selectedChannelId.value).toBe('');
});

test('useMessagePanelController: stale same-channel load ignores unrelated later errors', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps({
    members: [{ Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Room' }],
    channels: [{ Id: 'c1', Name: 'General', DisplayName: 'General', ChannelType: 'channel' }],
  });
  let releaseSlow: (() => void) | undefined;
  let threadLoads = 0;
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Message') return store;
    return {
      ...store,
      SearchByRecord: async (
        model: string,
        resId: string,
        _fields?: unknown,
        opts?: { limit?: number }
      ) => {
        if (resId === 'c1' && opts?.limit === THREAD_PAGE_LIMIT) {
          threadLoads += 1;
          if (threadLoads === 1) {
            await new Promise<void>(resolve => {
              releaseSlow = resolve;
            });
          }
        }
        return made.messageRows;
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  const first = ctrl.selectSession('c1');
  await ctrl.selectSession('c1');
  ctrl.error.value = 'post failed';
  releaseSlow?.();
  await first;
  expect(ctrl.selectedChannelId.value).toBe('c1');
});

test('useMessagePanelController: stale selectSession keeps a later selection', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps({
    members: [
      { Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Room' },
      { Id: 'm2', ChannelId: 'c2', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Ops' },
    ],
    channels: [
      { Id: 'c1', Name: 'General', DisplayName: 'General', ChannelType: 'channel' },
      { Id: 'c2', Name: 'Ops', DisplayName: 'Ops', ChannelType: 'channel' },
    ],
  });
  let releaseThread: (() => void) | undefined;
  let threadLoads = 0;
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Message') return store;
    return {
      ...store,
      SearchByRecord: async (_model: string, resId: string, _fields?: unknown, opts?: { limit?: number }) => {
        if (resId === 'c1' && opts?.limit === THREAD_PAGE_LIMIT) {
          threadLoads += 1;
          if (threadLoads === 1) {
            await new Promise<void>(resolve => {
              releaseThread = resolve;
            });
          }
        }
        return made.messageRows;
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  const slow = ctrl.selectSession('c1');
  await ctrl.selectSession('c2');
  releaseThread?.();
  await slow;
  expect(ctrl.selectedChannelId.value).toBe('c2');
});

test('useMessagePanelController: membership supplement fills peer when pair key is missing', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps } = makeDeps({
    members: [
      { Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'me' },
      { Id: 'm-peer', ChannelId: 'c1', UserId: 'u2', LastSeenMessageId: '', DisplayName: 'peer' },
    ],
    channels: [{ Id: 'c1', Name: 'chat:legacy', ChannelType: 'chat', ChatPairKey: '' }],
  });
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  expect(ctrl.sessions.value[0]?.peerUserId).toBe('u2');
  expect(ctrl.sessions.value[0]?.label).toBe('Bob Smith');
});

test('useMessagePanelController: membership supplement failure keeps fallback label', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const made = makeDeps({
    members: [{ Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'me' }],
    channels: [{ Id: 'c1', Name: 'chat:legacy', ChannelType: 'chat', ChatPairKey: '' }],
  });
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.ChannelMember') return store;
    return {
      ...store,
      Search: async (condition: any, options?: unknown) => {
        if (condition?.And?.some((part: any) => Array.isArray(part) && part[1] === 'in')) {
          throw new Error('supplement failed');
        }
        return store.Search(condition, options);
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  expect(ctrl.sessions.value).toHaveLength(1);
  expect(ctrl.sessions.value[0]?.label).toBe('Direct message');
});

test('useMessagePanelController: refresh clears selection when channel disappears', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const made = makeDeps();
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  made.members.splice(0, made.members.length);
  await ctrl.refreshSessions();
  expect(ctrl.selectedChannelId.value).toBe('');
  expect(ctrl.messages.value).toEqual([]);
});

test('useMessagePanelController: refreshThread without selection clears thread', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps } = makeDeps();
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.refreshThread();
  expect(ctrl.messages.value).toEqual([]);
  expect(ctrl.authorLabels.value).toEqual({});
});

test('useMessagePanelController: markSeenLatest skips write when already seen', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const { deps, calls } = makeDeps();
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  const writes = calls.updateMember;
  await ctrl.refreshThread();
  expect(calls.updateMember).toBe(writes);
  expect(ctrl.sessions.value[0]?.unread).toBe(false);
});

test('useMessagePanelController: markSeenLatest skips write when panel closed', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps, calls } = makeDeps();
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  expect(ctrl.messages.value.length).toBeGreaterThan(0);
  expect(calls.updateMember).toBe(0);
});

test('useMessagePanelController: chat session uses name fallback when pair key missing', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps({
    members: [{ Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'me' }],
    channels: [
      {
        Id: 'c1',
        Name: 'chat:opaque:peer',
        DisplayName: 'Display',
        ChannelType: 'chat',
        ChatPairKey: '',
      },
    ],
    messages: [],
  });
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  expect(ctrl.sessions.value[0]?.label).toBe('Display');
});

test('useMessagePanelController: openDirectMessageWithPeer without self does not query membership', async () => {
  const open = ref(true);
  const selfUserId = ref('');
  const made = makeDeps();
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.openDirectMessageWithPeer('u2');
  expect(made.calls.searchMembers).toBe(0);
});

test('useMessagePanelController: refreshSessions waits for signed-in user', async () => {
  const open = ref(true);
  const selfUserId = ref('');
  const made = makeDeps({
    members: [
      { Id: 'm-peer', ChannelId: 'c1', UserId: 'u2', LastSeenMessageId: '', DisplayName: 'peer' },
      { Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'me' },
    ],
  });
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  expect(ctrl.sessions.value).toEqual([]);
  expect(made.calls.searchMembers).toBe(0);
  selfUserId.value = 'u1';
  await ctrl.refreshSessions();
  expect(ctrl.sessions.value).toHaveLength(1);
  expect(ctrl.sessions.value[0]?.memberId).toBe('m1');
});

test('useMessagePanelController: markSeenLatest skips cursor without signed-in user', async () => {
  const open = ref(true);
  const selfUserId = ref('');
  const { deps, calls } = makeDeps();
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  ctrl.sessions.value = [
    {
      memberId: 'm-peer',
      channelId: 'c1',
      label: 'peer',
      channelType: 'chat',
      peerUserId: 'u2',
      role: 'member',
      memberCount: 2,
      lastSeenMessageId: '',
      lastMessageId: 'msg2',
      lastMessagePreview: 'hi',
      lastMessageAt: '2026-01-01T00:01:00Z',
      lastMessageOwn: false,
      unread: true,
      lastInterestAt: null,
    },
  ];
  ctrl.selectedChannelId.value = 'c1';
  ctrl.selectedMemberId.value = 'm-peer';
  await ctrl.refreshThread();
  expect(calls.updateMember).toBe(0);
});

test('useMessagePanelController: markSeenLatest ignores update failure', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps();
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.ChannelMember') return store;
    return {
      ...store,
      UpdateById: async () => {
        throw new Error('seen failed');
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  expect(ctrl.messages.value.length).toBeGreaterThan(0);
});

test('useMessagePanelController: peer search empty query, errors, and cancel', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const made = makeDeps();
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.searchPeers('   ');
  expect(ctrl.peerCandidates.value.some(row => row.id === 'u2')).toBe(true);
  ctrl.cancelPeerSearch();
  expect(ctrl.searchingPeers.value).toBe(false);

  const failing = makeDeps();
  const original = failing.deps.createModelStore as any;
  let mode: 'suggest' | 'search' = 'suggest';
  failing.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Channel') return store;
    return {
      ...store,
      SearchChatPeers: async () => {
        throw new Error(mode === 'suggest' ? 'suggest failed' : 'search failed');
      },
    };
  }) as any;
  const bad = useMessagePanelController({ open, deps: failing.deps, selfUserId });
  await bad.loadSuggestedPeers();
  expect(bad.error.value).toMatch(/suggest failed/);
  expect(bad.peerCandidates.value).toEqual([]);
  mode = 'search';
  await bad.searchPeers('bo');
  expect(bad.error.value).toMatch(/search failed/);
  expect(bad.peerHitSelfOnly.value).toBe(false);
});

test('useMessagePanelController: pinned membership lookup ignores stale channel changes', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps({
    members: [{ Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'me' }],
  });
  made.channels.push({
    Id: 'c-out',
    Name: 'chat-out',
    DisplayName: 'Bob',
    ChannelType: 'chat',
    ChatPairKey: 'u1:u2',
  });
  let releaseLookup: (() => void) | undefined;
  let resolvePinnedLookupStarted: (() => void) | undefined;
  const pinnedLookupStarted = new Promise<void>(resolve => {
    resolvePinnedLookupStarted = resolve;
  });
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.ChannelMember') return store;
    return {
      ...store,
      Search: async (condition: any, options?: unknown) => {
        const channelEq = condition?.And?.find((part: any) => Array.isArray(part) && part[0] === 'ChannelId');
        const channelId = channelEq ? String(channelEq[2]) : '';
        if (channelId === 'c-out') {
          resolvePinnedLookupStarted?.();
          await new Promise<void>(resolve => {
            releaseLookup = resolve;
          });
          return [{ Id: 'm-out', ChannelId: 'c-out', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'out' }];
        }
        return store.Search(condition, options);
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  ctrl.selectedChannelId.value = 'c-out';
  ctrl.selectedMemberId.value = 'm-out';
  const pending = ctrl.refreshSessions();
  await pinnedLookupStarted;
  ctrl.selectedChannelId.value = 'c1';
  ctrl.selectedMemberId.value = 'm1';
  releaseLookup?.();
  await pending;
  expect(ctrl.selectedChannelId.value).toBe('c1');
  expect(ctrl.selectedMemberId.value).toBe('m1');
});

test('useMessagePanelController: refreshSessions keeps open thread outside membership window', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps({
    members: [{ Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'me' }],
  });
  made.channels.push({
    Id: 'c-out',
    Name: 'chat-out',
    DisplayName: 'Bob',
    ChannelType: 'chat',
    ChatPairKey: 'u1:u2',
  });
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.ChannelMember') return store;
    return {
      ...store,
      Search: async (condition: any, options?: unknown) => {
        const channelEq = condition?.And?.find((part: any) => Array.isArray(part) && part[0] === 'ChannelId');
        const channelId = channelEq ? String(channelEq[2]) : '';
        if (channelId === 'c-out') {
          return [{ Id: 'm-out', ChannelId: 'c-out', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'out' }];
        }
        return store.Search(condition, options);
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  ctrl.selectedChannelId.value = 'c-out';
  ctrl.selectedMemberId.value = 'm-out';
  const kept = await ctrl.refreshSessions();
  expect(kept).toBe(true);
  expect(ctrl.selectedChannelId.value).toBe('c-out');
  expect(ctrl.selectedMemberId.value).toBe('m-out');
  expect(ctrl.sessions.value.some(item => item.channelId === 'c-out')).toBe(true);
});

test('useMessagePanelController: openDirectMessageWithPeer inserts membership outside the session window', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const made = makeDeps({
    getOrCreate: async () => ({
      Id: 'c-out',
      Name: 'chat-out',
      DisplayName: 'Bob',
      ChannelType: 'chat',
      ChatPairKey: 'u1:u2',
    }),
    members: [{ Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'me' }],
  });
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.ChannelMember') return store;
    return {
      ...store,
      Search: async (condition: any, options?: unknown) => {
        const rows = await store.Search(condition, options);
        const channelEq = condition?.And?.find((part: any) => Array.isArray(part) && part[0] === 'ChannelId');
        if (channelEq) {
          return [{ Id: 'm-out', ChannelId: 'c-out', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'out' }];
        }
        return rows.filter((row: any) => String(row.ChannelId) !== 'c-out');
      },
    };
  }) as any;
  made.channels.push({
    Id: 'c-out',
    Name: 'chat-out',
    DisplayName: 'Bob',
    ChannelType: 'chat',
    ChatPairKey: 'u1:u2',
  });
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  ctrl.showOpenDirectMessage.value = true;
  await ctrl.openDirectMessageWithPeer('u2');
  expect(ctrl.selectedChannelId.value).toBe('c-out');
  expect(ctrl.showOpenDirectMessage.value).toBe(false);
});

test('useMessagePanelController: preview failure still lists the session', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const made = makeDeps();
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Message') return store;
    return {
      ...store,
      SearchByRecord: async () => {
        throw new Error('preview failed');
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  expect(ctrl.sessions.value).toHaveLength(1);
  expect(ctrl.sessions.value[0]?.lastMessagePreview).toBe('');
});

test('useMessagePanelController: preview fetch uses one message per channel', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const made = makeDeps();
  const limits: number[] = [];
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Message') return store;
    return {
      ...store,
      SearchByRecord: async (model: string, resId: string, _fields: unknown, options?: { limit?: number }) => {
        limits.push(options?.limit ?? -1);
        return store.SearchByRecord(model, resId);
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  expect(limits).toContain(1);
});

test('useMessagePanelController: sessions sort by interest', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps } = makeDeps({
    members: [
      {
        Id: 'm-old',
        ChannelId: 'c-old',
        UserId: 'u1',
        LastSeenMessageId: '',
        LastInterestAt: '2026-01-01T00:00:00Z',
      },
      {
        Id: 'm-new',
        ChannelId: 'c-new',
        UserId: 'u1',
        LastSeenMessageId: '',
        LastInterestAt: '2026-02-01T00:00:00Z',
      },
      {
        Id: 'm-later',
        ChannelId: 'c-later',
        UserId: 'u1',
        LastSeenMessageId: '',
        LastInterestAt: '2026-03-01T00:00:00Z',
      },
    ],
    channels: [
      { Id: 'c-old', Name: 'Old', DisplayName: 'Old', ChannelType: 'channel', ChatPairKey: '' },
      { Id: 'c-new', Name: 'New', DisplayName: 'New', ChannelType: 'channel', ChatPairKey: '' },
      { Id: 'c-later', Name: 'Later', DisplayName: 'Later', ChannelType: 'channel', ChatPairKey: '' },
    ],
    messages: [],
  });
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  expect(ctrl.sessions.value.map(row => row.channelId)).toEqual(['c-later', 'c-new', 'c-old']);
});

test('useMessagePanelController: select stamps interest', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const { deps } = makeDeps();
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  expect(ctrl.sessions.value[0]?.lastInterestAt).toBeTruthy();
});

test('useMessagePanelController: openChannel selects a membership and rejects unknown', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const { deps } = makeDeps();
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  expect(await ctrl.openChannel('')).toBe(false);
  expect(await ctrl.openChannel('c1')).toBe(true);
  expect(ctrl.selectedChannelId.value).toBe('c1');
  expect(ctrl.sessions.value[0]?.lastInterestAt).toBeTruthy();
  expect(await ctrl.openChannel('missing')).toBe(false);
});

test('useMessagePanelController: openChannel waits out a superseded session refresh', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps();
  let listSearches = 0;
  let releaseNewer: (() => void) | undefined;
  const deps = {
    createModelStore: ((modelName: string) => {
      const store = made.deps.createModelStore(modelName);
      if (modelName !== 'message.ChannelMember') return store;
      return {
        ...store,
        Search: async (condition: unknown, options?: unknown) => {
          const listSearch =
            Array.isArray((condition as { And?: unknown[] })?.And) &&
            (condition as { And: unknown[] }).And.some(
              part => Array.isArray(part) && part[0] === 'UserId' && part[1] === '='
            );
          if (listSearch) {
            listSearches += 1;
            if (listSearches === 2) {
              await new Promise<void>(resolve => {
                releaseNewer = resolve;
              });
            }
          }
          return store.Search(condition, options);
        },
        UpdateById: store.UpdateById.bind(store),
      };
    }) as typeof made.deps.createModelStore,
  };
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  const opening = ctrl.openChannel('c1');
  await Promise.resolve();
  await Promise.resolve();
  const newer = ctrl.refreshSessions();
  for (let i = 0; i < 20 && !releaseNewer; i++) await Promise.resolve();
  expect(releaseNewer).toBeTruthy();
  releaseNewer?.();
  await newer;
  expect(await opening).toBe(true);
  expect(ctrl.selectedChannelId.value).toBe('c1');
  expect(ctrl.sessions.value.some(row => row.channelId === 'c1')).toBe(true);
  expect(ctrl.sessions.value.find(row => row.channelId === 'c1')?.lastInterestAt).toBeTruthy();
});

test('useMessagePanelController: chat without peer label uses a human DisplayName', async () => {
  const open = ref(false);
  const selfUserId = ref('u1');
  const { deps } = makeDeps({
    members: [{ Id: 'm3', ChannelId: 'c3', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Chat' }],
    channels: [
      { Id: 'c3', Name: 'chat:u1:u9', DisplayName: 'Pat Lee', ChannelType: 'chat', ChatPairKey: '' },
    ],
    messages: [],
    users: [{ Id: 'u1', Username: 'admin', DisplayName: 'Admin' }],
  });
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  await ctrl.refreshSessions();
  expect(ctrl.sessions.value[0]?.label).toBe('Pat Lee');
});

test('useMessagePanelController: loadOlderMessages prepends before cursor and keeps load errors separate', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const page = Array.from({ length: THREAD_PAGE_LIMIT }, (_, i) => ({
    Id: `n${i}`,
    Body: `body-${i}`,
    AuthorUid: 'u2',
    CreatedAt: `2026-02-01T00:${String(i).padStart(2, '0')}:00.000Z`,
    Type: 'comment',
  }));
  const older = [
    {
      Id: 'old1',
      Body: 'older',
      AuthorUid: 'u2',
      CreatedAt: '2026-01-01T00:00:00.000Z',
      Type: 'comment',
    },
  ];
  const made = makeDeps({
    members: [{ Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Room' }],
    channels: [{ Id: 'c1', Name: 'General', DisplayName: 'General', ChannelType: 'channel' }],
    messages: page,
  });
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Message') return store;
    return {
      ...store,
      SearchByRecord: async (
        _model: string,
        _resId: string,
        _fields?: unknown,
        opts?: { limit?: number; before?: { CreatedAt: string; Id: string } }
      ) => {
        if (opts?.before) {
          expect(opts.before.Id).toBe('n0');
          if (String(opts.before.Id) === 'boom') throw new Error('page fail');
          return older;
        }
        return page;
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  expect(ctrl.hasOlder.value).toBe(true);
  expect(ctrl.messages.value).toHaveLength(THREAD_PAGE_LIMIT);
  await ctrl.loadOlderMessages();
  expect(ctrl.messages.value.map(row => row.Id)).toEqual(['old1', ...page.map(row => row.Id)]);
  expect(ctrl.hasOlder.value).toBe(false);
  expect(ctrl.loadMoreError.value).toBe('');

  // Missing cursor clears hasOlder without calling Search.
  ctrl.messages.value = [{ Id: 'broken', Body: 'x', AuthorUid: 'u1' } as any];
  ctrl.hasOlder.value = true;
  await ctrl.loadOlderMessages();
  expect(ctrl.hasOlder.value).toBe(false);
});

test('useMessagePanelController: loadOlderMessages records pagination errors without clearing the thread', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const page = Array.from({ length: THREAD_PAGE_LIMIT }, (_, i) => ({
    Id: `p${i}`,
    Body: `body-${i}`,
    AuthorUid: 'u2',
    CreatedAt: `2026-03-01T00:${String(i).padStart(2, '0')}:00.000Z`,
    Type: 'comment',
  }));
  const made = makeDeps({
    members: [{ Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Room' }],
    channels: [{ Id: 'c1', Name: 'General', DisplayName: 'General', ChannelType: 'channel' }],
    messages: page,
  });
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Message') return store;
    return {
      ...store,
      SearchByRecord: async (
        _model: string,
        _resId: string,
        _fields?: unknown,
        opts?: { limit?: number; before?: unknown }
      ) => {
        if (opts?.before) throw new Error('older fail');
        return page;
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  await ctrl.loadOlderMessages();
  expect(ctrl.error.value).toBe('');
  expect(ctrl.loadMoreError.value).toBe('older fail');
  expect(ctrl.messages.value).toHaveLength(THREAD_PAGE_LIMIT);
  expect(ctrl.hasOlder.value).toBe(true);
});

test('useMessagePanelController: loadOlderMessages stops when the retained window is full', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const page = Array.from({ length: THREAD_PAGE_LIMIT }, (_, i) => ({
    Id: `full${i}`,
    Body: `body-${i}`,
    AuthorUid: 'u2',
    CreatedAt: `2026-07-01T00:${String(i).padStart(2, '0')}:00.000Z`,
    Type: 'comment',
  }));
  const made = makeDeps({
    members: [{ Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Room' }],
    channels: [{ Id: 'c1', Name: 'General', DisplayName: 'General', ChannelType: 'channel' }],
    messages: page,
  });
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  ctrl.messages.value = Array.from({ length: THREAD_MAX_LIMIT }, (_, i) => ({
    Id: `cap${i}`,
    Body: 'x',
    AuthorUid: 'u2',
    CreatedAt: `2026-07-02T00:00:${String(i % 60).padStart(2, '0')}.000Z`,
  })) as any;
  ctrl.hasOlder.value = true;
  await ctrl.loadOlderMessages();
  expect(ctrl.hasOlder.value).toBe(false);
});

test('useMessagePanelController: resetSessionCache clears pagination state', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const page = Array.from({ length: THREAD_PAGE_LIMIT }, (_, i) => ({
    Id: `r${i}`,
    Body: `body-${i}`,
    AuthorUid: 'u2',
    CreatedAt: `2026-05-01T00:${String(i).padStart(2, '0')}:00.000Z`,
    Type: 'comment',
  }));
  const made = makeDeps({
    members: [{ Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Room' }],
    channels: [{ Id: 'c1', Name: 'General', DisplayName: 'General', ChannelType: 'channel' }],
    messages: page,
  });
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  expect(ctrl.hasOlder.value).toBe(true);
  ctrl.loadMoreError.value = 'stale';
  ctrl.resetSessionCache();
  expect(ctrl.messages.value).toEqual([]);
  expect(ctrl.hasOlder.value).toBe(false);
  expect(ctrl.loadMoreError.value).toBe('');
  expect(ctrl.loadingOlder.value).toBe(false);
});

test('useMessagePanelController: loadOlderMessages does not clear loadingOlder for a newer in-flight page', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const page = Array.from({ length: THREAD_PAGE_LIMIT }, (_, i) => ({
    Id: `s${i}`,
    Body: `body-${i}`,
    AuthorUid: 'u2',
    CreatedAt: `2026-06-01T00:${String(i).padStart(2, '0')}:00.000Z`,
    Type: 'comment',
  }));
  const made = makeDeps({
    members: [{ Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Room' }],
    channels: [{ Id: 'c1', Name: 'General', DisplayName: 'General', ChannelType: 'channel' }],
    messages: page,
  });
  const olderReleases: Array<(rows: unknown[]) => void> = [];
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Message') return store;
    return {
      ...store,
      SearchByRecord: async (
        _model: string,
        _resId: string,
        _fields?: unknown,
        opts?: { before?: unknown }
      ) => {
        if (opts?.before) {
          return new Promise(resolve => {
            olderReleases.push(resolve as (rows: unknown[]) => void);
          });
        }
        return page;
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  const pendingA = ctrl.loadOlderMessages();
  await Promise.resolve();
  expect(ctrl.loadingOlder.value).toBe(true);
  // Foreground refresh invalidates A and clears loadingOlder.
  await ctrl.refreshThread();
  expect(ctrl.loadingOlder.value).toBe(false);
  // A newer older-page starts before A settles.
  const pendingB = ctrl.loadOlderMessages();
  await Promise.resolve();
  expect(ctrl.loadingOlder.value).toBe(true);
  expect(olderReleases.length).toBe(2);
  olderReleases[0]?.([{ Id: 'stale', Body: 'x', AuthorUid: 'u2', CreatedAt: '2025-01-01T00:00:00.000Z' }]);
  await pendingA;
  // A's finally must not clear B's in-flight loading state.
  expect(ctrl.loadingOlder.value).toBe(true);
  olderReleases[1]?.([
    { Id: 'older-ok', Body: 'ok', AuthorUid: 'u2', CreatedAt: '2025-01-01T00:00:00.000Z' },
  ]);
  await pendingB;
  expect(ctrl.loadingOlder.value).toBe(false);
  expect(ctrl.messages.value.map(row => row.Id)).toContain('older-ok');
});

test('useMessagePanelController: loadOlderMessages keeps results across background refresh', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const page = Array.from({ length: THREAD_PAGE_LIMIT }, (_, i) => ({
    Id: `b${i}`,
    Body: `body-${i}`,
    AuthorUid: 'u2',
    CreatedAt: `2026-07-01T00:${String(i).padStart(2, '0')}:00.000Z`,
    Type: 'comment',
  }));
  const olderRow = {
    Id: 'older-1',
    Body: 'older',
    AuthorUid: 'u2',
    CreatedAt: '2026-06-01T00:00:00.000Z',
    Type: 'comment',
  };
  const made = makeDeps({
    members: [{ Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Room' }],
    channels: [{ Id: 'c1', Name: 'General', DisplayName: 'General', ChannelType: 'channel' }],
    messages: page,
  });
  let releaseNewest: ((rows: unknown[]) => void) | undefined;
  let holdNewestRefresh = false;
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Message') return store;
    return {
      ...store,
      SearchByRecord: async (
        _model: string,
        _resId: string,
        _fields?: unknown,
        opts?: { before?: unknown }
      ) => {
        if (opts?.before) return [olderRow];
        if (!holdNewestRefresh) return page;
        return new Promise(resolve => {
          releaseNewest = resolve as (rows: unknown[]) => void;
        });
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  const pendingOlder = ctrl.loadOlderMessages();
  await pendingOlder;
  expect(ctrl.messages.value.map(row => row.Id)).toContain('older-1');
  holdNewestRefresh = true;
  const pendingRefresh = ctrl.refreshThread({ background: true });
  await Promise.resolve();
  expect(ctrl.messages.value.map(row => row.Id)).toContain('older-1');
  releaseNewest?.(page);
  await pendingRefresh;
  expect(ctrl.loadingOlder.value).toBe(false);
  expect(ctrl.messages.value.map(row => row.Id)).toEqual(['older-1', ...page.map(row => row.Id)]);
});

test('useMessagePanelController: background refresh reconciles newest into retained history', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const page = Array.from({ length: 50 }, (_, i) => ({
    Id: `w${i}`,
    Body: `body-${i}`,
    AuthorUid: 'u2',
    CreatedAt: `2026-04-01T00:${String(i).padStart(2, '0')}:00.000Z`,
    Type: 'comment',
  }));
  const made = makeDeps({
    members: [{ Id: 'm1', ChannelId: 'c1', UserId: 'u1', LastSeenMessageId: '', DisplayName: 'Room' }],
    channels: [{ Id: 'c1', Name: 'General', DisplayName: 'General', ChannelType: 'channel' }],
    messages: page.slice(-THREAD_PAGE_LIMIT),
  });
  let lastLimit = 0;
  let newestCalls = 0;
  const original = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = original(modelName);
    if (modelName !== 'message.Message') return store;
    return {
      ...store,
      SearchByRecord: async (
        _model: string,
        _resId: string,
        _fields?: unknown,
        opts?: { limit?: number; before?: { Id: string } }
      ) => {
        lastLimit = opts?.limit ?? 0;
        if (opts?.before) return page.slice(0, 10);
        newestCalls += 1;
        if (newestCalls === 1) return page.slice(-THREAD_PAGE_LIMIT);
        return [
          ...page.slice(-THREAD_PAGE_LIMIT + 1),
          {
            Id: 'w-new',
            Body: 'tip',
            AuthorUid: 'u2',
            CreatedAt: '2026-04-02T00:00:00.000Z',
            Type: 'comment',
          },
        ];
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c1');
  expect(lastLimit).toBe(THREAD_PAGE_LIMIT);
  await ctrl.loadOlderMessages();
  const beforeIds = ctrl.messages.value.map(row => row.Id);
  expect(beforeIds[0]).toBe('w0');
  expect(ctrl.messages.value.length).toBeGreaterThan(THREAD_PAGE_LIMIT);
  await ctrl.refreshThread({ background: true });
  expect(lastLimit).toBe(THREAD_PAGE_LIMIT);
  const ids = ctrl.messages.value.map(row => row.Id);
  expect(ids[0]).toBe('w0');
  expect(ids[ids.length - 1]).toBe('w-new');
  expect(ids.includes('w0')).toBe(true);

  // Reaching the start of history must stay sticky across tip refreshes.
  ctrl.hasOlder.value = false;
  await ctrl.refreshThread({ background: true });
  expect(ctrl.hasOlder.value).toBe(false);
});

test('useMessagePanelController: createChannel opens the new channel thread as owner', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const { deps, calls } = makeDeps({
    members: [],
    channels: [],
    messages: [],
    users: [
      { Id: 'u1', Username: 'admin', DisplayName: 'Admin' },
      { Id: 'u2', Username: 'bob', DisplayName: 'Bob' },
    ],
  });
  const ctrl = useMessagePanelController({ open, deps, selfUserId });
  const ok = await ctrl.createChannel({
    name: 'Ops',
    channelType: 'group',
    memberUserIds: ['u2'],
  });
  expect(ok).toBe(true);
  expect(calls.createChannel).toBe(1);
  expect(calls.lastCreateChannel).toEqual({
    Name: 'Ops',
    ChannelType: 'group',
    MemberUserIds: ['u2'],
  });
  expect(ctrl.selectedChannelId.value).toBe('c-created');
  expect(ctrl.selectedSession.value?.role).toBe('owner');
  expect(ctrl.selectedSession.value?.memberCount).toBe(2);
  expect(ctrl.selectedSession.value?.channelType).toBe('group');
});

test('useMessagePanelController: invite/leave/kick gate on channel type and role', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps({
    members: [
      {
        Id: 'm1',
        ChannelId: 'c-group',
        UserId: 'u1',
        Role: 'owner',
        LastSeenMessageId: '',
        DisplayName: 'me',
      },
      {
        Id: 'm2',
        ChannelId: 'c-group',
        UserId: 'u2',
        Role: 'member',
        LastSeenMessageId: '',
        DisplayName: 'bob',
      },
      {
        Id: 'm-chat',
        ChannelId: 'c-chat',
        UserId: 'u1',
        Role: 'member',
        LastSeenMessageId: '',
        DisplayName: 'chat',
      },
    ],
    channels: [
      {
        Id: 'c-group',
        Name: 'Ops',
        DisplayName: 'Ops',
        ChannelType: 'group',
        ChatPairKey: '',
        MemberCount: 2,
      },
      {
        Id: 'c-chat',
        Name: 'chat:u1:u2',
        DisplayName: 'Bob',
        ChannelType: 'chat',
        ChatPairKey: 'u1:u2',
        MemberCount: 2,
      },
    ],
    messages: [],
    users: [
      { Id: 'u1', Username: 'admin', DisplayName: 'Admin' },
      { Id: 'u2', Username: 'bob', DisplayName: 'Bob' },
      { Id: 'u3', Username: 'cara', DisplayName: 'Cara' },
    ],
  });
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c-chat');
  expect(await ctrl.inviteToChannel(['u3'])).toBe(false);
  expect(ctrl.error.value).toMatch(/direct chats/i);
  expect(made.calls.invite).toBe(0);

  await ctrl.selectSession('c-group');
  expect(await ctrl.inviteToChannel(['u3'])).toBe(true);
  expect(made.calls.invite).toBe(1);
  expect(ctrl.selectedSession.value?.memberCount).toBe(3);

  const listed = await ctrl.loadChannelMembers();
  expect(listed.map(row => row.userId).sort()).toEqual(['u1', 'u2', 'u3']);

  expect(await ctrl.kickFromChannel('u2')).toBe(true);
  expect(made.calls.kick).toBe(1);
  expect(made.calls.lastKick).toEqual({ ChannelId: 'c-group', UserId: 'u2' });
  expect(ctrl.selectedSession.value?.memberCount).toBe(2);

  // Demote to member: Kick must be rejected client-side.
  ctrl.sessions.value = ctrl.sessions.value.map(item =>
    item.channelId === 'c-group' ? { ...item, role: 'member' } : item
  );
  expect(await ctrl.kickFromChannel('u3')).toBe(false);
  expect(ctrl.error.value).toMatch(/owner/i);
  expect(made.calls.kick).toBe(1);

  expect(await ctrl.leaveChannel()).toBe(true);
  expect(made.calls.leave).toBe(1);
  expect(ctrl.selectedChannelId.value).toBe('');
  expect(ctrl.sessions.value.some(item => item.channelId === 'c-group')).toBe(false);
});

test('useMessagePanelController: lifecycle edge cases cover guards and errors', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps({
    members: [
      {
        Id: 'm1',
        ChannelId: 'c-group',
        UserId: 'u1',
        Role: 'owner',
        LastSeenMessageId: '',
        DisplayName: 'me',
      },
    ],
    channels: [
      {
        Id: 'c-group',
        Name: 'Ops',
        DisplayName: 'Ops',
        ChannelType: 'group',
        ChatPairKey: '',
        MemberCount: 1,
      },
    ],
    messages: [],
    users: [
      { Id: 'u1', Username: 'admin', DisplayName: 'Admin' },
      { Id: 'u2', Username: 'bob', DisplayName: 'Bob' },
    ],
  });
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });

  expect(await ctrl.createChannel({ name: '   ', channelType: 'channel' })).toBe(false);
  expect(ctrl.error.value).toMatch(/name/i);
  expect(await ctrl.inviteToChannel(['u2'])).toBe(false);
  expect(ctrl.error.value).toMatch(/open channel/i);
  expect(await ctrl.loadChannelMembers('')).toEqual([]);

  await ctrl.refreshSessions();
  await ctrl.selectSession('c-group');
  expect(await ctrl.inviteToChannel(['  '])).toBe(false);
  expect(ctrl.error.value).toMatch(/at least one/i);
  expect(await ctrl.kickFromChannel('')).toBe(false);
  expect(ctrl.error.value).toMatch(/Select a member/i);
  expect(await ctrl.kickFromChannel('u1')).toBe(false);
  expect(ctrl.error.value).toMatch(/yourself/i);

  // createChannel retries selectSession once when the first membership list misses.
  let hideCreatedOnce = false;
  const baseStore = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = baseStore(modelName);
    if (modelName === 'message.Channel') {
      const create = store.CreateChannel;
      return {
        ...store,
        CreateChannel: async (req: any) => {
          const row = await create(req);
          hideCreatedOnce = true;
          return row;
        },
      };
    }
    if (modelName === 'message.ChannelMember') {
      return {
        ...store,
        Search: async (condition: any, options?: any) => {
          const rows = await store.Search(condition, options);
          if (!hideCreatedOnce) return rows;
          hideCreatedOnce = false;
          return rows.filter((row: any) => String(row.ChannelId) !== 'c-created');
        },
      };
    }
    return store;
  }) as any;
  const retryCtrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  expect(await retryCtrl.createChannel({ name: 'Retry', channelType: 'channel' })).toBe(true);
  expect(retryCtrl.selectedChannelId.value).toBe('c-created');

  // Error paths stringify failures from Create/Invite/Leave/Kick.
  made.deps.createModelStore = ((modelName: string) => {
    const store = baseStore(modelName);
    if (modelName !== 'message.Channel') return store;
    return {
      ...store,
      CreateChannel: async () => {
        throw 'create-boom';
      },
      Invite: async () => {
        throw new Error('invite-boom');
      },
      Leave: async () => {
        throw new Error('leave-boom');
      },
      Kick: async () => {
        throw new Error('kick-boom');
      },
    };
  }) as any;
  const boom = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await boom.refreshSessions();
  await boom.selectSession('c-group');
  let createErr: unknown;
  try {
    await boom.createChannel({ name: 'X', channelType: 'group' });
  } catch (err) {
    createErr = err;
  }
  expect(createErr).toBe('create-boom');
  expect(boom.error.value).toBe('create-boom');
  let inviteErr: unknown;
  try {
    await boom.inviteToChannel(['u2']);
  } catch (err) {
    inviteErr = err;
  }
  expect(String(inviteErr)).toContain('invite-boom');
  expect(boom.error.value).toBe('invite-boom');
  let leaveErr: unknown;
  try {
    await boom.leaveChannel();
  } catch (err) {
    leaveErr = err;
  }
  expect(String(leaveErr)).toContain('leave-boom');
  expect(boom.error.value).toBe('leave-boom');
  // Re-select after leave failure left selection intact.
  await boom.selectSession('c-group');
  let kickErr: unknown;
  try {
    await boom.kickFromChannel('u2');
  } catch (err) {
    kickErr = err;
  }
  expect(String(kickErr)).toContain('kick-boom');
  expect(boom.error.value).toBe('kick-boom');
});

test('useMessagePanelController: create open failure and Kick count reconciliation', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps({
    members: [
      {
        Id: 'm1',
        ChannelId: 'c-group',
        UserId: 'u1',
        Role: 'owner',
        LastSeenMessageId: '',
        DisplayName: 'me',
      },
      {
        Id: 'm2',
        ChannelId: 'c-group',
        UserId: 'u2',
        Role: 'member',
        LastSeenMessageId: '',
        DisplayName: 'bob',
      },
    ],
    channels: [
      {
        Id: 'c-group',
        Name: 'Ops',
        DisplayName: 'Ops',
        ChannelType: 'group',
        ChatPairKey: '',
        MemberCount: 2,
      },
    ],
    messages: [],
    users: [
      { Id: 'u1', Username: 'admin', DisplayName: 'Admin' },
      { Id: 'u2', Username: 'bob', DisplayName: 'Bob' },
    ],
  });

  // Create succeeds but membership never appears → open fails with guidance error.
  let hideCreated = false;
  const base = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = base(modelName);
    if (modelName === 'message.Channel') {
      const create = store.CreateChannel;
      return {
        ...store,
        CreateChannel: async (req: any) => {
          const row = await create(req);
          hideCreated = true;
          return row;
        },
      };
    }
    if (modelName === 'message.ChannelMember') {
      return {
        ...store,
        Search: async (condition: any, options?: any) => {
          const rows = await store.Search(condition, options);
          if (!hideCreated) return rows;
          return rows.filter((row: any) => String(row.ChannelId) !== 'c-created');
        },
      };
    }
    return store;
  }) as any;
  const createCtrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  expect(await createCtrl.createChannel({ name: 'Ghost', channelType: 'channel' })).toBe(false);
  expect(createCtrl.error.value).toMatch(/could not open/i);

  // Kick no-op leaves the header count alone.
  made.deps.createModelStore = ((modelName: string) => {
    const store = base(modelName);
    if (modelName !== 'message.Channel') return store;
    return {
      ...store,
      Kick: async () => 0,
    };
  }) as any;
  const noopCtrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await noopCtrl.refreshSessions();
  await noopCtrl.selectSession('c-group');
  const before = noopCtrl.selectedSession.value?.memberCount;
  expect(await noopCtrl.kickFromChannel('u2')).toBe(true);
  expect(noopCtrl.selectedSession.value?.memberCount).toBe(before);

  // Kick removal with post-Kick BrowseMany failure falls back to local decrement.
  let failBrowseAfterKick = false;
  made.deps.createModelStore = ((modelName: string) => {
    const store = base(modelName);
    if (modelName !== 'message.Channel') return store;
    return {
      ...store,
      Kick: async () => {
        failBrowseAfterKick = true;
        return 1;
      },
      BrowseMany: async (ids: string[]) => {
        if (failBrowseAfterKick) throw new Error('browse-failed');
        return store.BrowseMany(ids);
      },
    };
  }) as any;
  const kickCtrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await kickCtrl.refreshSessions();
  await kickCtrl.selectSession('c-group');
  expect(kickCtrl.selectedSession.value?.memberCount).toBe(2);
  expect(await kickCtrl.kickFromChannel('u2')).toBe(true);
  expect(kickCtrl.selectedSession.value?.memberCount).toBe(1);
});

test('useMessagePanelController: loadChannelMembers prefers ListChannelMembers when present', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps({
    members: [
      { Id: 'm1', ChannelId: 'c-group', UserId: 'u1', Role: 'owner', DisplayName: 'me' },
      { Id: 'm2', ChannelId: 'c-group', UserId: 'u2', Role: 'member', DisplayName: 'bob' },
    ],
    channels: [
      {
        Id: 'c-group',
        Name: 'Ops',
        DisplayName: 'Ops',
        ChannelType: 'group',
        ChatPairKey: '',
        MemberCount: 2,
      },
    ],
    messages: [],
  });
  let listCalls = 0;
  const baseStore = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = baseStore(modelName);
    if (modelName !== 'message.ChannelMember') return store;
    return {
      ...store,
      ListChannelMembers: async () => {
        listCalls += 1;
        return made.members;
      },
    };
  }) as any;
  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  const listed = await ctrl.loadChannelMembers('c-group');
  expect(listCalls).toBe(1);
  expect(listed.map(row => row.userId).sort()).toEqual(['u1', 'u2']);
  expect(made.calls.searchMembers).toBe(0);
});

test('useMessagePanelController: loadChannelMembers falls back to Search without ListChannelMembers', async () => {
  const open = ref(true);
  const selfUserId = ref('u1');
  const made = makeDeps({
    members: [
      { Id: 'm1', ChannelId: 'c-group', UserId: 'u1', Role: 'owner', DisplayName: 'me' },
      { Id: 'm2', ChannelId: 'c-group', UserId: 'u2', Role: 'member', DisplayName: 'bob' },
    ],
    channels: [
      {
        Id: 'c-group',
        Name: 'Ops',
        DisplayName: 'Ops',
        ChannelType: 'group',
        ChatPairKey: '',
        MemberCount: 2,
      },
    ],
    messages: [],
    users: [
      { Id: 'u1', Username: 'admin', DisplayName: 'Admin' },
      { Id: 'u2', Username: 'bob', DisplayName: 'Bob' },
    ],
  });
  const baseStore = made.deps.createModelStore as any;
  made.deps.createModelStore = ((modelName: string) => {
    const store = baseStore(modelName);
    if (modelName !== 'message.ChannelMember') return store;
    const { ListChannelMembers: _drop, ...rest } = store as any;
    return rest;
  }) as any;

  const ctrl = useMessagePanelController({ open, deps: made.deps, selfUserId });
  await ctrl.refreshSessions();
  await ctrl.selectSession('c-group');
  const listed = await ctrl.loadChannelMembers();
  expect(listed.map(row => row.userId).sort()).toEqual(['u1', 'u2']);
  expect(made.calls.searchMembers).toBeGreaterThan(0);
});
