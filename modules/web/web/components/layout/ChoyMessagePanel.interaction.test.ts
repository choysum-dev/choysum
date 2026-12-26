// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { reactive } from 'vue';
import { useAuthStore } from '@/auth/web/stores/auth';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { CollaborationCapsKey } from '@/web/web/platform/collaborationCaps';
import { UseCommentsThreadTipsKey } from '@/web/web/composables/comments/useCommentsThreadTips';
import { UseMessagePanelInboxTipsKey } from '@/web/web/composables/message-panel/useMessagePanelInboxTips';
import ChoyMessagePanel from './ChoyMessagePanel.vue';
import { requestOpenMessagePanel } from '@/web/web/composables/message-panel/messagePanelBus';
import { THREAD_PAGE_LIMIT } from '@/web/web/composables/message-panel/messageThreadPaging';

const capsChat = { message: true, channels: true, audit: false, document: false };

type ChatStoreInstall = (() => void) & {
  releasePendingMemberSearch?: () => void;
  counts?: { memberListSearches: number; discussionSearches: number };
  marks?: { member: number; notifications: number };
  messages?: Array<Record<string, unknown>>;
  discussions?: Array<Record<string, unknown>>;
  lifecycle?: { create: number; invite: number; leave: number; kick: number; lastKick: unknown };
};

