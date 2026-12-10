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
import { humanizeSessionLabel, peerIdFromChatPairKey } from './chatPanelLabels';

export const CHANNEL_HOST = 'message.Channel';

const MEMBER_FIELDS = ['Id', 'ChannelId', 'UserId', 'LastSeenMessageId', 'DisplayName'] as const;
const CHANNEL_FIELDS = ['Id', 'Name', 'DisplayName', 'ChannelType', 'ChatPairKey'] as const;
const MESSAGE_FIELDS = ['Id', 'Body', 'AuthorUid', 'CreatedAt', 'Type'] as const;
/** auth.User columns safe for Browse/Search (no synthetic Name; DisplayName is computed). */
const USER_FIELDS = ['Id', 'Username', 'FullName', 'FirstName', 'LastName', 'DisplayName'] as const;

export type ChatSessionItem = {
  memberId: string;
  channelId: string;
  label: string;
  channelType: string;
  peerUserId: string;
  lastSeenMessageId: string;
  unread: boolean;
};

export type ChatPeerCandidate = {
  id: string;
  label: string;
  username: string;
};

function asId(value: unknown): string {
  return String(value ?? '').trim();
}

function userLabel(row: ChatUserRow | undefined, fallback = ''): string {
  if (!row) return fallback;
  return (
    asId(row.DisplayName) ||
    asId(row.FullName) ||
    [asId(row.FirstName), asId(row.LastName)].filter(Boolean).join(' ') ||
    asId(row.Username) ||
    asId(row.Id) ||
    fallback
  );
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
  const searchingPeers = ref(false);
  const showOpenChat = ref(false);
  const panelView = ref<'messages' | 'assistant'>('messages');

  const selectedSession = computed(() =>
    sessions.value.find(item => item.channelId === selectedChannelId.value) ?? null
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
        label: userLabel(usersById.get(peerUserId), peerUserId),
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

      sessions.value = members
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
          return {
            memberId: asId(member.Id),
            channelId,
            label,
            channelType,
            peerUserId: peer?.peerUserId && peer.peerUserId !== self ? peer.peerUserId : '',
            lastSeenMessageId: asId(member.LastSeenMessageId),
            unread: false,
          } satisfies ChatSessionItem;
        })
        .filter(item => item.memberId && item.channelId);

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
        next[id] = userLabel(usersById.get(id), id);
        const user = usersById.get(id);
        const username = asId(user?.Username);
        if (username) next[username] = userLabel(user, username);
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
    if (session && session.lastSeenMessageId === messageId) return;
    try {
      const memberStore = getChatChannelMemberStore(options.deps);
      await memberStore.UpdateById(memberId, { LastSeenMessageId: messageId }, ['Id', 'LastSeenMessageId']);
      if (session) session.lastSeenMessageId = messageId;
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

  async function searchPeers(query: string): Promise<void> {
    const q = String(query || '').trim();
    peerQuery.value = q;
    if (q.length < 1) {
      peerCandidates.value = [];
      return;
    }
    searchingPeers.value = true;
    error.value = '';
    try {
      const userStore = getChatUserStore(options.deps);
      const self = selfId();
      // Filter only on persisted auth.User columns — DisplayName/Name are not SQL-searchable here.
      const rows = await userStore.Search(
        {
          Or: [
            ['Username', 'ilike', q],
            ['FullName', 'ilike', q],
            ['FirstName', 'ilike', q],
            ['LastName', 'ilike', q],
          ],
        },
        { fields: [...USER_FIELDS], limit: 12, orderBy: { field: 'Username', order: 'asc' } }
      );
      peerCandidates.value = (Array.isArray(rows) ? rows : [])
        .map(row => {
          const id = asId(row.Id);
          return {
            id,
            username: asId(row.Username),
            label: userLabel(row, id),
          } satisfies ChatPeerCandidate;
        })
        .filter(row => row.id && (!self || row.id !== self));
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      peerCandidates.value = [];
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
      if (selectedChannelId.value) await refreshThread();
    } else {
      showOpenChat.value = false;
      peerCandidates.value = [];
    }
  }

  return {
    sessions,
    messages,
    authorLabels,
    selectedChannelId,
    selectedMemberId,
    selectedSession,
    loadingSessions,
    loadingThread,
    posting,
    opening,
    error,
    peerQuery,
    peerCandidates,
    searchingPeers,
    showOpenChat,
    panelView,
    refreshSessions,
    selectSession,
    clearSelectedSession,
    refreshThread,
    postBody,
    searchPeers,
    openChatWithPeer,
    onPanelOpenChange,
  };
}
