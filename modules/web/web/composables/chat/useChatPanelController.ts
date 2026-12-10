// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, ref, unref, type MaybeRef, type Ref } from 'vue';
import {
  getChatChannelMemberStore,
  getChatChannelStore,
  getChatMessageStore,
  getChatUserStore,
  type ChatChannelRow,
  type ChatMemberRow,
  type ChatMessageRow,
  type ChatStoreDeps,
  type ChatUserRow,
} from './chatStores';
import {
  chatUserLabel,
  humanizeSessionLabel,
  peerIdFromChatPairKey,
  previewChatBody,
} from './chatPanelLabels';
import { toLikePattern } from '@/web/web/query/utils/condition/like';

export const CHANNEL_HOST = 'message.Channel';

const MEMBER_FIELDS = ['Id', 'ChannelId', 'UserId', 'LastSeenMessageId', 'DisplayName'] as const;
const CHANNEL_FIELDS = ['Id', 'Name', 'DisplayName', 'ChannelType', 'ChatPairKey'] as const;
const MESSAGE_FIELDS = ['Id', 'Body', 'AuthorUid', 'CreatedAt', 'Type'] as const;
/** auth.User columns safe for Browse/Search (no synthetic Name; DisplayName is computed). */
const USER_FIELDS = ['Id', 'Username', 'FullName', 'FirstName', 'LastName', 'DisplayName'] as const;
const SESSION_MESSAGE_LIMIT = 80;
const SUGGESTED_PEER_LIMIT = 8;

export type ChatSessionItem = {
  memberId: string;
  channelId: string;
  label: string;
  channelType: string;
  peerUserId: string;
  lastSeenMessageId: string;
  lastMessageId: string;
  lastMessagePreview: string;
  lastMessageAt: string | number | Date | null;
  lastMessageOwn: boolean;
  unread: boolean;
};

export type ChatPeerCandidate = {
  id: string;
  label: string;
  username: string;
  /** True when a chat session with this peer already exists. */
  existingChat: boolean;
};

function asId(value: unknown): string {
  return String(value ?? '').trim();
}