function installChatStores(opts?: {
  failPost?: boolean;
  failPostValue?: unknown;
  empty?: boolean;
  manyUnread?: boolean;
  failCreate?: boolean;
  failCreateValue?: unknown;
  failThread?: boolean;
  failSearchDiscussions?: boolean;
  skipFollowerSearchDiscussions?: boolean;
  failDiscussionThread?: boolean;
  failMarkAllRead?: boolean;
  failPeerLookup?: boolean;
  emptyDiscussion?: boolean;
  /** While `paused`, membership list Search waits until `release()` is called. */
  sessionListRefreshControl?: { paused: boolean; release?: () => void; waiters?: Array<() => void> };
  failSessionList?: { value: boolean };
  failMemberUpdate?: boolean;
  failMemberUpdateValue?: unknown;
  markSeenResult?: boolean;
  failMarkSeen?: boolean;
  failMarkSeenValue?: unknown;
  failFollowerMarkAll?: boolean;
  failMemberMarkAll?: boolean;
  /** Pad discussion SearchByRecord with enough rows to exercise load-older. */
  longDiscussion?: boolean;
  failDiscussionLoadOlder?: boolean;
}): ChatStoreInstall {
  const members = opts?.empty
    ? []
    : [
        {
          Id: 'm1',
          ChannelId: 'c1',
          UserId: 'u1',
          Role: 'member',
          LastSeenMessageId: 'msg1',
          DisplayName: 'me',
        },
        {
          Id: 'm2',
          ChannelId: 'c2',
          UserId: 'u1',
          Role: 'owner',
          LastSeenMessageId: '',
          DisplayName: 'ops',
        },
        {
          Id: 'm2b',
          ChannelId: 'c2',
          UserId: 'u2',
          Role: 'member',
          LastSeenMessageId: '',
          DisplayName: 'bob',
        },
      ];
  const channels = [
    {
      Id: 'c1',
      Name: 'chat:u1:u2',
      DisplayName: 'Bob',
      ChannelType: 'chat',
      ChatPairKey: 'u1:u2',
      MemberCount: 2,
    },
    {
      Id: 'c2',
      Name: 'Ops',
      DisplayName: 'Ops',
      ChannelType: 'group',
      ChatPairKey: '',
      MemberCount: 2,
    },
  ];
  if (opts?.manyUnread) {
    for (let i = 0; i < 100; i++) {
      const id = `cx${i}`;
      members.push({
        Id: `mx${i}`,
        ChannelId: id,
        UserId: 'u1',
        Role: 'member',
        LastSeenMessageId: '',
        DisplayName: 'me',
      });
      channels.push({
        Id: id,
        Name: `chat:u1:x${i}`,
        DisplayName: `Peer ${i}`,
        ChannelType: 'chat',
        ChatPairKey: `u1:x${i}`,
        MemberCount: 2,
      });
    }
  }
  const messages = [
    { Id: 'msg1', Body: 'hello', AuthorUid: 'u2', CreatedAt: '2026-01-01T00:00:00Z', Type: 'comment' },
    { Id: 'msg2', Body: 'reply', AuthorUid: 'u1', CreatedAt: '2026-01-01T00:01:00Z', Type: 'comment' },
    { Id: 'msg3', Body: '', AuthorUid: '', CreatedAt: '2026-01-02T00:00:00Z', Type: 'comment' },
  ];
  const discussionMessages = [
    { Id: 'dm0', Body: 'system note', AuthorUid: '', CreatedAt: '2026-01-01T00:00:00Z', Type: 'comment' },
    { Id: 'dm1', Body: 'on record', AuthorUid: 'u2', CreatedAt: '2026-01-01T00:00:00Z', Type: 'comment' },
    { Id: 'dm2', Body: 'follow-up', AuthorUid: 'u1', CreatedAt: '2026-01-01T00:02:00Z', Type: 'comment' },
  ];
  if (opts?.longDiscussion) {
    discussionMessages.length = 0;
    for (let i = 0; i < THREAD_PAGE_LIMIT + 5; i++) {
      discussionMessages.push({
        Id: `dm${i}`,
        Body: `note-${i}`,
        AuthorUid: i % 2 === 0 ? 'u2' : 'u1',
        CreatedAt: `2026-01-01T00:${String(i).padStart(2, '0')}:00Z`,
        Type: 'comment',
      });
    }
  }
  const discussionTail = discussionMessages[discussionMessages.length - 1];
  const discussions = [
    {
      Id: 'f1',
      Model: 'partner.Partner',
      ResId: 'p1',
      Label: 'Acme Partner',
      LastSeenMessageId: null,
      LastMessageId: String(discussionTail?.Id || 'dm2'),
      LastMessagePreview: String(discussionTail?.Body || 'follow-up'),
      LastMessageAt: String(discussionTail?.CreatedAt || '2026-01-01T00:02:00Z'),
      LastMessageOwn: true,
      Unread: true,
    },
    {
      Id: 'f2',
      Model: 'partner.Partner',
      ResId: 'p2',
      Label: 'Beta Partner',
      LastSeenMessageId: 'dm1',
      LastMessageId: 'dm1',
      LastMessagePreview: 'on record',
      LastMessageAt: '2026-01-01T00:00:00Z',
      LastMessageOwn: false,
      Unread: false,
    },
  ];
  let markSeenCalls = 0;
  let markAllSeenCalls = 0;
  let markAllNotificationCalls = 0;
  const counts = { memberListSearches: 0, discussionSearches: 0 };
  const marks = { member: 0, notifications: 0 };
  const users = [
    { Id: 'u1', Username: 'admin', DisplayName: 'Admin', FullName: 'Admin User' },
    { Id: 'u2', Username: 'bob', DisplayName: 'Bob', FullName: 'Bob Smith' },
  ];

  const lifecycle = { create: 0, invite: 0, leave: 0, kick: 0, lastKick: null as unknown };
  const stores: Record<string, unknown> = {
    'message.Channel': {
      BrowseMany: async (ids: string[]) => channels.filter(row => ids.includes(row.Id)),
      GetOrCreateChat: async () => {
        if (opts?.failCreateValue !== undefined) throw opts.failCreateValue;
        if (opts?.failCreate) throw new Error('chat-create-denied');
        return channels[0];
      },
      CreateChannel: async (req: {
        Name: string;
        ChannelType: 'channel' | 'group';
        MemberUserIds?: string[] | null;
      }) => {
        lifecycle.create += 1;
        const id = 'c-new-group';
        const memberIds = Array.isArray(req.MemberUserIds) ? req.MemberUserIds : [];
        channels.push({
          Id: id,
          Name: req.Name,
          DisplayName: req.Name,
          ChannelType: req.ChannelType,
          ChatPairKey: '',
          MemberCount: 1 + memberIds.length,
        });
        members.push({
          Id: 'm-new',
          ChannelId: id,
          UserId: 'u1',
          Role: 'owner',
          LastSeenMessageId: '',
          DisplayName: req.Name,
        });
        for (const userId of memberIds) {
          members.push({
            Id: `m-new-${userId}`,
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
        lifecycle.leave += 1;
        for (let i = members.length - 1; i >= 0; i--) {
          if (members[i]!.ChannelId === req.ChannelId && members[i]!.UserId === 'u1') {
            members.splice(i, 1);
          }
        }
        return 1;
      },
      Invite: async (req: { ChannelId: string; UserIds: string[] }) => {
        lifecycle.invite += 1;
        const channel = channels.find(row => row.Id === req.ChannelId);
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
        if (channel) channel.MemberCount = Number(channel.MemberCount || 0) + req.UserIds.length;
        return channel ?? { Id: req.ChannelId, MemberCount: req.UserIds.length };
      },
      Kick: async (req: { ChannelId: string; UserId: string }) => {
        lifecycle.kick += 1;
        lifecycle.lastKick = req;
        for (let i = members.length - 1; i >= 0; i--) {
          if (members[i]!.ChannelId === req.ChannelId && members[i]!.UserId === req.UserId) {
            members.splice(i, 1);
          }
        }
        const channel = channels.find(row => row.Id === req.ChannelId);
        if (channel) channel.MemberCount = Math.max(0, Number(channel.MemberCount || 0) - 1);
        return 1;
      },
      SearchChatPeers: async (req?: { Ids?: string[]; Query?: string }) => {
        if (opts?.failPeerLookup && req?.Ids?.length) throw new Error('peer-lookup-failed');
        if (req?.Ids?.length) return users.filter(row => req.Ids!.includes(row.Id));
        return users;
      },
    },
    'message.ChannelMember': {
      Search: async (condition: any) => {
        const sessionList =
          condition?.And?.some(
            (part: any) => Array.isArray(part) && part[0] === 'UserId' && part[1] === '='
          ) ?? false;
        if (sessionList) counts.memberListSearches += 1;
        if (sessionList && opts?.failSessionList?.value) throw new Error('session-list-failed');
        const ctl = opts?.sessionListRefreshControl;
        if (sessionList && ctl?.paused) {
          await new Promise<void>(resolve => {
            ctl.waiters = ctl.waiters ?? [];
            ctl.waiters.push(resolve);
          });
        }
        let rows = members;
        if (condition?.And) {
          for (const part of condition.And) {
            if (!Array.isArray(part) || part[1] !== '=') continue;
            if (part[0] === 'UserId') rows = rows.filter(row => row.UserId === part[2]);
            if (part[0] === 'ChannelId') rows = rows.filter(row => row.ChannelId === part[2]);
          }
          const inClause = condition.And.find((part: any) => Array.isArray(part) && part[1] === 'in');
          if (inClause) rows = members.filter(row => (inClause[2] as string[]).includes(row.ChannelId));
        }
        return rows;
      },
      ListChannelMembers: async (req: { ChannelId: string; Limit?: number }) => {
        const channelId = String(req.ChannelId || '');
        const rows = members.filter(row => row.ChannelId === channelId);
        const limit = typeof req.Limit === 'number' && req.Limit > 0 ? req.Limit : rows.length;
        return rows.slice(0, limit);
      },
      UpdateById: async (id: string, values: { LastSeenMessageId?: string }) => {
        if (opts?.failMemberUpdateValue !== undefined) throw opts.failMemberUpdateValue;
        if (opts?.failMemberUpdate) throw new Error('mark-session-failed');
        return {
          Id: id,
          LastSeenMessageId: values.LastSeenMessageId,
        };
      },
    },
    'message.Message': {
      Post: async (req: { Body: string; Model?: string; ResId?: string }) => {
        if (opts?.failPostValue !== undefined) throw opts.failPostValue;
        if (opts?.failPost) throw new Error('send failed');
        const row = {
          Id: `msg-${messages.length + discussionMessages.length + 1}`,
          Body: req.Body,
          AuthorUid: 'u1',
          CreatedAt: new Date().toISOString(),
          Type: 'comment',
        };
        if (req.Model === 'partner.Partner') discussionMessages.push(row);
        else messages.push(row);
        return row;
      },
      SearchByRecord: async (
        model: string,
        resId: string,
        _fields?: unknown,
        options?: { limit?: number; before?: { CreatedAt: string; Id: string } }
      ) => {
        if (opts?.failThread) throw new Error('thread-load-failed');
        if (opts?.failDiscussionThread && model === 'partner.Partner') throw new Error('discussion-thread-failed');
        if (opts?.emptyDiscussion && model === 'partner.Partner') return [];
        const page = (rows: Array<Record<string, unknown>>) => {
          const limit = options?.limit;
          const before = options?.before;
          let filtered = rows.slice();
          if (before) {
            if (opts?.failDiscussionLoadOlder && model === 'partner.Partner') {
              throw new Error('discussion-older-failed');
            }
            const beforeId = String(before.Id || '');
            const beforeAt = String(before.CreatedAt || '');
            filtered = filtered.filter(row => {
              const at = String(row.CreatedAt || '');
              const id = String(row.Id || '');
              if (at < beforeAt) return true;
              if (at === beforeAt && id < beforeId) return true;
              return false;
            });
          }
          if (limit != null && limit > 0) {
            filtered = filtered.slice(Math.max(0, filtered.length - limit));
          }
          return filtered;
        };
        if (model === 'partner.Partner' && (resId === 'p1' || resId === 'p3')) {
          return page(discussionMessages);
        }
        if (
          resId === 'c1' ||
          resId === 'c2' ||
          resId === 'c-new-group' ||
          String(resId).startsWith('cx')
        ) {
          return page(messages);
        }
        return [];
      },
    },
    'message.Follower': opts?.skipFollowerSearchDiscussions
      ? {
          SearchByRecord: async () => [],
        }
      : {
          SearchDiscussions: async () => {
            counts.discussionSearches += 1;
            if (opts?.failSearchDiscussions) throw new Error('discussions-failed');
            return discussions;
          },
          MarkSeen: async () => {
            markSeenCalls += 1;
            if (opts?.failMarkSeenValue !== undefined) throw opts.failMarkSeenValue;
            if (opts?.failMarkSeen) throw new Error('mark-seen-failed');
            if (opts?.markSeenResult === false) return false;
            return true;
          },
          MarkAllSeen: async () => {
            markAllSeenCalls += 1;
            if (opts?.failFollowerMarkAll) throw new Error('mark-all-seen-failed');
            return discussions.length;
          },
        },
    'message.Notification': {
      MarkAllRead: async () => {
        if (opts?.failMarkAllRead) throw new Error('mark-all-failed');
        marks.notifications += 1;
        markAllNotificationCalls += 1;
        return 1;
      },
    },
  };
  if (!opts?.skipFollowerSearchDiscussions) {
    const memberStore = stores['message.ChannelMember'] as { MarkAllSeen?: () => Promise<number> };
    memberStore.MarkAllSeen = async () => {
      marks.member += 1;
      if (opts?.failMemberMarkAll) throw new Error('member-mark-all-failed');
      return 1;
    };
  }
  const g = globalThis as any;
  const prev = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => stores[model] ?? null;
  const restore = () => {
    if (prev === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = prev;
  };
  restore.counts = counts;
  restore.marks = marks;
  restore.messages = messages;
  restore.discussions = discussions;
  restore.lifecycle = lifecycle;
  restore.releasePendingMemberSearch = () => {
    const ctl = opts?.sessionListRefreshControl;
    const pending = ctl?.waiters ?? [];
    if (ctl) ctl.waiters = [];
    for (const wake of pending) wake();
  };
  return restore;
}

async function mountPanel() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore();
  auth.tokens = {
    accessToken: 'tok',
    refreshToken: 'ref',
    expiresAt: Date.now() + 60_000,
    refreshExpiresAt: Date.now() + 120_000,
  } as any;
  auth.currentUser = { Id: 'u1', Username: 'admin', Name: 'Admin' } as any;
  auth.identity = { userId: 'u1', metadata: { activeCompanyId: 'cmp_a' } } as any;
  (auth as any).revalidateSession = async () => true;
  let tipRefresh: (() => void | Promise<void>) | undefined;
  let inboxTip: (() => void | Promise<void>) | undefined;
  let inboxLost: (() => void) | undefined;
  let inboxReady: (() => void) | undefined;
  const wrapper = mountApp(ChoyMessagePanel as any, {
    plugins: [pinia],
    provide: {
      [CollaborationCapsKey]: capsChat,
      [UseCommentsThreadTipsKey]: (_model: unknown, _res: unknown, refresh: () => void | Promise<void>) => {
        tipRefresh = refresh;
      },
      [UseMessagePanelInboxTipsKey]: (handlers: {
        onTip: () => void | Promise<void>;
        onStreamLost?: () => void;
        onStreamReady?: () => void;
      }) => {
        inboxTip = () => handlers.onTip();
        inboxLost = () => handlers.onStreamLost?.();
        inboxReady = () => handlers.onStreamReady?.();
        return { activate() {}, deactivate() {} };
      },
    },
  });
  await flushPromises();
  await flushPromises();
  return {
    wrapper,
    auth,
    tipRefresh: () => tipRefresh,
    inboxTip: () => inboxTip,
    inboxLost: () => inboxLost,
    inboxReady: () => inboxReady,
  };
}

describe('ChoyMessagePanel interaction', () => {
  test('opens sessions, filters, chats, and sends', async () => {
    const restore = installChatStores();
    const { wrapper, auth, tipRefresh } = await mountPanel();
    try {
      expect(wrapper.q('[data-test="message-panel-trigger"]')).not.toBeNull();
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      await flushPromises();

      const opened = wrapper.q('.choy-message-panel') as HTMLElement | null;
      expect(opened?.className || '').toContain('sm:max-w-[30rem]');
      expect(wrapper.q('[data-test="message-panel-close"]')).not.toBeNull();

      const state = wrapper.setupState() || {};
      expect(state.triggerAriaLabel).toBeTruthy();
      state.sessionFilter = 'bob';
      void state.filteredSessions;
      await flushPromises();
      state.sessionFilter = 'zzz-no-match';
      void state.filteredSessions;
      await flushPromises();
      state.sessionFilter = '';
      void state.filteredSessions;

      if (wrapper.q('[data-test="message-panel-unread-only"]')) wrapper.click('[data-test="message-panel-unread-only"]');
      await flushPromises();
      if (wrapper.q('[data-test="message-panel-filter-all"]')) wrapper.click('[data-test="message-panel-filter-all"]');
      await flushPromises();
      if (typeof state.sessionTimeText === 'function') {
        state.sessionTimeText(new Date().toISOString());
        state.sessionTimeText(new Date(Date.now() - 5 * 60_000).toISOString());
        state.sessionTimeText(new Date(Date.now() - 3 * 60 * 60_000).toISOString());
        state.sessionTimeText('2020-01-01T00:00:00Z');
        state.sessionTimeText('');
      }
      if (typeof state.sectionAriaLabel === 'function') {
        state.sectionAriaLabel('Chats', 0);
        state.sectionAriaLabel('Chats', 2);
      }
      const markRead = wrapper.q('[data-test^="message-panel-session-mark-read-"]') as HTMLElement | null;
      if (markRead) {
        const sel = markRead.getAttribute('data-test');
        if (sel) wrapper.click(`[data-test="${sel}"]`);
        await flushPromises();
      }
      if (typeof state.markSessionRead === 'function') {
        await state.markSessionRead({ unread: false, lastMessageId: '', memberId: '' });
        await state.markSessionRead({ unread: true, lastMessageId: 'msg1', memberId: 'm1', channelId: 'c1' });
        await flushPromises();
      }

      const filter = wrapper.q('[data-test="message-panel-session-filter"]') as HTMLInputElement | null;
      expect(filter?.getAttribute('id')).toBe('message-panel-session-filter');
      expect(filter?.getAttribute('name')).toBe('message-panel-session-filter');
      if (filter) {
        filter.value = 'bob';
        filter.dispatchEvent(new Event('input'));
        await flushPromises();
        filter.value = 'zzz-no-match';
        filter.dispatchEvent(new Event('input'));
        await flushPromises();
        filter.value = '';
        filter.dispatchEvent(new Event('input'));
        await flushPromises();
      }

      expect(typeof state.selectSession).toBe('function');
      await state.selectSession('c1');
      await flushPromises();
      await new Promise(resolve => setTimeout(resolve, 0));
      state.draft = 'draft for bob';
      await state.selectSession('c2');
      await flushPromises();
      await new Promise(resolve => setTimeout(resolve, 0));
      state.draft = 'draft for ops';
      await state.selectSession('c1');
      await flushPromises();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(state.draft).toBe('draft for bob');
      const listEl = state.messageListEl;
      if (listEl && typeof listEl === 'object') {
        listEl.scrollTop = listEl.scrollHeight || 0;
      }

      const draft = wrapper.q('[data-test="chat-draft"]') as HTMLTextAreaElement | null;
      if (draft) {
        draft.value = 'hello there';
        draft.dispatchEvent(new Event('input'));
        await flushPromises();
        const enter = new Event('keydown', { bubbles: true }) as Event & { key: string; shiftKey: boolean };
        enter.key = 'Enter';
        enter.shiftKey = false;
        draft.dispatchEvent(enter);
        await flushPromises();
        const shiftEnter = new Event('keydown', { bubbles: true }) as Event & { key: string; shiftKey: boolean };
        shiftEnter.key = 'Enter';
        shiftEnter.shiftKey = true;
        draft.dispatchEvent(shiftEnter);
      } else if (typeof state.onSubmitDraft === 'function') {
        state.draft = 'hello there';
        await state.onSubmitDraft();
        await flushPromises();
      }

      const escape = new Event('keydown', { bubbles: true }) as Event & { key: string };
      escape.key = 'Escape';
      wrapper.el.dispatchEvent(escape);
      const sheet = wrapper.q('.choy-message-panel') as HTMLElement | null;
      const escape2 = new Event('keydown', { bubbles: true }) as Event & { key: string };
      escape2.key = 'Escape';
      sheet?.dispatchEvent(escape2);
      if (typeof state.onPanelKeydown === 'function') {
        state.onPanelKeydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
        state.onPanelKeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
      }

      if (wrapper.q('[data-test="message-panel-thread-back"]')) wrapper.click('[data-test="message-panel-thread-back"]');
      await flushPromises();

      if (wrapper.q('[data-test="message-panel-session-c2"]')) {
        wrapper.click('[data-test="message-panel-session-c2"]');
        await flushPromises();
      }
      if (typeof state.onPanelKeydown === 'function') {
        state.onPanelKeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
      }

      if (wrapper.q('[data-test="message-panel-open-new"]')) wrapper.click('[data-test="message-panel-open-new"]');
      else if (typeof state.openPeoplePicker === 'function') await state.openPeoplePicker();
      await flushPromises();

      const query = wrapper.q('[data-test="message-panel-peer-query"]') as HTMLInputElement | null;
      if (query) {
        query.value = 'bo';
        query.dispatchEvent(new Event('input'));
        if (typeof state.onPeerQueryInput === 'function') state.onPeerQueryInput('bo');
        await new Promise(resolve => setTimeout(resolve, 250));
        await flushPromises();
      }
      if (wrapper.q('[data-test="message-panel-peer-u2"]')) wrapper.click('[data-test="message-panel-peer-u2"]');
      else if (typeof state.onPickPeer === 'function') await state.onPickPeer('u2');
      await flushPromises();

      if (typeof state.openPeoplePicker === 'function') await state.openPeoplePicker();
      await flushPromises();
      if (typeof state.onPanelKeydown === 'function') {
        state.onPanelKeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
      }
      if (wrapper.q('[data-test="message-panel-open-cancel"]')) wrapper.click('[data-test="message-panel-open-cancel"]');

      if (typeof state.sessionPreviewText === 'function') {
        state.sessionPreviewText({ lastMessagePreview: '', lastMessageOwn: false });
        state.sessionPreviewText({ lastMessagePreview: 'hi', lastMessageOwn: true });
      }
      if (typeof state.dayHeading === 'function') {
        state.dayHeading(new Date());
        state.dayHeading(new Date(Date.now() - 86400000));
        state.dayHeading('2020-01-01T00:00:00Z');
      }
      if (typeof state.timelineKey === 'function') {
        state.timelineKey({ kind: 'day', key: 'd1', at: new Date() });
        state.timelineKey({ kind: 'message', row: { Id: 'msg1' } });
      }
      if (typeof state.authorLabel === 'function') {
        state.authorLabel({ AuthorUid: '' });
        state.authorLabel({ AuthorUid: 'missing' });
        state.authorLabel({ AuthorUid: 'u2' });
      }
      if (typeof state.isOwn === 'function') state.isOwn({ AuthorUid: 'u1' });
      if (typeof state.resolveFocusable === 'function') {
        state.resolveFocusable(null, '[data-test=chat-draft]');
        state.resolveFocusable(document.createElement('textarea'), '[data-test=chat-draft]');
        state.resolveFocusable({ $el: document.createElement('div') }, '[data-test=chat-draft]');
      }
      if (typeof state.onSubmitDraft === 'function') {
        state.draft = '   ';
        await state.onSubmitDraft();
      }
      if (typeof state.onDraftKeydown === 'function') {
        state.onDraftKeydown({ key: 'Enter', shiftKey: false, isComposing: true, preventDefault() {} });
      }

      if (typeof state.selectSession === 'function') {
        await state.selectSession('c1');
        await flushPromises();
      }
      await tipRefresh()?.();
      await flushPromises();

      auth.currentUser = { Id: 'u1b', Username: 'admin', Name: 'Admin' } as any;
      await flushPromises();

      state.open = true;
      await flushPromises();
      await new Promise(resolve => setTimeout(resolve, 0));
      state.sessionFilter = 'bob';
      state.draft = 'keep';
      state.composerError = 'x';
      state.open = false;
      await flushPromises();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(state.sessionFilter).toBe('');
      expect(state.draft).toBe('');
      auth.tokens = null;
      await flushPromises();
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('empty sessions show the new chat action', async () => {
    const restore = installChatStores({ empty: true });
    const { wrapper } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      await flushPromises();
      if (wrapper.q('[data-test="message-panel-empty-cta"]')) {
        wrapper.click('[data-test="message-panel-empty-cta"]');
        await flushPromises();
      }
      const state = wrapper.setupState();
      if (typeof state.openPeoplePicker === 'function') await state.openPeoplePicker();
      if (typeof state.onPeerQueryInput === 'function') {
        state.onPeerQueryInput('nobody-match');
        await new Promise(resolve => setTimeout(resolve, 250));
        await flushPromises();
      }
      if (typeof state.closePeoplePicker === 'function') state.closePeoplePicker();
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('send failure surfaces composer error', async () => {
    const restore = installChatStores({ failPost: true });
    const { wrapper } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      const state = wrapper.setupState();
      expect(typeof state.selectSession).toBe('function');
      await state.selectSession('c1');
      await flushPromises();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(typeof state.onSubmitDraft).toBe('function');
      state.draft = 'will fail';
      await state.onSubmitDraft();
      await flushPromises();
      expect(state.composerError).toBe('send failed');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('send failure stringifies non-Error rejections', async () => {
    const restore = installChatStores({ failPostValue: 'chat-create-denied' });
    const { wrapper } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      const state = wrapper.setupState();
      await state.selectSession('c1');
      await flushPromises();
      await new Promise(resolve => setTimeout(resolve, 0));
      state.draft = 'will fail';
      await state.onSubmitDraft();
      await flushPromises();
      expect(state.composerError).toBe('chat-create-denied');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('peer thread load failure stays on the picker', async () => {
    const restore = installChatStores({ failThread: true });
    const { wrapper } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      const state = wrapper.setupState();
      state.open = true;
      await flushPromises();
      await state.openPeoplePicker();
      await flushPromises();
      await state.onPickPeer('u2');
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-open-form"]')).toBeTruthy();
      expect(state.selectedChannelId).toBe('');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('peer create failure stays on the picker', async () => {
    const restore = installChatStores({ failCreate: true });
    const { wrapper } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      const state = wrapper.setupState();
      await state.openPeoplePicker();
      await flushPromises();
      await state.onPickPeer('u2');
      await flushPromises();
      expect(state.error).toBe('chat-create-denied');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('peer create failure stringifies non-Error rejections', async () => {
    const restore = installChatStores({ failCreateValue: 'peer-denied' });
    const { wrapper } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      const state = wrapper.setupState();
      await state.openPeoplePicker();
      await flushPromises();
      await state.onPickPeer('u2');
      await flushPromises();
      expect(state.error).toBe('peer-denied');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('missing auth store hides the chat trigger', async () => {
    const restore = installChatStores();
    setActivePinia(undefined as any);
    const wrapper = mountApp(ChoyMessagePanel as any, {
      provide: {
        [CollaborationCapsKey]: capsChat,
      },
    });
    try {
      await flushPromises();
      await flushPromises();
      const state = wrapper.setupState();
      expect(state.isAuthenticated).toBe(false);
    } finally {
      wrapper.unmount();
      restore();
      setActivePinia(undefined as any);
    }
  });

  test('enabled company set change clears open chat state', async () => {
    const restore = installChatStores();
    const { wrapper, auth } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      const state = wrapper.setupState();
      state.open = true;
      await flushPromises();
      await state.selectSession('c1');
      await flushPromises();
      expect(state.sessions?.length).toBeGreaterThan(0);
      auth.$patch({
        identity: {
          userId: 'u1',
          metadata: { activeCompanyId: 'cmp_a', enabledCompanyIds: ['cmp_a', 'cmp_b'] },
        } as any,
      });
      await flushPromises();
      await flushPromises();
      const next = wrapper.setupState();
      expect(`${next.open}|${next.selectedChannelId}`).toBe('false|');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('reopen during pending session refresh does not show stale sessions', async () => {
    const sessionListRefreshControl = { paused: false as boolean };
    const restore = installChatStores({ sessionListRefreshControl });
    const { wrapper, auth } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      const state = wrapper.setupState();
      state.open = true;
      await flushPromises();
      expect(state.sessions?.length).toBeGreaterThan(0);
      sessionListRefreshControl.paused = true;
      auth.$patch({
        identity: {
          userId: 'u1',
          metadata: { activeCompanyId: 'cmp_a', enabledCompanyIds: ['cmp_a', 'cmp_c'] },
        } as any,
      });
      await flushPromises();
      state.open = true;
      await flushPromises();
      const mid = wrapper.setupState();
      expect(mid.sessions?.length ?? 0).toBe(0);
      sessionListRefreshControl.paused = false;
      restore.releasePendingMemberSearch?.();
      await flushPromises();
      await flushPromises();
      const after = wrapper.setupState();
      expect(after.sessions?.length ?? 0).toBeGreaterThan(0);
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('company scope change clears open chat state', async () => {
    const restore = installChatStores();
    const { wrapper, auth } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      const state = wrapper.setupState();
      state.open = true;
      await flushPromises();
      await state.selectSession('c1');
      await flushPromises();
      expect(state.selectedChannelId).toBe('c1');
      expect(state.selectedChannelId).toBe('c1');
      auth.$patch({
        identity: { userId: 'u1', metadata: { activeCompanyId: 'cmp_b' } } as any,
      });
      await flushPromises();
      await flushPromises();
      await new Promise(resolve => setTimeout(resolve, 0));
      const next = wrapper.setupState();
      expect(`${next.open}|${next.selectedChannelId}`).toBe('false|');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('deep link opens a channel and the session list has no fold control', async () => {
    const restore = installChatStores();
    const { wrapper } = await mountPanel();
    try {
      const state = wrapper.setupState();
      await state.applyMessagePanelOpenRequest({ channelId: 'c1' });
      await flushPromises();
      expect(state.open).toBe(true);
      expect(state.selectedChannelId).toBe('c1');
      state.clearSelectedSession();
      await flushPromises();
      state.panelSection = 'channels';
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-session-fold-c2"]')).toBeNull();
      expect(wrapper.q('[data-test="message-panel-sections"]')?.getAttribute('aria-orientation')).toBe('vertical');
      await state.applyMessagePanelOpenRequest({ channelId: 'missing-channel' });
      await flushPromises();
      expect(String(state.error || '')).toContain('Conversation is not available');
      await state.openPeerChannel('');
      await state.openPeerChannel('u1');
      await state.openPeerChannel('u2');
      state.isAuthenticated = false;
      await state.openPeerChannel('u2');
      state.isAuthenticated = true;
      await flushPromises();
      await state.applyMessagePanelOpenRequest({ peerUserId: 'u1' });
      await flushPromises();
      await state.applyMessagePanelOpenRequest({ peerUserId: 'u2' });
      await flushPromises();
      requestOpenMessagePanel({ channelId: 'c2' });
      await new Promise(resolve => setTimeout(resolve, 450));
      await flushPromises();
      expect(state.selectedChannelId).toBe('c2');
      const first = state.applyMessagePanelOpenRequest({ channelId: 'c1' });
      const second = state.applyMessagePanelOpenRequest({ channelId: 'c2' });
      await Promise.all([first, second]);
      await flushPromises();
      expect(state.selectedChannelId).toBe('c2');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('query deep link opens and clears chat params', async () => {
    const restore = installChatStores();
    const prevHistory = (window as any).history;
    const prevHref = window.location?.href;
    let href = 'http://localhost/web/?messageChannel=c1&messagePeer=u2';
    const history = {
      state: null as unknown,
      replaceState(_state: unknown, _title: string, next: string) {
        // Match browser replaceState: keep query bytes as-is (QuickJS URL rejects malformed % sequences).
        href = next.startsWith('http') ? next : `http://localhost${next.startsWith('/') ? '' : '/'}${next}`;
        if (window.location) (window.location as any).href = href;
      },
    };
    (window as any).history = history;
    if (window.location) {
      try {
        (window.location as any).href = href;
      } catch {
        // Location may be read-only; clearMessagePanelQuery still reads href.
      }
      try {
        (window.location as any).search = '?messageChannel=c1&messagePeer=u2';
      } catch {
        // Search may be read-only.
      }
    }
    const { wrapper } = await mountPanel();
    try {
      await new Promise(resolve => setTimeout(resolve, 450));
      await flushPromises();
      const state = wrapper.setupState();
      if (window.location) {
        try {
          (window.location as any).href = 'http://localhost/web/?messageChannel=c1&messagePeer=u2#top';
        } catch {
          // ignore
        }
      }
      state.clearMessagePanelQuery();
      expect(href.includes('messageChannel=')).toBe(false);
      expect(href.includes('messagePeer=')).toBe(false);
      href = 'http://localhost/web/?keep=a%26b&messageChannel=c1#top';
      if (window.location) {
        try {
          (window.location as any).href = href;
        } catch {
          // ignore
        }
      }
      state.clearMessagePanelQuery();
      expect(href).toBe('http://localhost/web/?keep=a%26b#top');
      href = 'http://localhost/web/?keep=a%3Db&messageChannel=c1';
      if (window.location) {
        try {
          (window.location as any).href = href;
        } catch {
          // ignore
        }
      }
      state.clearMessagePanelQuery();
      expect(href).toBe('http://localhost/web/?keep=a%3Db');
      href = 'http://localhost/web/?%=1&messageChannel=c1';
      if (window.location) {
        try {
          (window.location as any).href = href;
        } catch {
          // ignore
        }
      }
      state.clearMessagePanelQuery();
      expect(href).toBe('http://localhost/web/?%=1');
      (window as any).history = undefined;
      state.clearMessagePanelQuery();
      (window as any).history = history;
      href = 'http://localhost/web/';
      if (window.location) {
        try {
          (window.location as any).href = href;
        } catch {
          // ignore
        }
      }
      state.clearMessagePanelQuery();
    } finally {
      wrapper.unmount();
      restore();
      (window as any).history = prevHistory;
      if (window.location && prevHref) {
        try {
          (window.location as any).href = prevHref;
        } catch {
          // ignore
        }
      }
    }
  });

  test('unread badge caps the visible count', async () => {
    const restore = installChatStores({ manyUnread: true });
    const { wrapper } = await mountPanel();
    try {
      await flushPromises();
      await flushPromises();
      await new Promise(resolve => setTimeout(resolve, 20));
      const state = wrapper.setupState();
      if (typeof state.refreshSessions === 'function') await state.refreshSessions();
      await flushPromises();
      expect(state.sessions?.length || 0).toBeGreaterThan(99);
      expect(state.unreadSessionCount).toBeGreaterThan(99);
      expect(String(state.triggerAriaLabel)).toContain('unread');
      expect(wrapper.q('[data-test="message-panel-unread-badge"]')?.textContent || '').toContain('99+');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('comments section lists discussions, opens thread, replies, and marks all read', async () => {
    const restore = installChatStores();
    const { wrapper } = await mountPanel();
    try {
      await flushPromises();
      await flushPromises();
      const state = wrapper.setupState();
      expect(state.unreadCommentsCount).toBeGreaterThanOrEqual(1);
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      wrapper.click('[data-test="message-panel-section-comments"]');
      await flushPromises();
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-comments-list"]')).not.toBeNull();
      expect(wrapper.q('[data-test="message-panel-comments-filter"]')).not.toBeNull();
      expect(wrapper.q('[data-test="message-panel-comments-filter"]')?.getAttribute('id')).toBe('message-panel-comments-filter');
      expect(wrapper.q('[data-test="message-panel-comments-filter"]')?.getAttribute('name')).toBe('message-panel-comments-filter');
      state.sessionFilter = 'acme';
      void state.filteredDiscussions;
      state.unreadOnly = true;
      void state.filteredDiscussions;
      state.unreadOnly = false;
      state.sessionFilter = '';
      if (wrapper.q('[data-test="message-panel-comments-unread-only"]')) wrapper.click('[data-test="message-panel-comments-unread-only"]');
      await flushPromises();
      if (wrapper.q('[data-test="message-panel-comments-filter-all"]')) wrapper.click('[data-test="message-panel-comments-filter-all"]');
      await flushPromises();
      if (wrapper.q('[data-test="message-panel-comment-mark-read-partner.Partner-p1"]')) {
        wrapper.click('[data-test="message-panel-comment-mark-read-partner.Partner-p1"]');
        await flushPromises();
        await state.refreshDiscussions();
        await flushPromises();
      }
      if (typeof state.markDiscussionRead === 'function') {
        await state.markDiscussionRead({ Unread: false, LastMessageId: '', Model: 'partner.Partner', ResId: 'p1' });
      }
      if (typeof state.openDiscussionRecord === 'function') {
        state.openDiscussionRecord(
          { Model: 'partner.Partner', ResId: 'p1' },
          { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }
        );
        state.openDiscussionRecord(
          { Model: 'partner.Partner', ResId: 'p1' },
          { button: 0, metaKey: true, ctrlKey: false, shiftKey: false, altKey: false }
        );
      }
      expect(wrapper.q('[data-test="message-panel-comment-partner.Partner-p1"]')).not.toBeNull();
      wrapper.click('[data-test="message-panel-comment-partner.Partner-p1"]');
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-comment-thread"]')).not.toBeNull();
      expect(wrapper.q('[data-test="chat-comment-message-dm1"]')).not.toBeNull();
      expect(wrapper.q('[data-test="chat-comment-author-u2"]')?.textContent || '').toContain('Bob');
      expect(state.discussionHref({ Model: 'partner.Partner', ResId: 'p1' })).toBe('');
      state.onOpenDiscussionRecord({
        defaultPrevented: false,
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        preventDefault() {},
      });
      state.onOpenDiscussionRecord({
        defaultPrevented: true,
        button: 0,
        preventDefault() {},
      });
      state.onOpenDiscussionRecord({
        defaultPrevented: false,
        button: 0,
        metaKey: true,
        preventDefault() {},
      });
      state.sessionFilter = 'no-such-discussion';
      await flushPromises();
      state.closeDiscussion();
      await flushPromises();
      await state.refreshDiscussions();
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-comments-empty"]')?.textContent || '').toContain('No matching');
      state.sessionFilter = '';
      await flushPromises();
      wrapper.click('[data-test="message-panel-comment-partner.Partner-p1"]');
      await flushPromises();
      state.discussionDraft = 'panel reply';
      await state.submitDiscussionReply();
      await flushPromises();
      await flushPromises();
      expect(state.discussionDraft).toBe('');
      state.discussionDraft = '   ';
      await state.submitDiscussionReply();
      state.onPanelKeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-comment-thread"]')).toBeNull();
      expect(wrapper.q('[data-test="message-panel-mark-all-read"]')).not.toBeNull();
      await state.markAllRead();
      await flushPromises();
      expect(String(state.error || '')).toBe('');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('discussion deep link by model opens thread including hosts not in the list', async () => {
    const restore = installChatStores();
    const { wrapper } = await mountPanel();
    try {
      const state = wrapper.setupState();
      await state.applyMessagePanelOpenRequest({ model: 'partner.Partner', resId: 'p3' });
      await flushPromises();
      await flushPromises();
      expect(state.open).toBe(true);
      expect(state.selectedDiscussion?.ResId).toBe('p3');
      expect(wrapper.q('[data-test="message-panel-comment-thread"]')).not.toBeNull();
      requestOpenMessagePanel({ model: 'partner.Partner', resId: 'p1' });
      await new Promise(resolve => setTimeout(resolve, 450));
      await flushPromises();
      expect(state.selectedDiscussion?.ResId).toBe('p1');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('discussion refresh and mark-all failures surface errors', async () => {
    const restoreMissing = installChatStores({ skipFollowerSearchDiscussions: true });
    const { wrapper: w1 } = await mountPanel();
    try {
      const s1 = w1.setupState();
      await s1.refreshDiscussions();
      expect(s1.discussions?.length ?? 0).toBe(0);
    } finally {
      w1.unmount();
      restoreMissing();
    }

    const restoreFail = installChatStores({ failSearchDiscussions: true });
    const { wrapper: w2 } = await mountPanel();
    try {
      const s2 = w2.setupState();
      await s2.refreshDiscussions();
      expect(s2.discussions?.length ?? 0).toBe(0);
    } finally {
      w2.unmount();
      restoreFail();
    }

    const restoreThread = installChatStores({ failDiscussionThread: true });
    const { wrapper: w3 } = await mountPanel();
    try {
      const s3 = w3.setupState();
      await s3.openDiscussion({
        Id: 'f1',
        Model: 'partner.Partner',
        ResId: 'p1',
        Label: 'Acme Partner',
        LastSeenMessageId: null,
        LastMessageId: 'dm2',
        LastMessagePreview: '',
        LastMessageAt: null,
        LastMessageOwn: false,
        Unread: true,
      });
      expect(String(s3.error || '')).toContain('discussion-thread-failed');
    } finally {
      w3.unmount();
      restoreThread();
    }

    const restoreMark = installChatStores({ failMarkAllRead: true });
    const { wrapper: w4 } = await mountPanel();
    try {
      const s4 = w4.setupState();
      await s4.markAllRead();
      expect(String(s4.error || '')).toContain('mark-all-failed');
    } finally {
      w4.unmount();
      restoreMark();
    }
  });

  test('discussion author lookup failure and empty thread still render', async () => {
    const restoreFail = installChatStores({ failPeerLookup: true });
    const { wrapper } = await mountPanel();
    try {
      const state = wrapper.setupState();
      await state.openDiscussion({
        Id: 'f1',
        Model: 'partner.Partner',
        ResId: 'p1',
        Label: 'Acme Partner',
        LastSeenMessageId: null,
        LastMessageId: 'dm2',
        LastMessagePreview: '',
        LastMessageAt: null,
        LastMessageOwn: false,
        Unread: false,
      });
      await flushPromises();
      expect(state.discussionMessages?.length).toBeGreaterThan(0);
      expect(state.discussionAuthorLabel({ AuthorUid: '' })).toBeTruthy();
      expect(state.discussionAuthorLabel({ AuthorUid: 'missing-user' })).toBe('missing-user');
      expect(state.discussionHref({ Model: '', ResId: '' })).toBe('');
      state.onOpenDiscussionRecord({
        defaultPrevented: false,
        button: 1,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        preventDefault() {},
      });
    } finally {
      wrapper.unmount();
      restoreFail();
    }

    const restoreEmpty = installChatStores({ emptyDiscussion: true });
    const { wrapper: empty } = await mountPanel();
    try {
      const state = empty.setupState();
      await state.openDiscussion({
        Id: 'f1',
        Model: 'partner.Partner',
        ResId: 'p1',
        Label: 'Acme Partner',
        LastSeenMessageId: null,
        LastMessageId: '',
        LastMessagePreview: '',
        LastMessageAt: null,
        LastMessageOwn: false,
        Unread: false,
      });
      await flushPromises();
      expect(state.discussionMessages?.length ?? 0).toBe(0);
    } finally {
      empty.unmount();
      restoreEmpty();
    }
  });

  test('discussion reply failure surfaces composer error', async () => {
    const restore = installChatStores({ failPost: true });
    const { wrapper } = await mountPanel();
    try {
      const state = wrapper.setupState();
      await state.openDiscussion({
        Id: 'f1',
        Model: 'partner.Partner',
        ResId: 'p1',
        Label: 'Acme Partner',
        LastSeenMessageId: null,
        LastMessageId: 'dm2',
        LastMessagePreview: '',
        LastMessageAt: null,
        LastMessageOwn: false,
        Unread: false,
      });
      await flushPromises();
      state.discussionDraft = 'will fail';
      await state.submitDiscussionReply();
      await flushPromises();
      expect(String(state.error || '')).toBe('send failed');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('reopening a clean panel keeps the cached session list', async () => {
    try {
      if (window.location) (window.location as any).search = '';
    } catch {
      // Search may be read-only.
    }
    const restore = installChatStores();
    const { wrapper } = await mountPanel();
    const settleSearches = async () => {
      let previous = -1;
      let stable = 0;
      for (let i = 0; i < 40; i++) {
        await flushPromises();
        await new Promise(resolve => setTimeout(resolve, 5));
        const current = restore.counts?.memberListSearches ?? 0;
        if (current === previous) stable += 1;
        else stable = 0;
        previous = current;
        if (stable >= 8) return;
      }
    };
    const waitForSession = async () => {
      for (let i = 0; i < 30; i++) {
        if (wrapper.q('[data-test="message-panel-session-c1"]')) return;
        await flushPromises();
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    };
    try {
      await settleSearches();
      const loaded = restore.counts?.memberListSearches ?? 0;
      expect(loaded).toBeGreaterThan(0);
      wrapper.click('[data-test="message-panel-trigger"]');
      await settleSearches();
      await new Promise(resolve => setTimeout(resolve, 450));
      if (wrapper.setupState().selectedChannelId) wrapper.setupState().clearSelectedSession();
      if (wrapper.setupState().selectedDiscussion) wrapper.setupState().closeDiscussion();
      await flushPromises();
      await waitForSession();
      expect(wrapper.q('[data-test="message-panel-session-c1"]')).not.toBeNull();
      const afterOpen = restore.counts?.memberListSearches ?? 0;
      wrapper.click('[data-test="message-panel-close"]');
      await flushPromises();
      wrapper.setupState().open = true;
      await settleSearches();
      if (wrapper.setupState().selectedChannelId) wrapper.setupState().clearSelectedSession();
      await waitForSession();
      expect(wrapper.setupState().open).toBe(true);
      expect(wrapper.q('[data-test="message-panel-session-c1"]')).not.toBeNull();
      expect(restore.counts?.memberListSearches ?? 0).toBe(afterOpen);
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('inbox tips refresh sessions and discussions in the background', async () => {
    const restore = installChatStores();
    const { wrapper, inboxTip } = await mountPanel();
    try {
      await flushPromises();
      const sessionsBefore = restore.counts?.memberListSearches ?? 0;
      const discussionsBefore = restore.counts?.discussionSearches ?? 0;
      await inboxTip()?.();
      await flushPromises();
      await flushPromises();
      expect(restore.counts?.memberListSearches ?? 0).toBeGreaterThan(sessionsBefore);
      expect(restore.counts?.discussionSearches ?? 0).toBeGreaterThan(discussionsBefore);
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('background session refresh keeps the previous rows visible', async () => {
    const control = { paused: false, release: undefined as undefined | (() => void), waiters: [] as Array<() => void> };
    const restore = installChatStores({ sessionListRefreshControl: control });
    const { wrapper, inboxTip } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-session-c1"]')).not.toBeNull();
      control.paused = true;
      const pending = inboxTip()?.();
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-session-c1"]')).not.toBeNull();
      expect(wrapper.setupState().loadingSessions).toBe(false);
      control.paused = false;
      restore.releasePendingMemberSearch?.();
      await pending;
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-session-c1"]')).not.toBeNull();
    } finally {
      control.paused = false;
      restore.releasePendingMemberSearch?.();
      wrapper.unmount();
      restore();
    }
  });

  test('background session refresh keeps rows when the reload fails', async () => {
    const failSessionList = { value: false };
    const restore = installChatStores({ failSessionList });
    const { wrapper, inboxTip } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-session-c1"]')).not.toBeNull();
      failSessionList.value = true;
      await inboxTip()?.();
      await flushPromises();
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-session-c1"]')).not.toBeNull();
      expect(String(wrapper.setupState().error || '')).toMatch(/session-list-failed/);
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('a lost inbox stream refreshes the list on the next open', async () => {
    const restore = installChatStores();
    const { wrapper, inboxLost } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      await flushPromises();
      wrapper.click('[data-test="message-panel-close"]');
      await flushPromises();
      const before = restore.counts?.memberListSearches ?? 0;
      inboxLost()?.();
      const state = wrapper.setupState();
      state.open = true;
      await flushPromises();
      await flushPromises();
      expect(state.open).toBe(true);
      expect(restore.counts?.memberListSearches ?? 0).toBeGreaterThan(before);
      expect(wrapper.q('[data-test="message-panel-session-c1"]')).not.toBeNull();
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('comments section reuses a clean discussion list', async () => {
    const restore = installChatStores();
    const { wrapper } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      wrapper.click('[data-test="message-panel-section-comments"]');
      await flushPromises();
      await flushPromises();
      const afterFirst = restore.counts?.discussionSearches ?? 0;
      expect(afterFirst).toBeGreaterThan(0);
      wrapper.click('[data-test="message-panel-section-chats"]');
      await flushPromises();
      wrapper.click('[data-test="message-panel-section-comments"]');
      await flushPromises();
      await flushPromises();
      expect(restore.counts?.discussionSearches ?? 0).toBe(afterFirst);
      expect(wrapper.q('[data-test="message-panel-comment-partner.Partner-p1"]')).not.toBeNull();
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('mark all read still reloads sessions and discussions', async () => {
    const restore = installChatStores();
    const { wrapper } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      await flushPromises();
      const sessionsBefore = restore.counts?.memberListSearches ?? 0;
      const discussionsBefore = restore.counts?.discussionSearches ?? 0;
      await wrapper.setupState().markAllRead();
      await flushPromises();
      expect(restore.counts?.memberListSearches ?? 0).toBeGreaterThan(sessionsBefore);
      expect(restore.counts?.discussionSearches ?? 0).toBeGreaterThan(discussionsBefore);
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('inbox tips update the unread badge while the panel is closed', async () => {
    const restore = installChatStores();
    const { wrapper, inboxTip } = await mountPanel();
    try {
      await flushPromises();
      restore.messages?.push({
        Id: 'msg-new',
        Body: 'later',
        AuthorUid: 'u2',
        CreatedAt: '2026-01-03T00:00:00Z',
        Type: 'comment',
      });
      await inboxTip()?.();
      await flushPromises();
      await flushPromises();
      expect(wrapper.setupState().open).toBe(false);
      const preview = (wrapper.setupState().sessions || []).map((row: { lastMessagePreview?: string }) => row.lastMessagePreview);
      expect(preview.join('|')).toContain('later');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('overlapping inbox refreshes, stream recovery, and comment reopen stay current', async () => {
    const control = { paused: false, release: undefined as undefined | (() => void), waiters: [] as Array<() => void> };
    const restore = installChatStores({ sessionListRefreshControl: control });
    const { wrapper, inboxTip, inboxLost, inboxReady } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      await flushPromises();
      wrapper.setupState().open = true;
      await flushPromises();
      await new Promise(resolve => setTimeout(resolve, 35_000));
      expect(wrapper.setupState().open).toBe(true);
      control.paused = true;
      const first = inboxTip()?.();
      await flushPromises();
      const second = inboxTip()?.();
      control.paused = false;
      restore.releasePendingMemberSearch?.();
      await first;
      await second;
      await flushPromises();
      await flushPromises();
      restore.releasePendingMemberSearch?.();
      await flushPromises();
      await flushPromises();

      await flushPromises();
      await new Promise(resolve => setTimeout(resolve, 30));
      await wrapper.setupState().selectSession('c1');
      await flushPromises();
      expect(wrapper.setupState().selectedChannelId).toBe('c1');
      wrapper.setupState().open = true;
      await flushPromises();
      if (typeof wrapper.setupState().refreshInboxLists === 'function') {
        await wrapper.setupState().refreshInboxLists(true);
      }
      await inboxTip()?.();
      await flushPromises();
      await flushPromises();
      await new Promise(resolve => setTimeout(resolve, 30));
      await flushPromises();

      inboxReady()?.();
      await flushPromises();
      await flushPromises();

      wrapper.setupState().clearSelectedSession();
      await flushPromises();
      wrapper.click('[data-test="message-panel-section-comments"]');
      await flushPromises();
      inboxLost()?.();
      wrapper.setupState().panelSection = 'comments';
      wrapper.setupState().open = false;
      await flushPromises();
      const before = restore.counts?.discussionSearches ?? 0;
      wrapper.setupState().open = true;
      await flushPromises();
      await flushPromises();
      expect(restore.counts?.discussionSearches ?? 0).toBeGreaterThan(before);

      inboxLost()?.();
      wrapper.click('[data-test="message-panel-section-chats"]');
      await flushPromises();
      wrapper.click('[data-test="message-panel-section-comments"]');
      await flushPromises();
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-comments-list"]')).not.toBeNull();
    } finally {
      control.paused = false;
      restore.releasePendingMemberSearch?.();
      wrapper.unmount();
      restore();
    }
  });

  test('section keys, mark-read failures, and record links use the current discussion', async () => {
    const restore = installChatStores({ failMemberUpdate: true, markSeenResult: false });
    const { wrapper } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      const state = wrapper.setupState();
      state.onSectionKeydown({ key: 'Enter', preventDefault() {} });
      state.panelSection = 'missing';
      state.onSectionKeydown({ key: 'ArrowDown', preventDefault() {} });
      state.panelSection = 'chats';
      state.onSectionKeydown({ key: 'ArrowDown', preventDefault() {} });
      expect(state.panelSection).toBe('channels');
      state.onSectionKeydown({ key: 'ArrowDown', preventDefault() {} });
      await flushPromises();
      expect(state.panelSection).toBe('comments');
      expect(wrapper.q('#message-panel-section-tab-comments')?.getAttribute('tabindex')).toBe('0');
      expect(wrapper.q('#message-panel-section-tab-chats')?.getAttribute('tabindex')).toBe('-1');
      state.onSectionKeydown({ key: 'ArrowDown', preventDefault() {} });
      expect(state.panelSection).toBe('chats');
      state.panelSection = 'chats';
      await flushPromises();
      state.onSectionKeydown({
        key: 'ArrowDown',
        preventDefault() {},
        target: { id: 'message-panel-section-tab-channels', closest() { return this; } },
      });
      expect(state.panelSection).toBe('comments');
      state.onSectionKeydown({
        key: 'ArrowDown',
        preventDefault() {},
        target: { id: 'message-panel-section-tab-comments' },
      });
      expect(state.panelSection).toBe('chats');
      state.onSectionKeydown({
        key: 'ArrowUp',
        preventDefault() {},
        target: { id: 'message-panel-section-tab-chats' },
      });
      expect(state.panelSection).toBe('comments');
      state.onSectionKeydown({ key: 'ArrowUp', preventDefault() {} });
      await flushPromises();
      expect(state.panelSection).toBe('channels');

      await state.markSessionRead({
        unread: true,
        lastMessageId: 'msg1',
        memberId: 'm1',
        channelId: 'c1',
      });
      expect(String(state.error || '')).toContain('mark-session-failed');

      const unread = (state.discussions || []).find((row: { ResId?: string }) => row.ResId === 'p1');
      if (unread) {
        unread.Unread = true;
        await state.markDiscussionRead(unread);
        await flushPromises();
      }
    } finally {
      wrapper.unmount();
      restore();
    }

    const restoreThrow = installChatStores({ failMarkSeen: true });
    const { wrapper: thrown } = await mountPanel();
    try {
      const state = thrown.setupState();
      await state.markDiscussionRead({
        Unread: true,
        LastMessageId: 'dm2',
        Model: 'partner.Partner',
        ResId: 'p1',
      });
      expect(String(state.error || '')).toContain('mark-seen-failed');
    } finally {
      thrown.unmount();
      restoreThrow();
    }

    const restoreString = installChatStores({ failMemberUpdateValue: 'mark-session-string' });
    const { wrapper: stringFail } = await mountPanel();
    try {
      const state = stringFail.setupState();
      await state.markSessionRead({
        unread: true,
        lastMessageId: 'msg1',
        memberId: 'm1',
        channelId: 'c1',
      });
      expect(String(state.error || '')).toContain('mark-session-string');
      await state.markDiscussionRead({
        Unread: true,
        LastMessageId: 'dm2',
        Model: 'partner.Partner',
        ResId: 'p1',
      });
    } finally {
      stringFail.unmount();
      restoreString();
    }
  });

  test('discussion record links resolve through the model route', async () => {
    const VueRouter = await import('vue-router');
    const routes = [
      {
        path: '/partners/:id',
        name: 'PartnerDetail',
        meta: { model: 'partner.Partner', pageKind: 'record' },
        children: [],
        components: {},
        instances: {},
      },
    ];
    const { router } = (VueRouter as any).createFeStubRouter({
      route: { path: '/form', fullPath: '/form' },
      router: {
        getRoutes: () => routes,
        resolve: (to: unknown) => {
          if (typeof to === 'string') return { href: to };
          const params = (to as { params?: { id?: string } } | null)?.params;
          return { href: `/partners/${params?.id || ''}` };
        },
        push: async () => undefined,
      },
    });
    router.getRoutes = () => routes;
    let pushed: unknown;
    router.resolve = (to: unknown) => {
      if (typeof to === 'string') return { href: to };
      const params = (to as { params?: { id?: string } } | null)?.params;
      const recordId = String(params?.id || '');
      return { href: recordId ? `/partners/${recordId}` : '/partners/p1' };
    };
    router.push = async (to: unknown) => {
      pushed = to;
    };
    const restore = installChatStores();
    const pinia = createPinia();
    setActivePinia(pinia);
    const auth = useAuthStore();
    auth.tokens = {
      accessToken: 'tok',
      refreshToken: 'ref',
      expiresAt: Date.now() + 60_000,
      refreshExpiresAt: Date.now() + 120_000,
    } as any;
    auth.currentUser = { Id: 'u1', Username: 'admin', Name: 'Admin' } as any;
    auth.identity = { userId: 'u1', metadata: { activeCompanyId: 'cmp_a' } } as any;
    const wrapper = mountApp(ChoyMessagePanel as any, {
      plugins: [pinia, router as any],
      provide: {
        [CollaborationCapsKey]: capsChat,
        [UseCommentsThreadTipsKey]: () => undefined,
        [UseMessagePanelInboxTipsKey]: () => ({ activate() {}, deactivate() {} }),
      },
    });
    await flushPromises();
    await flushPromises();
    try {
      const state = wrapper.setupState();
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      wrapper.click('[data-test="message-panel-section-comments"]');
      await flushPromises();
      await flushPromises();
      const href = state.discussionHref({ Model: 'partner.Partner', ResId: 'p1' });
      if (!String(href).includes('partner')) throw new Error(`href=${href}`);
      expect(String(href)).toBe('/partners/p1');
      expect(String(state.discussionHref({ Model: 'partner.Partner', ResId: 'p2' }))).toBe('/partners/p2');
      state.openDiscussionRecord(
        { Model: 'partner.Partner', ResId: 'p1' },
        { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }
      );
      await flushPromises();
      expect(pushed).toEqual('/partners/p1');
      state.open = true;
      state.openDiscussionRecord(
        { Model: 'partner.Partner', ResId: 'p2' },
        { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }
      );
      await flushPromises();
      expect(pushed).toEqual('/partners/p2');
      await state.openDiscussion({
        Id: 'f1',
        Model: 'partner.Partner',
        ResId: 'p1',
        Label: 'Acme Partner',
        LastSeenMessageId: null,
        LastMessageId: 'dm2',
        LastMessagePreview: '',
        LastMessageAt: null,
        LastMessageOwn: false,
        Unread: false,
      });
      await flushPromises();
      state.open = true;
      state.onOpenDiscussionRecord({
        defaultPrevented: false,
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        preventDefault() {},
      });
      expect(pushed).toEqual('/partners/p1');
      router.resolve = () => {
        throw new Error('resolve-failed');
      };
      expect(state.discussionHref({ Model: 'partner.Partner', ResId: 'p1' })).toBe('/partners/p1');
      router.resolve = () => ({ href: '' });
      expect(state.discussionHref({ Model: 'partner.Partner', ResId: 'p1' })).toBe('');
      router.resolve = undefined;
      expect(state.discussionHref({ Model: 'partner.Partner', ResId: 'p1' })).toBe('/partners/p1');
      router.getRoutes = () => {
        throw new Error('routes-failed');
      };
      expect(state.discussionHref({ Model: 'partner.Partner', ResId: 'p1' })).toBe('');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('signing in after mount loads the inbox', async () => {
    const restore = installChatStores();
    const pinia = createPinia();
    setActivePinia(pinia);
    const auth = useAuthStore();
    auth.tokens = null as any;
    auth.currentUser = null as any;
    const wrapper = mountApp(ChoyMessagePanel as any, {
      plugins: [pinia],
      provide: {
        [CollaborationCapsKey]: capsChat,
        [UseCommentsThreadTipsKey]: () => undefined,
        [UseMessagePanelInboxTipsKey]: () => ({ activate() {}, deactivate() {} }),
      },
    });
    await flushPromises();
    const sessionsBefore = restore.counts?.memberListSearches ?? 0;
    const discussionsBefore = restore.counts?.discussionSearches ?? 0;
    try {
      auth.tokens = {
        accessToken: 'tok',
        refreshToken: 'ref',
        expiresAt: Date.now() + 60_000,
        refreshExpiresAt: Date.now() + 120_000,
      } as any;
      auth.currentUser = { Id: 'u1', Username: 'admin', Name: 'Admin' } as any;
      auth.identity = { userId: 'u1', metadata: { activeCompanyId: 'cmp_a' } } as any;
      await flushPromises();
      await flushPromises();
      expect(wrapper.setupState().isAuthenticated).toBe(true);
      expect(restore.counts?.memberListSearches ?? 0).toBeGreaterThan(sessionsBefore);
      expect(restore.counts?.discussionSearches ?? 0).toBeGreaterThan(discussionsBefore);
      expect((wrapper.setupState().sessions || []).length).toBeGreaterThan(0);
      expect((wrapper.setupState().discussions || []).some((row: { ResId?: string }) => row.ResId === 'p1')).toBe(true);
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('signed-in mount hydrates the inbox once per user and company scope', async () => {
    const restore = installChatStores();
    const { wrapper, auth } = await mountPanel();
    try {
      await flushPromises();
      await flushPromises();
      expect(restore.counts?.memberListSearches ?? 0).toBe(1);
      expect(restore.counts?.discussionSearches ?? 0).toBe(1);

      auth.identity = {
        userId: 'u1',
        metadata: { activeCompanyId: 'cmp_b', enabledCompanyIds: ['cmp_b'] },
      } as any;
      await flushPromises();
      await flushPromises();
      expect(restore.counts?.memberListSearches ?? 0).toBe(2);
      expect(restore.counts?.discussionSearches ?? 0).toBe(2);
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('author chat clears a discussion even when that peer channel is already selected', async () => {
    const restore = installChatStores();
    const { wrapper } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      const state = wrapper.setupState();
      await state.selectSession('c1');
      await flushPromises();
      expect(state.selectedChannelId).toBe('c1');
      await state.openDiscussion({
        Id: 'f1',
        Model: 'partner.Partner',
        ResId: 'p1',
        Label: 'Acme Partner',
        LastSeenMessageId: null,
        LastMessageId: 'dm2',
        LastMessagePreview: '',
        LastMessageAt: null,
        LastMessageOwn: false,
        Unread: true,
      });
      await flushPromises();
      expect(state.selectedDiscussion?.ResId).toBe('p1');
      await state.openPeerChannel('u2');
      await flushPromises();
      expect(state.selectedChannelId).toBe('c1');
      expect(state.selectedDiscussion).toBeNull();
      await state.openPeoplePicker();
      await flushPromises();
      state.clearSelectedSession();
      await flushPromises();
      const sectionTabpanel =
        wrapper.q('#message-panel-section-body-open') ??
        wrapper.q('#message-panel-section-body-sessions') ??
        wrapper.q('#message-panel-section-body-comments');
      expect(sectionTabpanel?.getAttribute('role')).toBe('tabpanel');
      state.panelSection = 'chats';
      state.onSectionKeydown({ key: 'ArrowDown', preventDefault() {} });
      await flushPromises();
      expect(state.panelSection).toBe('channels');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('sign-out drops a queued inbox refresh and partial mark-all still continues', async () => {
    const control = { paused: false, release: undefined as undefined | (() => void), waiters: [] as Array<() => void> };
    const restore = installChatStores({ sessionListRefreshControl: control });
    const { wrapper, auth, inboxTip } = await mountPanel();
    try {
      wrapper.click('[data-test="message-panel-trigger"]');
      await flushPromises();
      control.paused = true;
      const first = inboxTip()?.();
      await flushPromises();
      void inboxTip()?.();
      auth.tokens = null as any;
      auth.currentUser = null as any;
      await flushPromises();
      await flushPromises();
      control.paused = false;
      restore.releasePendingMemberSearch?.();
      await first;
      await flushPromises();
      await flushPromises();
      const state = wrapper.setupState();
      expect(state.isAuthenticated).toBe(false);
      expect((state.discussions || []).length).toBe(0);
      await state.refreshInboxLists(true);
      expect((state.discussions || []).length).toBe(0);
    } finally {
      control.paused = false;
      restore.releasePendingMemberSearch?.();
      wrapper.unmount();
      restore();
    }

    const restoreFollower = installChatStores({ failFollowerMarkAll: true });
    const { wrapper: followerPanel } = await mountPanel();
    try {
      await followerPanel.setupState().markAllRead();
      expect(String(followerPanel.setupState().error || '')).toContain('mark-all-seen-failed');
      expect(restoreFollower.marks?.member ?? 0).toBeGreaterThan(0);
      expect(restoreFollower.marks?.notifications ?? 0).toBeGreaterThan(0);
    } finally {
      followerPanel.unmount();
      restoreFollower();
    }

    const restoreMember = installChatStores({ failMemberMarkAll: true });
    const { wrapper: memberPanel } = await mountPanel();
    try {
      await memberPanel.setupState().markAllRead();
      expect(String(memberPanel.setupState().error || '')).toContain('member-mark-all-failed');
    } finally {
      memberPanel.unmount();
      restoreMember();
    }
  });

  test('channel onLoadOlderMessages preserves scroll after prepend', async () => {
    const restore = installChatStores();
    // Grow channel history past one page.
    for (let i = 0; i < THREAD_PAGE_LIMIT + 3; i++) {
      restore.messages!.push({
        Id: `hist${i}`,
        Body: `h-${i}`,
        AuthorUid: 'u2',
        CreatedAt: `2026-02-01T00:${String(i).padStart(2, '0')}:00Z`,
        Type: 'comment',
      });
    }
    const { wrapper } = await mountPanel();
    try {
      await flushPromises();
      const state = wrapper.setupState();
      await state.selectSession('c1');
      await flushPromises();
      expect(state.hasOlder).toBe(true);
      const listEl = wrapper.el.querySelector('[data-test="message-panel-message-list"]') as HTMLElement | null;
      if (listEl) {
        Object.defineProperty(listEl, 'scrollHeight', { configurable: true, value: 400 });
        Object.defineProperty(listEl, 'scrollTop', { configurable: true, writable: true, value: 120 });
      }
      await state.onLoadOlderMessages();
      await flushPromises();
      expect(state.messages?.length || 0).toBeGreaterThan(THREAD_PAGE_LIMIT);
      if (listEl) {
        expect(listEl.scrollTop).toBeGreaterThanOrEqual(120);
      }
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('discussion load-older prepends history and keeps pagination errors separate', async () => {
    const restore = installChatStores({ longDiscussion: true });
    const { wrapper } = await mountPanel();
    try {
      await flushPromises();
      const state = wrapper.setupState();
      await state.openDiscussion({
        Model: 'partner.Partner',
        ResId: 'p1',
        Label: 'Acme Partner',
        LastMessageId: `dm${THREAD_PAGE_LIMIT + 4}`,
        Unread: false,
      });
      await flushPromises();
      expect(state.discussionMessages?.length).toBe(THREAD_PAGE_LIMIT);
      expect(state.discussionHasOlder).toBe(true);
      expect(wrapper.q('[data-test="chat-comment-load-older-btn"]')).not.toBeNull();

      await state.loadOlderDiscussionMessages();
      await flushPromises();
      expect(state.discussionMessages?.length).toBe(THREAD_PAGE_LIMIT + 5);
      expect(state.discussionHasOlder).toBe(false);
      expect(state.discussionLoadMoreError).toBe('');
    } finally {
      wrapper.unmount();
      restore();
    }

    const restoreFail = installChatStores({ longDiscussion: true, failDiscussionLoadOlder: true });
    const { wrapper: failPanel } = await mountPanel();
    try {
      await flushPromises();
      const state = failPanel.setupState();
      await state.openDiscussion({
        Model: 'partner.Partner',
        ResId: 'p1',
        Label: 'Acme Partner',
        LastMessageId: `dm${THREAD_PAGE_LIMIT + 4}`,
        Unread: false,
      });
      await flushPromises();
      const beforeCount = state.discussionMessages?.length ?? 0;
      await state.loadOlderDiscussionMessages();
      await flushPromises();
      expect(state.discussionLoadMoreError).toContain('discussion-older-failed');
      expect(state.discussionMessages?.length).toBe(beforeCount);
      expect(state.discussionHasOlder).toBe(true);
      expect(failPanel.q('[data-test="chat-comment-load-older-error"]')?.textContent || '').toContain(
        'discussion-older-failed',
      );

      // Early exits: no-op when already loading / no older / missing cursor / capped window.
      state.discussionHasOlder = false;
      await state.loadOlderDiscussionMessages();
      state.discussionHasOlder = true;
      state.discussionLoadingOlder = true;
      await state.loadOlderDiscussionMessages();
      state.discussionLoadingOlder = false;
      state.discussionMessages = Array.from({ length: 200 }, (_, i) => ({
        Id: `cap${i}`,
        Body: 'x',
        AuthorUid: 'u1',
        CreatedAt: `2026-08-01T00:00:${String(i % 60).padStart(2, '0')}Z`,
      }));
      await state.loadOlderDiscussionMessages();
      expect(state.discussionHasOlder).toBe(false);
      state.discussionHasOlder = true;
      state.discussionMessages = [{ Id: 'broken', Body: 'x', AuthorUid: 'u1' }];
      await state.loadOlderDiscussionMessages();
      expect(state.discussionHasOlder).toBe(false);
    } finally {
      failPanel.unmount();
      restoreFail();
    }
  });

  test('channels create + thread invite/leave/kick for owner', async () => {
    const restore = installChatStores();
    const { wrapper } = await mountPanel();
    try {
      await flushPromises();
      const state = wrapper.setupState();
      state.open = true;
      await flushPromises();
      state.panelSection = 'channels';
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-create-channel"]')).not.toBeNull();
      await state.openCreateChannel();
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-create-form"]')).not.toBeNull();
      state.createChannelName = 'Launch';
      state.createChannelType = 'group';
      state.createMemberIds = ['u2'];
      await state.onSubmitCreateChannel();
      await flushPromises();
      expect(restore.lifecycle?.create).toBe(1);
      expect(state.selectedChannelId).toBe('c-new-group');
      expect(wrapper.q('[data-test="message-panel-thread-type"]')?.textContent || '').toContain('Group');
      expect(wrapper.q('[data-test="message-panel-thread-invite"]')).not.toBeNull();
      expect(wrapper.q('[data-test="message-panel-thread-members"]')).not.toBeNull();

      await state.openInvitePanel();
      await flushPromises();
      state.inviteMemberIds = ['u2'];
      // u2 already invited at create; still exercises Invite RPC path with a fresh id.
      state.inviteMemberIds = ['u1']; // filtered/self may fail — use a third user via peers
      // Peers only have u1/u2 in fixture; invite u2 again is ok for store.
      state.inviteMemberIds = ['u2'];
      await state.onSubmitInvite();
      await flushPromises();
      expect(restore.lifecycle?.invite).toBe(1);

      await state.toggleMembersPanel();
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-member-row-u1"]')).not.toBeNull();
      expect(wrapper.q('[data-test="message-panel-member-role-u1"]')?.textContent || '').toMatch(/owner/i);
      expect(wrapper.q('[data-test="message-panel-member-role-u2"]')?.textContent || '').toMatch(/member/i);
      expect(wrapper.q('[data-test="message-panel-kick-u1"]')).toBeNull();
      expect(wrapper.q('[data-test="message-panel-kick-u2"]')).not.toBeNull();
      await state.onKickMember('u2');
      await flushPromises();
      expect(restore.lifecycle?.kick).toBe(1);
      expect(restore.lifecycle?.lastKick).toEqual({ ChannelId: 'c-new-group', UserId: 'u2' });

      await state.onLeaveChannel();
      await flushPromises();
      expect(restore.lifecycle?.leave).toBe(1);
      expect(state.selectedChannelId).toBe('');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('thread header shows members for member role; hides kick; hides lifecycle for chat', async () => {
    const restore = installChatStores();
    // Demote Ops membership to member before mount refresh.
    const g = globalThis as any;
    const memberStore = g.__choysumFeCreateModelStore('message.ChannelMember');
    const rows = await memberStore.Search({ And: [['UserId', '=', 'u1']] });
    const mine = rows.find((row: any) => row.ChannelId === 'c2');
    if (mine) mine.Role = 'member';

    const { wrapper } = await mountPanel();
    try {
      await flushPromises();
      const state = wrapper.setupState();
      state.open = true;
      await flushPromises();
      state.panelSection = 'channels';
      await state.selectSession('c2');
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-thread-invite"]')).not.toBeNull();
      expect(wrapper.q('[data-test="message-panel-thread-members"]')).not.toBeNull();
      await state.toggleMembersPanel();
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-members-panel"]')).not.toBeNull();
      expect(wrapper.q('[data-test="message-panel-member-row-u1"]')).not.toBeNull();
      expect(wrapper.q('[data-test="message-panel-member-role-u1"]')?.textContent || '').toMatch(/member/i);
      expect(wrapper.q('[data-test="message-panel-kick-u1"]')).toBeNull();
      expect(wrapper.q('[data-test="message-panel-kick-u2"]')).toBeNull();

      await state.selectSession('c1');
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-thread-invite"]')).toBeNull();
      expect(wrapper.q('[data-test="message-panel-thread-leave"]')).toBeNull();
      expect(wrapper.q('[data-test="message-panel-thread-type"]')?.textContent || '').toContain('Direct');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('lifecycle UI covers toggles, escape, section switch, and members errors', async () => {
    const restore = installChatStores();
    const { wrapper } = await mountPanel();
    try {
      await flushPromises();
      const state = wrapper.setupState();
      state.open = true;
      await flushPromises();

      state.onSelectPanelSection('channels');
      await state.openCreateChannel();
      await flushPromises();
      expect(state.showCreateChannel).toBe(true);
      state.toggleCreateMember('u2');
      expect(state.createMemberIds).toEqual(['u2']);
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-create-selected-u2"]')).not.toBeNull();
      expect(state.selectedPeerLabel('u2')).toBeTruthy();
      expect(state.selectedPeerLabel('missing-user')).toBe('missing-user');
      state.toggleCreateMember('u2');
      expect(state.createMemberIds).toEqual([]);
      state.toggleCreateMember('  ');
      expect(state.createMemberIds).toEqual([]);
      const escapeEvent = {
        key: 'Escape',
        preventDefault() {},
        stopPropagation() {},
      };
      state.onPanelKeydown(escapeEvent);
      expect(state.showCreateChannel).toBe(false);

      await state.openCreateChannel();
      state.onSelectPanelSection('chats');
      expect(state.showCreateChannel).toBe(false);
      state.onSelectPanelSection('channels');

      await state.selectSession('c2');
      await flushPromises();
      await state.openInvitePanel();
      await flushPromises();
      state.onInviteQueryInput('bob');
      await flushPromises();
      // Flush the debounced peer search timer.
      await new Promise(resolve => setTimeout(resolve, 250));
      await flushPromises();
      state.toggleInviteMember('u2');
      expect(state.inviteMemberIds).toEqual(['u2']);
      await flushPromises();
      expect(wrapper.q('[data-test="message-panel-invite-selected-u2"]')).not.toBeNull();
      state.toggleInviteMember('u2');
      expect(state.inviteMemberIds).toEqual([]);
      state.toggleInviteMember('');
      expect(state.inviteMemberIds).toEqual([]);
      state.onPanelKeydown(escapeEvent);
      expect(state.showInvitePanel).toBe(false);

      await state.toggleMembersPanel();
      await flushPromises();
      expect(state.showMembersPanel).toBe(true);
      await state.toggleMembersPanel();
      expect(state.showMembersPanel).toBe(false);

      // Members load failure surfaces composer error.
      const g = globalThis as any;
      const memberStore = g.__choysumFeCreateModelStore('message.ChannelMember');
      const originalList = memberStore.ListChannelMembers?.bind(memberStore);
      memberStore.ListChannelMembers = async () => {
        throw new Error('members-boom');
      };
      await state.toggleMembersPanel();
      await flushPromises();
      expect(state.membersLoadError).toContain('members-boom');
      expect(state.channelMembers).toEqual([]);
      expect(wrapper.q('[data-test="message-panel-members-error"]')?.textContent || '').toContain('members-boom');
      if (originalList) memberStore.ListChannelMembers = originalList;
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('members panel shows loading state then empty roster copy', async () => {
    const restore = installChatStores();
    const { wrapper } = await mountPanel();
    try {
      await flushPromises();
      const state = wrapper.setupState();
      state.open = true;
      await flushPromises();
      state.panelSection = 'channels';
      await state.selectSession('c2');
      await flushPromises();
      const g = globalThis as any;
      const memberStore = g.__choysumFeCreateModelStore('message.ChannelMember');
      const originalList = memberStore.ListChannelMembers?.bind(memberStore);
      let releaseList: (rows: unknown[]) => void = () => undefined;
      try {
        memberStore.ListChannelMembers = async () =>
          new Promise(resolve => {
            releaseList = resolve;
          });
        const pending = state.toggleMembersPanel();
        await flushPromises();
        expect(state.loadingChannelMembers).toBe(true);
        expect(wrapper.q('[data-test="message-panel-members-panel"]')).not.toBeNull();
        releaseList([]);
        await pending;
        await flushPromises();
        expect(state.loadingChannelMembers).toBe(false);
        expect(state.channelMembers).toEqual([]);
        expect(wrapper.q('[data-test="message-panel-members-error"]')).toBeNull();
        const panelText = wrapper.q('[data-test="message-panel-members-panel"]')?.textContent || '';
        expect(panelText).toMatch(/No members/i);
      } finally {
        if (originalList) memberStore.ListChannelMembers = originalList;
      }
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('section tab aria-controls and session tabpanel labels track section bodies', async () => {
    const restore = installChatStores();
    const caps = reactive({ ...capsChat });
    const pinia = createPinia();
    setActivePinia(pinia);
    const auth = useAuthStore();
    auth.tokens = {
      accessToken: 'tok',
      refreshToken: 'ref',
      expiresAt: Date.now() + 60_000,
      refreshExpiresAt: Date.now() + 120_000,
    } as any;
    auth.currentUser = { Id: 'u1', Username: 'admin', Name: 'Admin' } as any;
    auth.identity = { userId: 'u1', metadata: { activeCompanyId: 'cmp_a' } } as any;
    const wrapper = mountApp(ChoyMessagePanel as any, {
      plugins: [pinia],
      provide: {
        [CollaborationCapsKey]: caps,
        [UseCommentsThreadTipsKey]: () => undefined,
        [UseMessagePanelInboxTipsKey]: () => ({ activate() {}, deactivate() {} }),
      },
    });
    try {
      await flushPromises();
      const state = wrapper.setupState();
      state.open = true;
      await flushPromises();
      expect(wrapper.q('#message-panel-section-tab-chats')?.getAttribute('aria-controls')).toBe(
        'message-panel-section-body-sessions'
      );
      state.panelSection = 'channels';
      await state.openCreateChannel();
      await flushPromises();
      expect(wrapper.q('#message-panel-section-tab-channels')?.getAttribute('aria-controls')).toBe(
        'message-panel-section-body-create'
      );
      state.panelSection = 'chats';
      await state.openPeoplePicker();
      await flushPromises();
      expect(wrapper.q('#message-panel-section-tab-chats')?.getAttribute('aria-controls')).toBe(
        'message-panel-section-body-open'
      );
      state.closePeoplePicker();
      state.panelSection = 'comments';
      await flushPromises();
      expect(wrapper.q('#message-panel-section-tab-comments')?.getAttribute('aria-controls')).toBe(
        'message-panel-section-body-comments'
      );
      state.panelSection = 'chats';
      state.closeCreateChannel();
      await flushPromises();
      const listPanel = wrapper.q('#message-panel-section-body-sessions');
      expect(listPanel?.getAttribute('aria-labelledby')).toBe('message-panel-section-tab-chats');
      caps.channels = false;
      await flushPromises();
      expect(listPanel?.getAttribute('aria-labelledby')).toBe('message-panel-section-tab-comments');
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('reconnect fallback drops the inbox when the auth store has no live session', async () => {
    const restore = installChatStores();
    const pinia = createPinia();
    setActivePinia(pinia);
    const auth = useAuthStore();
    auth.tokens = {
      accessToken: 'tok',
      refreshToken: 'ref',
      expiresAt: Date.now() + 60_000,
      refreshExpiresAt: Date.now() + 120_000,
    } as any;
    auth.currentUser = { Id: 'u1', Username: 'admin', Name: 'Admin' } as any;
    auth.identity = { userId: 'u1', metadata: { activeCompanyId: 'cmp_a' } } as any;
    let inboxFallback: (() => void | Promise<void>) | undefined;
    const wrapper = mountApp(ChoyMessagePanel as any, {
      plugins: [pinia],
      provide: {
        [CollaborationCapsKey]: capsChat,
        [UseCommentsThreadTipsKey]: () => undefined,
        [UseMessagePanelInboxTipsKey]: (handlers: { onFallback?: () => void | Promise<void> }) => {
          inboxFallback = handlers.onFallback;
          return { activate() {}, deactivate() {} };
        },
      },
    });
    try {
      await flushPromises();
      await flushPromises();
      (auth as any).revalidateSession = undefined;
      auth.tokens = null as any;
      const searchesBefore = restore.counts?.memberListSearches ?? 0;
      expect(typeof inboxFallback).toBe('function');
      await inboxFallback?.();
      await flushPromises();
      expect(restore.counts?.memberListSearches ?? 0).toBe(searchesBefore);
      expect(wrapper.setupState().isAuthenticated).toBe(false);
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('reconnect fallback skips inbox Search after the panel deactivates', async () => {
    const restore = installChatStores();
    const pinia = createPinia();
    setActivePinia(pinia);
    const auth = useAuthStore();
    auth.tokens = {
      accessToken: 'tok',
      refreshToken: 'ref',
      expiresAt: Date.now() + 60_000,
      refreshExpiresAt: Date.now() + 120_000,
    } as any;
    auth.currentUser = { Id: 'u1', Username: 'admin', Name: 'Admin' } as any;
    auth.identity = { userId: 'u1', metadata: { activeCompanyId: 'cmp_a' } } as any;
    let releaseRevalidate: ((ok: boolean) => void) | undefined;
    (auth as any).revalidateSession = () =>
      new Promise<boolean>(resolve => {
        releaseRevalidate = resolve;
      });
    let inboxFallback: (() => void | Promise<void>) | undefined;
    let tipsActive = true;
    const wrapper = mountApp(ChoyMessagePanel as any, {
      plugins: [pinia],
      provide: {
        [CollaborationCapsKey]: capsChat,
        [UseCommentsThreadTipsKey]: () => undefined,
        [UseMessagePanelInboxTipsKey]: (handlers: { onFallback?: () => void | Promise<void> }) => {
          inboxFallback = handlers.onFallback;
          return {
            activate() {
              tipsActive = true;
            },
            deactivate() {
              tipsActive = false;
            },
            isActive: () => tipsActive,
          };
        },
      },
    });
    try {
      await flushPromises();
      await flushPromises();
      const searchesBefore = restore.counts?.memberListSearches ?? 0;
      expect(typeof inboxFallback).toBe('function');
      const pending = inboxFallback?.();
      await flushPromises();
      wrapper.unmount();
      releaseRevalidate?.(true);
      await pending;
      await flushPromises();
      expect(restore.counts?.memberListSearches ?? 0).toBe(searchesBefore);
    } finally {
      releaseRevalidate?.(true);
      restore();
    }
  });

  test('reconnect fallback keeps a newer login when a stale revalidate fails', async () => {
    const restore = installChatStores();
    const pinia = createPinia();
    setActivePinia(pinia);
    const auth = useAuthStore();
    auth.tokens = {
      accessToken: 'tok',
      refreshToken: 'ref',
      expiresAt: Date.now() + 60_000,
      refreshExpiresAt: Date.now() + 120_000,
    } as any;
    auth.currentUser = { Id: 'u1', Username: 'admin', Name: 'Admin' } as any;
    auth.identity = { userId: 'u1', metadata: { activeCompanyId: 'cmp_a' } } as any;
    (auth as any).revalidateSession = async () => false;
    let inboxFallback: (() => void | Promise<void>) | undefined;
    let deactivated = 0;
    const wrapper = mountApp(ChoyMessagePanel as any, {
      plugins: [pinia],
      provide: {
        [CollaborationCapsKey]: capsChat,
        [UseCommentsThreadTipsKey]: () => undefined,
        [UseMessagePanelInboxTipsKey]: (handlers: { onFallback?: () => void | Promise<void> }) => {
          inboxFallback = handlers.onFallback;
          return {
            activate() {},
            deactivate() {
              deactivated += 1;
            },
            isActive: () => true,
          };
        },
      },
    });
    try {
      await flushPromises();
      await flushPromises();
      expect(typeof inboxFallback).toBe('function');
      deactivated = 0;
      await inboxFallback?.();
      await flushPromises();
      expect(deactivated).toBe(0);
      expect(wrapper.setupState().isAuthenticated).toBe(true);
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('reconnect fallback skips inbox Search when the live session is rejected', async () => {
    const restore = installChatStores();
    const pinia = createPinia();
    setActivePinia(pinia);
    const auth = useAuthStore();
    auth.tokens = {
      accessToken: 'tok',
      refreshToken: 'ref',
      expiresAt: Date.now() + 60_000,
      refreshExpiresAt: Date.now() + 120_000,
    } as any;
    auth.currentUser = { Id: 'u1', Username: 'admin', Name: 'Admin' } as any;
    auth.identity = { userId: 'u1', metadata: { activeCompanyId: 'cmp_a' } } as any;
    (auth as any).revalidateSession = async () => {
      auth.tokens = null as any;
      return false;
    };
    let inboxFallback: (() => void | Promise<void>) | undefined;
    const wrapper = mountApp(ChoyMessagePanel as any, {
      plugins: [pinia],
      provide: {
        [CollaborationCapsKey]: capsChat,
        [UseCommentsThreadTipsKey]: () => undefined,
        [UseMessagePanelInboxTipsKey]: (handlers: { onFallback?: () => void | Promise<void> }) => {
          inboxFallback = handlers.onFallback;
          return { activate() {}, deactivate() {} };
        },
      },
    });
    try {
      await flushPromises();
      await flushPromises();
      const searchesBefore = restore.counts?.memberListSearches ?? 0;
      expect(typeof inboxFallback).toBe('function');
      await inboxFallback?.();
      await flushPromises();
      expect(restore.counts?.memberListSearches ?? 0).toBe(searchesBefore);
      expect(wrapper.setupState().isAuthenticated).toBe(false);
    } finally {
      wrapper.unmount();
      restore();
    }
  });

  test('reconnect fallback coalesces overlapping session probes', async () => {
    const restore = installChatStores();
    const pinia = createPinia();
    setActivePinia(pinia);
    const auth = useAuthStore();
    auth.tokens = {
      accessToken: 'tok',
      refreshToken: 'ref',
      expiresAt: Date.now() + 60_000,
      refreshExpiresAt: Date.now() + 120_000,
    } as any;
    auth.currentUser = { Id: 'u1', Username: 'admin', Name: 'Admin' } as any;
    auth.identity = { userId: 'u1', metadata: { activeCompanyId: 'cmp_a' } } as any;
    let releaseRevalidate: ((ok: boolean) => void) | undefined;
    let revalidateCalls = 0;
    (auth as any).revalidateSession = () => {
      revalidateCalls += 1;
      return new Promise<boolean>(resolve => {
        releaseRevalidate = resolve;
      });
    };
    let inboxFallback: (() => void | Promise<void>) | undefined;
    let inboxLost: (() => void) | undefined;
    const wrapper = mountApp(ChoyMessagePanel as any, {
      plugins: [pinia],
      provide: {
        [CollaborationCapsKey]: capsChat,
        [UseCommentsThreadTipsKey]: () => undefined,
        [UseMessagePanelInboxTipsKey]: (handlers: {
          onFallback?: () => void | Promise<void>;
          onStreamLost?: () => void;
        }) => {
          inboxFallback = handlers.onFallback;
          inboxLost = handlers.onStreamLost;
          return {
            activate() {},
            deactivate() {},
            isActive: () => true,
          };
        },
      },
    });
    try {
      await flushPromises();
      await flushPromises();
      const searchesBefore = restore.counts?.memberListSearches ?? 0;
      expect(typeof inboxFallback).toBe('function');
      const first = inboxFallback?.();
      inboxLost?.();
      await flushPromises();
      expect(revalidateCalls).toBe(1);
      releaseRevalidate?.(true);
      await first;
      await flushPromises();
      expect(restore.counts?.memberListSearches ?? 0).toBeGreaterThan(searchesBefore);
    } finally {
      releaseRevalidate?.(true);
      wrapper.unmount();
      restore();
    }
  });
});
