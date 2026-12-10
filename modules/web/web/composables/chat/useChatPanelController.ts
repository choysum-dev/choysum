// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, ref, type Ref } from 'vue';
import {
  getChatChannelMemberStore,
  getChatChannelStore,
  getChatMessageStore,
  type ChatChannelRow,
  type ChatMemberRow,
  type ChatMessageRow,
  type ChatStoreDeps,
} from './chatStores';

export const CHANNEL_HOST = 'message.Channel';

const MEMBER_FIELDS = ['Id', 'ChannelId', 'UserId', 'LastSeenMessageId', 'DisplayName'] as const;
const CHANNEL_FIELDS = ['Id', 'Name', 'DisplayName', 'ChannelType'] as const;
const MESSAGE_FIELDS = ['Id', 'Body', 'AuthorUid', 'CreatedAt', 'Type'] as const;

export type ChatSessionItem = {
  memberId: string;
  channelId: string;
  label: string;
  channelType: string;
  lastSeenMessageId: string;
  unread: boolean;
};

function asId(value: unknown): string {
  return String(value ?? '').trim();
}

function asLabel(channel: ChatChannelRow | undefined, member: ChatMemberRow): string {
  const display = asId(channel?.DisplayName) || asId(channel?.Name) || asId(member.DisplayName);
  return display || asId(member.ChannelId) || 'Channel';
}

export type UseChatPanelControllerOptions = {
  deps?: ChatStoreDeps;
  open: Ref<boolean>;
};

/**
 * Chat panel data controller: sessions via ChannelMember, thread via Message.*,
 * open-chat via Channel lifecycle RPCs, LastSeen via ChannelMember.UpdateById.
 */
export function useChatPanelController(options: UseChatPanelControllerOptions) {
  const sessions = ref<ChatSessionItem[]>([]);
  const messages = ref<ChatMessageRow[]>([]);
  const selectedChannelId = ref('');
  const selectedMemberId = ref('');
  const loadingSessions = ref(false);
  const loadingThread = ref(false);
  const posting = ref(false);
  const opening = ref(false);
  const error = ref('');
  const peerUserIdDraft = ref('');
  const showOpenChat = ref(false);
  const panelTab = ref<'messages' | 'assistant'>('messages');

  const selectedSession = computed(() =>
    sessions.value.find(item => item.channelId === selectedChannelId.value) ?? null
  );

  async function refreshSessions(): Promise<void> {
    loadingSessions.value = true;
    error.value = '';
    try {
      const memberStore = getChatChannelMemberStore(options.deps);
      const channelStore = getChatChannelStore(options.deps);
      const members = await memberStore.Search(null, {
        fields: [...MEMBER_FIELDS],
        limit: 200,
        orderBy: { field: 'CreatedAt', order: 'desc' },
      });
      const channelIds = [
        ...new Set(members.map(row => asId(row.ChannelId)).filter(Boolean)),
      ];
      const channels =
        channelIds.length > 0
          ? await channelStore.BrowseMany(channelIds, [...CHANNEL_FIELDS])
          : [];
      const byId = new Map(channels.map(row => [asId(row.Id), row]));
      sessions.value = members
        .map(member => {
          const channelId = asId(member.ChannelId);
          const channel = byId.get(channelId);
          return {
            memberId: asId(member.Id),
            channelId,
            label: asLabel(channel, member),
            channelType: asId(channel?.ChannelType) || 'channel',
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
    await refreshThread();
  }

  async function refreshThread(): Promise<void> {
    const channelId = selectedChannelId.value;
    if (!channelId) {
      messages.value = [];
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
      await markSeenLatest();
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      messages.value = [];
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

  async function openChatWithPeer(peerUserId: string): Promise<void> {
    const peer = String(peerUserId || '').trim();
    if (!peer) return;
    opening.value = true;
    error.value = '';
    try {
      const channelStore = getChatChannelStore(options.deps);
      const created = await channelStore.GetOrCreateChat({ PeerUserId: peer }, [...CHANNEL_FIELDS]);
      const channelId = asId(created.Id);
      showOpenChat.value = false;
      peerUserIdDraft.value = '';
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
      panelTab.value = 'messages';
      await refreshSessions();
      if (selectedChannelId.value) await refreshThread();
    }
  }

  return {
    sessions,
    messages,
    selectedChannelId,
    selectedMemberId,
    selectedSession,
    loadingSessions,
    loadingThread,
    posting,
    opening,
    error,
    peerUserIdDraft,
    showOpenChat,
    panelTab,
    refreshSessions,
    selectSession,
    refreshThread,
    postBody,
    openChatWithPeer,
    onPanelOpenChange,
  };
}