function messageTimeMs(value: unknown): number {
  if (value == null || value === '') return 0;
  const date = value instanceof Date ? value : new Date(String(value));
  const ms = date.getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

function fallbackChannelLabel(channel: ChatChannelRow | undefined, member: ChatMemberRow): string {
  const channelType = asId(channel?.ChannelType) || 'channel';
  // Prefer Name over Channel.DisplayName for chat — DisplayName can briefly mirror the
  // session user when peer membership is not visible to the client yet.
  const raw =
    channelType === 'chat'
      ? asId(channel?.Name) || asId(channel?.DisplayName) || asId(member.DisplayName) || asId(member.ChannelId)
      : asId(channel?.DisplayName) || asId(channel?.Name) || asId(member.DisplayName) || asId(member.ChannelId);
  return humanizeSessionLabel(raw, channelType);
}

function mapPeerRows(
  rows: ChatUserRow[],
  self: string,
  existingPeerIds: Set<string>
): ChatPeerCandidate[] {
  return (Array.isArray(rows) ? rows : [])
    .map(row => {
      const id = asId(row.Id);
      return {
        id,
        username: asId(row.Username),
        label: chatUserLabel(row, id),
        existingChat: existingPeerIds.has(id),
      } satisfies ChatPeerCandidate;
    })
    .filter(row => row.id && (!self || row.id !== self))
    .sort((a, b) => {
      if (a.existingChat !== b.existingChat) return a.existingChat ? -1 : 1;
      return a.label.localeCompare(b.label);
    });
}

function isUnreadLatest(opts: {
  lastMessageId: string;
  lastSeenMessageId: string;
  authorUid: string;
  self: string;
}): boolean {
  const { lastMessageId, lastSeenMessageId, authorUid, self } = opts;
  if (!lastMessageId) return false;
  if (lastSeenMessageId && lastSeenMessageId === lastMessageId) return false;
  if (self && authorUid && authorUid === self) return false;
  return true;
}

export type UseChatPanelControllerOptions = {
  deps?: ChatStoreDeps;
  open: Ref<boolean>;
  /** Signed-in user id — scopes session rows and resolves chat peer titles. */
  selfUserId?: MaybeRef<string>;
};

/**
 * Chat panel data controller: sessions via ChannelMember, thread via Message.*,
 * open-chat via Channel lifecycle RPCs, LastSeen via ChannelMember.UpdateById.
 */
export function useChatPanelController(options: UseChatPanelControllerOptions) {
  const sessions = ref<ChatSessionItem[]>([]);
  const messages = ref<ChatMessageRow[]>([]);
  const authorLabels = ref<Record<string, string>>({});
  const selectedChannelId = ref('');
  const selectedMemberId = ref('');
  const loadingSessions = ref(false);
  const loadingThread = ref(false);
  const posting = ref(false);
  const opening = ref(false);
  const error = ref('');
  const peerQuery = ref('');
  const peerCandidates = ref<ChatPeerCandidate[]>([]);
  /** True when Search hits only the signed-in user (filtered out of candidates). */
  const peerHitSelfOnly = ref(false);
  const searchingPeers = ref(false);
  const showOpenChat = ref(false);
  const panelView = ref<'messages' | 'assistant'>('messages');

  const selectedSession = computed(() =>
    sessions.value.find(item => item.channelId === selectedChannelId.value) ?? null
  );

  const unreadSessionCount = computed(
    () => sessions.value.reduce((n, item) => n + (item.unread ? 1 : 0), 0)
  );

  function selfId(): string {
    return asId(unref(options.selfUserId));
  }

  async function loadUsersById(ids: string[]): Promise<Map<string, ChatUserRow>> {
    const unique = [...new Set(ids.map(asId).filter(Boolean))];
    if (unique.length === 0) return new Map();
    const userStore = getChatUserStore(options.deps);
    const users = await userStore.BrowseMany(unique, [...USER_FIELDS]);
    return new Map(users.map(row => [asId(row.Id), row]));
  }

  async function loadLatestMessagesByChannel(
    channelIds: string[]
  ): Promise<Map<string, ChatMessageRow>> {
    const unique = [...new Set(channelIds.map(asId).filter(Boolean))];
    const out = new Map<string, ChatMessageRow>();
    if (unique.length === 0) return out;
    const messageStore = getChatMessageStore(options.deps);
    await Promise.all(
      unique.map(async channelId => {
        try {
          const rows = await messageStore.SearchByRecord(
            CHANNEL_HOST,
            channelId,
            [...MESSAGE_FIELDS],
            { limit: SESSION_MESSAGE_LIMIT }
          );
          const list = Array.isArray(rows) ? rows : [];
          if (list.length === 0) return;
          out.set(channelId, list[list.length - 1]!);
        } catch {
          // Preview/unread are best-effort; list still renders without them.
        }
      })
    );
    return out;
  }

  async function resolvePeerLabels(
    channels: ChatChannelRow[],
    memberRows: ChatMemberRow[],
    self: string
  ): Promise<Map<string, { peerUserId: string; label: string }>> {
    const out = new Map<string, { peerUserId: string; label: string }>();
    const peerIdsByChannel = new Map<string, string>();

    for (const channel of channels) {
      if (asId(channel.ChannelType) !== 'chat') continue;
      const channelId = asId(channel.Id);
      if (!channelId) continue;
      const fromPair = peerIdFromChatPairKey(channel.ChatPairKey, self);
      if (fromPair && fromPair !== self) {
        peerIdsByChannel.set(channelId, fromPair);
      }
    }

    // Supplement from membership rows when pair key missing (legacy) or RR allows peer rows.
    for (const row of memberRows) {
      const channelId = asId(row.ChannelId);
      const userId = asId(row.UserId);
      if (!channelId || !userId || userId === self) continue;
      if (!peerIdsByChannel.has(channelId)) peerIdsByChannel.set(channelId, userId);
    }

    if (peerIdsByChannel.size === 0 && channels.some(c => asId(c.ChannelType) === 'chat')) {
      try {
        const memberStore = getChatChannelMemberStore(options.deps);
        const chatIds = channels
          .filter(c => asId(c.ChannelType) === 'chat')
          .map(c => asId(c.Id))
          .filter(Boolean);
        if (chatIds.length > 0) {
          const allMembers = await memberStore.Search(
            { And: [['ChannelId', 'in', chatIds]] },
            { fields: [...MEMBER_FIELDS], limit: 500 }
          );
          for (const row of allMembers) {
            const channelId = asId(row.ChannelId);
            const userId = asId(row.UserId);
            if (!channelId || !userId || userId === self) continue;
            if (!peerIdsByChannel.has(channelId)) peerIdsByChannel.set(channelId, userId);
          }
        }
      } catch {
        // Pair-key path remains the primary source of truth.
      }
    }

    const usersById = await loadUsersById([...peerIdsByChannel.values()]);
    for (const [channelId, peerUserId] of peerIdsByChannel) {
      if (!peerUserId || peerUserId === self) continue;
      out.set(channelId, {
        peerUserId,
        label: chatUserLabel(usersById.get(peerUserId), peerUserId),
      });
    }
    return out;
  }

  async function refreshSessions(): Promise<void> {
    loadingSessions.value = true;
    error.value = '';
    try {
      const self = selfId();
      const memberStore = getChatChannelMemberStore(options.deps);
      const channelStore = getChatChannelStore(options.deps);
      const membersRaw = await memberStore.Search(null, {
        fields: [...MEMBER_FIELDS],
        limit: 200,
        orderBy: { field: 'CreatedAt', order: 'desc' },
      });
      // Session list is "my memberships" only (RR may also return peer rows on shared channels).
      const mine = membersRaw.filter(row => {
        const userId = asId(row.UserId);
        if (!self) return true;
        return !userId || userId === self;
      });

      const byChannel = new Map<string, ChatMemberRow>();
      for (const row of mine) {
        const channelId = asId(row.ChannelId);
        if (!channelId || byChannel.has(channelId)) continue;
        byChannel.set(channelId, row);
      }
      const members = [...byChannel.values()];
      const channelIds = members.map(row => asId(row.ChannelId)).filter(Boolean);
      const channels =
        channelIds.length > 0
          ? await channelStore.BrowseMany(channelIds, [...CHANNEL_FIELDS])
          : [];
      const byId = new Map(channels.map(row => [asId(row.Id), row]));
      const peerLabels = await resolvePeerLabels(channels, membersRaw, self);
      const latestByChannel = await loadLatestMessagesByChannel(channelIds);

      const nextSessions = members
        .map(member => {
          const channelId = asId(member.ChannelId);
          const channel = byId.get(channelId);
          const channelType = asId(channel?.ChannelType) || 'channel';
          const peer = peerLabels.get(channelId);
          let label =
            channelType === 'chat' && peer?.label
              ? peer.label
              : fallbackChannelLabel(channel, member);
          // Never title a chat with the signed-in user id/login when peer resolution failed.
          if (channelType === 'chat' && self && (peer?.peerUserId === self || !peer?.peerUserId)) {
            if (!peer?.peerUserId) {
              label = fallbackChannelLabel(channel, member);
            }
          }
          const lastSeenMessageId = asId(member.LastSeenMessageId);
          const latest = latestByChannel.get(channelId);
          const lastMessageId = asId(latest?.Id);
          const authorUid = asId(latest?.AuthorUid);
          const lastMessageOwn = !!(self && authorUid && authorUid === self);
          return {
            memberId: asId(member.Id),
            channelId,
            label,
            channelType,
            peerUserId: peer?.peerUserId && peer.peerUserId !== self ? peer.peerUserId : '',
            lastSeenMessageId,
            lastMessageId,
            lastMessagePreview: previewChatBody(latest?.Body),
            lastMessageAt: latest?.CreatedAt ?? null,
            lastMessageOwn,
            unread: isUnreadLatest({
              lastMessageId,
              lastSeenMessageId,
              authorUid,
              self,
            }),
          } satisfies ChatSessionItem;
        })
        .filter(item => item.memberId && item.channelId);

      nextSessions.sort((a, b) => {
        const delta = messageTimeMs(b.lastMessageAt) - messageTimeMs(a.lastMessageAt);
        if (delta !== 0) return delta;
        return a.label.localeCompare(b.label);
      });
      sessions.value = nextSessions;

      if (
        selectedChannelId.value &&
        !sessions.value.some(item => item.channelId === selectedChannelId.value)
      ) {
        selectedChannelId.value = '';
        selectedMemberId.value = '';
        messages.value = [];
      }
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      sessions.value = [];
    } finally {
      loadingSessions.value = false;
    }
  }

  async function selectSession(channelId: string): Promise<void> {
    const session = sessions.value.find(item => item.channelId === channelId);
    if (!session) return;
    selectedChannelId.value = session.channelId;
    selectedMemberId.value = session.memberId;
    panelView.value = 'messages';
    await refreshThread();
  }

  function clearSelectedSession(): void {
    selectedChannelId.value = '';
    selectedMemberId.value = '';
    messages.value = [];
  }

  async function refreshThread(): Promise<void> {
    const channelId = selectedChannelId.value;
    if (!channelId) {
      messages.value = [];
      authorLabels.value = {};
      return;
    }
    loadingThread.value = true;
    error.value = '';
    try {
      const messageStore = getChatMessageStore(options.deps);
      const rows = await messageStore.SearchByRecord(CHANNEL_HOST, channelId, [...MESSAGE_FIELDS], {
        limit: 100,
      });
      messages.value = Array.isArray(rows) ? rows : [];
      const authorIds = [
        ...new Set(messages.value.map(row => asId(row.AuthorUid)).filter(Boolean)),
      ];
      const usersById = await loadUsersById(authorIds);
      const next: Record<string, string> = {};
      for (const id of authorIds) {
        next[id] = chatUserLabel(usersById.get(id), id);
        const user = usersById.get(id);
        const username = asId(user?.Username);
        if (username) next[username] = chatUserLabel(user, username);
      }
      authorLabels.value = next;
      await markSeenLatest();
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      messages.value = [];
      authorLabels.value = {};
    } finally {
      loadingThread.value = false;
    }
  }

  async function markSeenLatest(): Promise<void> {
    const memberId = selectedMemberId.value;
    if (!memberId || messages.value.length === 0) return;
    const latest = messages.value[messages.value.length - 1];
    const messageId = asId(latest?.Id);
    if (!messageId) return;
    const session = sessions.value.find(item => item.memberId === memberId);
    const authorUid = asId(latest?.AuthorUid);
    const self = selfId();
    if (session && session.lastSeenMessageId === messageId) {
      session.unread = false;
      session.lastMessageId = messageId;
      session.lastMessagePreview = previewChatBody(latest?.Body);
      session.lastMessageAt = latest?.CreatedAt ?? session.lastMessageAt;
      session.lastMessageOwn = !!(self && authorUid && authorUid === self);
      return;
    }
    try {
      const memberStore = getChatChannelMemberStore(options.deps);
      await memberStore.UpdateById(memberId, { LastSeenMessageId: messageId }, ['Id', 'LastSeenMessageId']);
      if (session) {
        session.lastSeenMessageId = messageId;
        session.lastMessageId = messageId;
        session.lastMessagePreview = previewChatBody(latest?.Body);
        session.lastMessageAt = latest?.CreatedAt ?? session.lastMessageAt;
        session.lastMessageOwn = !!(self && authorUid && authorUid === self);
        session.unread = false;
      }
    } catch {
      // Best-effort cursor; posting/reading still works.
    }
  }

  async function postBody(body: string): Promise<void> {
    const channelId = selectedChannelId.value;
    const trimmed = String(body || '').trim();
    if (!channelId || !trimmed) return;
    posting.value = true;
    error.value = '';
    try {
      const messageStore = getChatMessageStore(options.deps);
      await messageStore.Post({
        Model: CHANNEL_HOST,
        ResId: channelId,
        Body: trimmed,
        Type: 'comment',
      });
      await refreshThread();
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      posting.value = false;
    }
  }

  function existingPeerIds(): Set<string> {
    return new Set(
      sessions.value.map(item => asId(item.peerUserId)).filter(Boolean)
    );
  }

  async function loadSuggestedPeers(): Promise<void> {
    peerQuery.value = '';
    peerHitSelfOnly.value = false;
    searchingPeers.value = true;
    error.value = '';
    try {
      const userStore = getChatUserStore(options.deps);
      const self = selfId();
      const rows = await userStore.Search(null, {
        fields: [...USER_FIELDS],
        limit: SUGGESTED_PEER_LIMIT,
        orderBy: { field: 'Username', order: 'asc' },
      });
      peerCandidates.value = mapPeerRows(
        Array.isArray(rows) ? rows : [],
        self,
        existingPeerIds()
      );
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      peerCandidates.value = [];
    } finally {
      searchingPeers.value = false;
    }
  }

  async function searchPeers(query: string): Promise<void> {
    const q = String(query || '').trim();
    peerQuery.value = q;
    peerHitSelfOnly.value = false;
    if (q.length < 1) {
      await loadSuggestedPeers();
      return;
    }
    searchingPeers.value = true;
    error.value = '';
    try {
      const userStore = getChatUserStore(options.deps);
      const self = selfId();
      // ilike needs SQL wildcards; bare "a" is exact-match only.
      const pattern = toLikePattern(q);
      // Filter only on persisted auth.User columns — DisplayName/Name are not SQL-searchable here.
      const rows = await userStore.Search(
        {
          Or: [
            ['Username', 'ilike', pattern],
            ['FullName', 'ilike', pattern],
            ['FirstName', 'ilike', pattern],
            ['LastName', 'ilike', pattern],
          ],
        },
        { fields: [...USER_FIELDS], limit: 12, orderBy: { field: 'Username', order: 'asc' } }
      );
      const existing = existingPeerIds();
      const mapped = mapPeerRows(Array.isArray(rows) ? rows : [], self, existing);
      peerCandidates.value = mapped;
      const rawIds = (Array.isArray(rows) ? rows : []).map(row => asId(row.Id)).filter(Boolean);
      peerHitSelfOnly.value =
        mapped.length === 0 && rawIds.some(id => self && id === self);
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      peerCandidates.value = [];
      peerHitSelfOnly.value = false;
    } finally {
      searchingPeers.value = false;
    }
  }

  async function openChatWithPeer(peerUserId: string): Promise<void> {
    const peer = String(peerUserId || '').trim();
    if (!peer) return;
    const self = selfId();
    if (self && peer === self) {
      error.value = 'Cannot start a chat with yourself';
      return;
    }
    opening.value = true;
    error.value = '';
    try {
      const channelStore = getChatChannelStore(options.deps);
      const created = await channelStore.GetOrCreateChat({ PeerUserId: peer }, [...CHANNEL_FIELDS]);
      const channelId = asId(created.Id);
      showOpenChat.value = false;
      peerQuery.value = '';
      peerCandidates.value = [];
      await refreshSessions();
      if (channelId) await selectSession(channelId);
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      opening.value = false;
    }
  }

  async function onPanelOpenChange(next: boolean): Promise<void> {
    options.open.value = next;
    if (next) {
      panelView.value = 'messages';
      await refreshSessions();
      // Resume the last open thread when the panel is reopened.
      if (selectedChannelId.value) await refreshThread();
    } else {
      showOpenChat.value = false;
      peerQuery.value = '';
      peerCandidates.value = [];
      peerHitSelfOnly.value = false;
      // Keep selectedChannelId so the next open continues the same conversation.
    }
  }

  return {
    sessions,
    messages,
    authorLabels,
    selectedChannelId,
    selectedMemberId,
    selectedSession,
    unreadSessionCount,
    loadingSessions,
    loadingThread,
    posting,
    opening,
    error,
    peerQuery,
    peerCandidates,
    peerHitSelfOnly,
    searchingPeers,
    showOpenChat,
    panelView,
    refreshSessions,
    selectSession,
    clearSelectedSession,
    refreshThread,
    postBody,
    searchPeers,
    loadSuggestedPeers,
    openChatWithPeer,
    onPanelOpenChange,
  };
}
