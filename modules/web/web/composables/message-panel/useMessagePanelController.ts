// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, ref, unref, type MaybeRef, type Ref } from 'vue';
import {
  asChannelMemberRosterStore,
  getMessagePanelChannelMemberStore,
  getMessagePanelChannelStore,
  getMessagePanelMessageStore,
  type MessagePanelChannelRow,
  type MessagePanelMemberRow,
  type MessagePanelMessageRow,
  type MessagePanelStoreDeps,
  type MessagePanelUserRow,
} from './messagePanelStores';
import {
  messagePanelUserLabel,
  humanizeSessionLabel,
  peerIdFromChatPairKey,
  previewMessageBody,
} from './messagePanelLabels';
import {
  THREAD_PAGE_LIMIT,
  beforeCursorFromRow,
  prependUniqueMessages,
  reconcileNewestIntoHistory,
  roomForOlderMessages,
} from './messageThreadPaging';

export const CHANNEL_HOST = 'message.Channel';
export { THREAD_PAGE_LIMIT } from './messageThreadPaging';

const MEMBER_FIELDS = [
  'Id',
  'ChannelId',
  'UserId',
  'Role',
  'LastSeenMessageId',
  'LastInterestAt',
  'DisplayName',
] as const;
const CHANNEL_FIELDS = ['Id', 'Name', 'DisplayName', 'ChannelType', 'ChatPairKey', 'MemberCount'] as const;
const MESSAGE_FIELDS = ['Id', 'Body', 'AuthorUid', 'CreatedAt', 'Type'] as const;
const SESSION_MESSAGE_LIMIT = 1;
const SESSION_PREVIEW_CONCURRENCY = 6;
const SUGGESTED_PEER_LIMIT = 8;

export type MessagePanelMemberRole = 'owner' | 'member';

export type MessagePanelSessionItem = {
  memberId: string;
  channelId: string;
  label: string;
  channelType: string;
  peerUserId: string;
  role: MessagePanelMemberRole;
  memberCount: number;
  lastSeenMessageId: string;
  lastMessageId: string;
  lastMessagePreview: string;
  lastMessageAt: string | number | Date | null;
  lastMessageOwn: boolean;
  unread: boolean;
  lastInterestAt: string | number | Date | null;
};

export type MessagePanelChannelMemberItem = {
  memberId: string;
  userId: string;
  role: MessagePanelMemberRole;
  label: string;
};

export type MessagePanelPeerCandidate = {
  id: string;
  label: string;
  username: string;
  /** True when a chat session with this peer already exists. */
  existingChat: boolean;
};

function asId(value: unknown): string {
  return String(value ?? '').trim();
}

function normalizeMemberRole(value: unknown): MessagePanelMemberRole {
  return asId(value) === 'owner' ? 'owner' : 'member';
}

function asMemberCount(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

function messageTimeMs(value: unknown): number {
  if (value == null || value === '') return 0;
  const date = value instanceof Date ? value : new Date(String(value));
  const ms = date.getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

function fallbackChannelLabel(channel: MessagePanelChannelRow | undefined, member: MessagePanelMemberRow): string {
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
  rows: MessagePanelUserRow[],
  self: string,
  existingPeerIds: Set<string>
): MessagePanelPeerCandidate[] {
  return (Array.isArray(rows) ? rows : [])
    .map(row => {
      const id = asId(row.Id);
      return {
        id,
        username: asId(row.Username),
        label: messagePanelUserLabel(row, id),
        existingChat: existingPeerIds.has(id),
      } satisfies MessagePanelPeerCandidate;
    })
    .filter(row => row.id && (!self || row.id !== self))
    .sort((a, b) => {
      if (a.existingChat !== b.existingChat) return a.existingChat ? -1 : 1;
      return a.label.localeCompare(b.label);
    });
}

async function mapPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      await fn(items[index]!);
    }
  });
  await Promise.all(workers);
}

function latestMessage(rows: MessagePanelMessageRow[]): MessagePanelMessageRow | undefined {
  if (rows.length === 0) return undefined;
  return [...rows].sort((a, b) => {
    const delta = messageTimeMs(a.CreatedAt) - messageTimeMs(b.CreatedAt);
    if (delta !== 0) return delta;
    return asId(a.Id).localeCompare(asId(b.Id));
  })[rows.length - 1];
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

function buildSessionItem(
  member: MessagePanelMemberRow,
  channel: MessagePanelChannelRow | undefined,
  peer: { peerUserId: string; label: string } | undefined,
  latest: MessagePanelMessageRow | undefined,
  self: string
): MessagePanelSessionItem | null {
  const channelId = asId(member.ChannelId);
  const memberId = asId(member.Id);
  if (!channelId || !memberId) return null;
  const channelType = asId(channel?.ChannelType) || 'channel';
  let label =
    channelType === 'chat' && peer?.label ? peer.label : fallbackChannelLabel(channel, member);
  if (channelType === 'chat' && !peer?.label) {
    const display = asId(channel?.DisplayName);
    if (display && !/^chat:/i.test(display)) label = humanizeSessionLabel(display, channelType);
    else label = fallbackChannelLabel(channel, member);
  }
  if (channelType === 'chat' && self && (peer?.peerUserId === self || !peer?.peerUserId)) {
    if (!peer?.peerUserId) {
      const display = asId(channel?.DisplayName);
      label =
        display && !/^chat:/i.test(display)
          ? humanizeSessionLabel(display, channelType)
          : fallbackChannelLabel(channel, member);
    }
  }
  const lastSeenMessageId = asId(member.LastSeenMessageId);
  const lastMessageId = asId(latest?.Id);
  const authorUid = asId(latest?.AuthorUid);
  const lastMessageOwn = !!(self && authorUid && authorUid === self);
  return {
    memberId,
    channelId,
    label,
    channelType,
    peerUserId: peer?.peerUserId && peer.peerUserId !== self ? peer.peerUserId : '',
    role: normalizeMemberRole(member.Role),
    memberCount: asMemberCount(channel?.MemberCount),
    lastSeenMessageId,
    lastMessageId,
    lastMessagePreview: previewMessageBody(latest?.Body),
    lastMessageAt: latest?.CreatedAt ?? null,
    lastMessageOwn,
    unread: isUnreadLatest({
      lastMessageId,
      lastSeenMessageId,
      authorUid,
      self,
    }),
    lastInterestAt: member.LastInterestAt ?? null,
  };
}

function sessionSortTime(item: MessagePanelSessionItem): number {
  const interest = messageTimeMs(item.lastInterestAt);
  if (interest) return interest;
  return messageTimeMs(item.lastMessageAt);
}

function compareSessions(a: MessagePanelSessionItem, b: MessagePanelSessionItem): number {
  const delta = sessionSortTime(b) - sessionSortTime(a);
  if (delta !== 0) return delta;
  return a.label.localeCompare(b.label);
}

export type MessagePanelRefreshOptions = {
  /** Keep the current list or thread visible and leave it in place if the refresh fails. */
  background?: boolean;
};

export type UseMessagePanelControllerOptions = {
  deps?: MessagePanelStoreDeps;
  open: Ref<boolean>;
  /** Signed-in user id — scopes session rows and resolves chat peer titles. */
  selfUserId?: MaybeRef<string>;
  /** Active + enabled company scope; stale open-chat work aborts when this changes. */
  companyScopeKey?: MaybeRef<string>;
};

/**
 * Chat panel data controller: sessions via ChannelMember, thread via Message.*,
 * open-chat via Channel lifecycle RPCs, LastSeen via ChannelMember.UpdateById.
 */
export function useMessagePanelController(options: UseMessagePanelControllerOptions) {
  const sessions = ref<MessagePanelSessionItem[]>([]);
  const messages = ref<MessagePanelMessageRow[]>([]);
  const authorLabels = ref<Record<string, string>>({});
  const selectedChannelId = ref('');
  const selectedMemberId = ref('');
  const loadingSessions = ref(false);
  const sessionsLoaded = ref(false);
  const loadingThread = ref(false);
  let loadedThreadChannelId = '';
  const posting = ref(false);
  const opening = ref(false);
  const error = ref('');
  const peerQuery = ref('');
  const peerCandidates = ref<MessagePanelPeerCandidate[]>([]);
  /** True when Search hits only the signed-in user (filtered out of candidates). */
  const peerHitSelfOnly = ref(false);
  const searchingPeers = ref(false);
  const showOpenDirectMessage = ref(false);
  const hasOlder = ref(false);
  const loadingOlder = ref(false);
  const loadMoreError = ref('');
  let sessionsRequestId = 0;
  let threadRequestId = 0;
  /** Independent of threadRequestId so background refresh does not drop in-flight older pages. */
  let loadOlderGeneration = 0;
  let sessionsRefreshError = '';
  let threadRefreshError = '';
  let peerRequestId = 0;
  let sessionsRefreshInflight = 0;
  let sessionsRefreshWaiters: Array<() => void> = [];

  let sessionsRefreshEpoch = 0;
  let sessionMutationSeq = 0;
  const localInterest = new Map<string, { seq: number; at: string }>();

  function rememberLocalSessionState(
    items: MessagePanelSessionItem[],
    startedAt: number
  ): MessagePanelSessionItem[] {
    for (const item of items) {
      const interest = localInterest.get(item.memberId);
      if (interest && interest.seq >= startedAt) item.lastInterestAt = interest.at;
    }
    items.sort(compareSessions);
    return items;
  }

  function finishSessionsRefresh(): void {
    sessionsRefreshInflight -= 1;
    sessionsRefreshEpoch += 1;
    const waiters = sessionsRefreshWaiters;
    sessionsRefreshWaiters = [];
    for (const wake of waiters) wake();
  }

  const sessionsRefreshWaitLimit = 64;

  /** Wait until in-flight session refreshes finish; stops after a bounded number of wake cycles. */
  async function waitForSessionsRefresh(): Promise<void> {
    let wakes = 0;
    while (sessionsRefreshInflight > 0) {
      if (wakes >= sessionsRefreshWaitLimit) return;
      wakes += 1;
      const epoch = sessionsRefreshEpoch;
      await new Promise<void>(resolve => {
        sessionsRefreshWaiters.push(resolve);
        if (sessionsRefreshInflight === 0 || sessionsRefreshEpoch !== epoch) resolve();
      });
    }
  }

  const selectedSession = computed(() =>
    sessions.value.find(item => item.channelId === selectedChannelId.value) ?? null
  );

  const unreadSessionCount = computed(
    () => sessions.value.reduce((n, item) => n + (item.unread ? 1 : 0), 0)
  );

  function selfId(): string {
    return asId(unref(options.selfUserId));
  }

  function companyScope(): string {
    return String(unref(options.companyScopeKey) ?? '').trim();
  }

  function openPeerScopeUnchanged(scopeAtStart: string): boolean {
    return companyScope() === scopeAtStart;
  }

  async function loadUsersById(ids: string[]): Promise<Map<string, MessagePanelUserRow>> {
    const unique = [...new Set(ids.map(asId).filter(Boolean))];
    if (unique.length === 0) return new Map();
    const channelStore = getMessagePanelChannelStore(options.deps);
    const out = new Map<string, MessagePanelUserRow>();
    const chunkSize = 80;
    for (let offset = 0; offset < unique.length; offset += chunkSize) {
      const chunk = unique.slice(offset, offset + chunkSize);
      const users = await channelStore.SearchChatPeers({ Ids: chunk, Limit: chunk.length });
      for (const row of Array.isArray(users) ? users : []) {
        const id = asId(row.Id);
        if (id) out.set(id, row);
      }
    }
    return out;
  }

  async function loadUsersByIdSafe(ids: string[]): Promise<Map<string, MessagePanelUserRow>> {
    try {
      return await loadUsersById(ids);
    } catch {
      return new Map();
    }
  }

  async function loadLatestMessagesByChannel(
    channelIds: string[]
  ): Promise<Map<string, MessagePanelMessageRow>> {
    const unique = [...new Set(channelIds.map(asId).filter(Boolean))];
    const out = new Map<string, MessagePanelMessageRow>();
    if (unique.length === 0) return out;
    const messageStore = getMessagePanelMessageStore(options.deps);
    await mapPool(unique, SESSION_PREVIEW_CONCURRENCY, async channelId => {
      try {
        const rows = await messageStore.SearchByRecord(
          CHANNEL_HOST,
          channelId,
          [...MESSAGE_FIELDS],
          { limit: SESSION_MESSAGE_LIMIT }
        );
        const latest = latestMessage(Array.isArray(rows) ? rows : []);
        if (latest) out.set(channelId, latest);
      } catch {
        // Preview/unread are best-effort; list still renders without them.
      }
    });
    return out;
  }

  async function resolvePeerLabels(
    channels: MessagePanelChannelRow[],
    memberRows: MessagePanelMemberRow[],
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
        const memberStore = getMessagePanelChannelMemberStore(options.deps);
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

    const usersById = await loadUsersByIdSafe([...peerIdsByChannel.values()]);
    for (const [channelId, peerUserId] of peerIdsByChannel) {
      if (!peerUserId || peerUserId === self) continue;
      out.set(channelId, {
        peerUserId,
        label: messagePanelUserLabel(usersById.get(peerUserId), peerUserId),
      });
    }
    return out;
  }

  async function refreshSessions(opts?: MessagePanelRefreshOptions): Promise<boolean> {
    const background = !!opts?.background && sessionsLoaded.value;
    const requestId = ++sessionsRequestId;
    sessionsRefreshInflight += 1;
    if (!background) {
      loadingSessions.value = true;
      error.value = '';
    }
    try {
      return await loadSessions(requestId, background);
    } finally {
      finishSessionsRefresh();
    }
  }

  async function loadSessions(requestId: number, background = false): Promise<boolean> {
    try {
      const mutationAtStart = sessionMutationSeq;
      const self = selfId();
      if (!self) {
        if (requestId !== sessionsRequestId) return false;
        sessions.value = [];
        sessionsLoaded.value = false;
        return true;
      }
      const memberStore = getMessagePanelChannelMemberStore(options.deps);
      const channelStore = getMessagePanelChannelStore(options.deps);
      const membersRaw = await memberStore.Search({ And: [['UserId', '=', self]] }, {
        fields: [...MEMBER_FIELDS],
        limit: 200,
        orderBy: { field: 'CreatedAt', order: 'desc' },
      });
      // Session list is "my memberships" only (RR may also return peer rows on shared channels).
      const mine = membersRaw.filter(row => {
        const userId = asId(row.UserId);
        return !userId || userId === self;
      });

      const byChannel = new Map<string, MessagePanelMemberRow>();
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
          return buildSessionItem(
            member,
            channel,
            peerLabels.get(channelId),
            latestByChannel.get(channelId),
            self
          );
        })
        .filter((item): item is MessagePanelSessionItem => !!item?.memberId && !!item.channelId);

      if (requestId !== sessionsRequestId) return false;
      let nextList = rememberLocalSessionState(nextSessions, mutationAtStart);

      const pinnedChannelId = selectedChannelId.value;
      if (pinnedChannelId && !nextList.some(item => item.channelId === pinnedChannelId)) {
        const memberStore = getMessagePanelChannelMemberStore(options.deps);
        const found = await memberStore.Search(
          {
            And: [
              ['ChannelId', '=', pinnedChannelId],
              ['UserId', '=', self],
            ],
          },
          { fields: [...MEMBER_FIELDS], limit: 1 }
        );
        if (requestId !== sessionsRequestId) return false;
        const extraMember = Array.isArray(found) ? found[0] : undefined;
        if (selectedChannelId.value !== pinnedChannelId) {
          return true;
        }
        if (!extraMember || !asId(extraMember.Id)) {
          selectedChannelId.value = '';
          selectedMemberId.value = '';
          messages.value = [];
        } else {
          const extraChannels = await channelStore.BrowseMany([pinnedChannelId], [...CHANNEL_FIELDS]);
          if (requestId !== sessionsRequestId || selectedChannelId.value !== pinnedChannelId) return false;
          const extraChannel = extraChannels[0];
          const extraPeerLabels = await resolvePeerLabels(extraChannels, [extraMember], self);
          const extraLatest = await loadLatestMessagesByChannel([pinnedChannelId]);
          if (requestId !== sessionsRequestId || selectedChannelId.value !== pinnedChannelId) return false;
          const pinned = buildSessionItem(
            extraMember,
            extraChannel,
            extraPeerLabels.get(pinnedChannelId),
            extraLatest.get(pinnedChannelId),
            self
          );
          if (selectedChannelId.value !== pinnedChannelId) return true;
          if (pinned) rememberLocalSessionState([pinned], mutationAtStart);
          if (!pinned) {
            selectedChannelId.value = '';
            selectedMemberId.value = '';
            messages.value = [];
          } else {
            selectedMemberId.value = pinned.memberId;
            nextList = [pinned, ...nextList.filter(item => item.channelId !== pinned.channelId)].sort(compareSessions);
          }
        }
      }
      if (requestId !== sessionsRequestId) return false;
      sessions.value = nextList;
      sessionsLoaded.value = true;
      if (background && sessionsRefreshError && error.value === sessionsRefreshError) error.value = '';
      sessionsRefreshError = '';
      return true;
    } catch (err) {
      if (requestId !== sessionsRequestId) return false;
      error.value = err instanceof Error ? err.message : String(err);
      if (background) sessionsRefreshError = error.value;
      if (!background) {
        sessions.value = [];
        sessionsLoaded.value = false;
      }
      return false;
    } finally {
      if (requestId === sessionsRequestId) loadingSessions.value = false;
    }
  }

  function resetSessionCache(): void {
    sessionsRequestId += 1;
    threadRequestId += 1;
    loadOlderGeneration += 1;
    loadingSessions.value = false;
    loadingThread.value = false;
    loadingOlder.value = false;
    sessions.value = [];
    sessionsLoaded.value = false;
    messages.value = [];
    authorLabels.value = {};
    hasOlder.value = false;
    loadMoreError.value = '';
    loadedThreadChannelId = '';
  }

  async function selectSession(channelId: string, isCurrent?: () => boolean): Promise<boolean> {
    const current = () => !isCurrent || isCurrent();
    if (!current()) return false;
    const session = sessions.value.find(item => item.channelId === channelId);
    if (!session) return false;
    if (loadedThreadChannelId !== session.channelId) {
      messages.value = [];
      authorLabels.value = {};
      hasOlder.value = false;
      loadMoreError.value = '';
    }
    selectedChannelId.value = session.channelId;
    selectedMemberId.value = session.memberId;
    const expectChannelId = session.channelId;
    const expectMemberId = session.memberId;
    const threadGen = threadRequestId + 1;
    const loaded = await refreshThread();
    if (!current()) return loaded;
    if (
      selectedChannelId.value !== expectChannelId ||
      selectedMemberId.value !== expectMemberId
    ) {
      return loaded;
    }
    if (!loaded) {
      if (threadGen !== threadRequestId) return false;
      if (!options.open.value || !error.value) return false;
      selectedChannelId.value = '';
      selectedMemberId.value = '';
      messages.value = [];
      authorLabels.value = {};
      loadedThreadChannelId = '';
      return false;
    }
    if (
      loaded &&
      options.open.value &&
      selectedChannelId.value === expectChannelId &&
      selectedMemberId.value === expectMemberId
    ) {
      await touchInterest(expectMemberId);
    }
    return loaded;
  }

  async function touchInterest(memberId: string): Promise<void> {
    const id = asId(memberId);
    if (!id) return;
    const scopeAtStart = companyScope();
    const now = new Date().toISOString();
    try {
      const memberStore = getMessagePanelChannelMemberStore(options.deps);
      await memberStore.UpdateById(id, { LastInterestAt: now }, ['Id', 'LastInterestAt']);
      if (companyScope() !== scopeAtStart) return;
      sessionMutationSeq += 1;
      localInterest.set(id, { seq: sessionMutationSeq, at: now });
      const session = sessions.value.find(item => item.memberId === id);
      if (session) session.lastInterestAt = now;
      sessions.value = [...sessions.value].sort(compareSessions);
    } catch {
      // Interest stamp is best-effort; opening the thread still works.
    }
  }

  async function openChannel(channelId: string, isCurrent?: () => boolean): Promise<boolean> {
    const current = () => !isCurrent || isCurrent();
    const id = asId(channelId);
    if (!id || !current()) return false;
    selectedChannelId.value = id;
    selectedMemberId.value = '';
    messages.value = [];
    authorLabels.value = {};
    loadingThread.value = true;
    await refreshSessions();
    await waitForSessionsRefresh();
    if (!current() || selectedChannelId.value !== id) {
      loadingThread.value = false;
      return false;
    }
    if (!sessions.value.some(item => item.channelId === id)) {
      await refreshSessions();
      await waitForSessionsRefresh();
    }
    if (!current() || selectedChannelId.value !== id) {
      loadingThread.value = false;
      return false;
    }
    if (!sessions.value.some(item => item.channelId === id)) {
      loadingThread.value = false;
      return false;
    }
    const opened = await selectSession(id, isCurrent);
    if (!opened) loadingThread.value = false;
    if (selectedChannelId.value !== id) return opened;
    return opened;
  }

  function clearSelectedSession(): void {
    selectedChannelId.value = '';
    selectedMemberId.value = '';
    messages.value = [];
    hasOlder.value = false;
    loadMoreError.value = '';
    loadOlderGeneration += 1;
    loadingOlder.value = false;
    loadedThreadChannelId = '';
  }

  async function mergeAuthorLabels(
    rows: MessagePanelMessageRow[],
    requestId: number,
    channelId: string,
    opts?: { replace?: boolean }
  ): Promise<boolean> {
    const authorIds = [...new Set(rows.map(row => asId(row.AuthorUid)).filter(Boolean))];
    const usersById = await loadUsersByIdSafe(authorIds);
    if (requestId !== threadRequestId || selectedChannelId.value !== channelId) return false;
    const next: Record<string, string> = opts?.replace ? {} : { ...authorLabels.value };
    for (const id of authorIds) {
      next[id] = messagePanelUserLabel(usersById.get(id), id);
      const user = usersById.get(id);
      const username = asId(user?.Username);
      if (username) next[username] = messagePanelUserLabel(user, username);
    }
    authorLabels.value = next;
    return true;
  }

  async function refreshThread(opts?: MessagePanelRefreshOptions): Promise<boolean> {
    const channelId = selectedChannelId.value;
    const memberId = selectedMemberId.value;
    const requestId = ++threadRequestId;
    const background =
      !!opts?.background && loadedThreadChannelId === channelId && messages.value.length > 0;
    if (!channelId) {
      messages.value = [];
      authorLabels.value = {};
      hasOlder.value = false;
      loadMoreError.value = '';
      loadedThreadChannelId = '';
      loadingThread.value = false;
      loadOlderGeneration += 1;
      loadingOlder.value = false;
      return true;
    }
    if (!background) {
      // Foreground replace invalidates in-flight loadOlder; background merge does not.
      loadOlderGeneration += 1;
      loadingOlder.value = false;
      loadingThread.value = true;
      error.value = '';
      loadMoreError.value = '';
    }
    // Background tips only need the newest page; reconcile into retained history.
    const fetchLimit = THREAD_PAGE_LIMIT;
    try {
      const messageStore = getMessagePanelMessageStore(options.deps);
      const rows = await messageStore.SearchByRecord(CHANNEL_HOST, channelId, [...MESSAGE_FIELDS], {
        limit: fetchLimit,
      });
      if (requestId !== threadRequestId || selectedChannelId.value !== channelId) return false;
      const nextRows = Array.isArray(rows) ? rows : [];
      if (background) {
        // Merge against live messages so rows prepended by loadOlder during this fetch stay loaded.
        messages.value = reconcileNewestIntoHistory(nextRows, messages.value);
      } else {
        messages.value = nextRows;
        hasOlder.value = nextRows.length >= fetchLimit;
      }
      loadedThreadChannelId = channelId;
      const labelsOk = await mergeAuthorLabels(messages.value, requestId, channelId, {
        replace: !background,
      });
      if (!labelsOk) return false;
      await markSeenLatest(channelId, memberId, messages.value);
      if (background && threadRefreshError && error.value === threadRefreshError) error.value = '';
      threadRefreshError = '';
      return true;
    } catch (err) {
      if (requestId !== threadRequestId || selectedChannelId.value !== channelId) return false;
      error.value = err instanceof Error ? err.message : String(err);
      if (background) threadRefreshError = error.value;
      if (!background) {
        messages.value = [];
        authorLabels.value = {};
        hasOlder.value = false;
        loadedThreadChannelId = '';
      }
      return false;
    } finally {
      if (requestId === threadRequestId) loadingThread.value = false;
    }
  }

  /** Prepend an older SearchByRecord page using the oldest loaded row as before. */
  async function loadOlderMessages(): Promise<void> {
    if (!hasOlder.value || loadingOlder.value || loadingThread.value) return;
    const channelId = selectedChannelId.value;
    if (!channelId) return;
    const room = roomForOlderMessages(messages.value.length);
    if (room <= 0) {
      hasOlder.value = false;
      return;
    }
    const before = beforeCursorFromRow(messages.value[0]);
    if (!before) {
      hasOlder.value = false;
      return;
    }
    const generation = ++loadOlderGeneration;
    const labelMergeRequestId = threadRequestId;
    const pageLimit = Math.min(THREAD_PAGE_LIMIT, room);
    loadingOlder.value = true;
    loadMoreError.value = '';
    try {
      const messageStore = getMessagePanelMessageStore(options.deps);
      const rows = await messageStore.SearchByRecord(CHANNEL_HOST, channelId, [...MESSAGE_FIELDS], {
        limit: pageLimit,
        before,
      });
      if (generation !== loadOlderGeneration || selectedChannelId.value !== channelId) return;
      const older = Array.isArray(rows) ? rows : [];
      messages.value = prependUniqueMessages(older, messages.value);
      hasOlder.value =
        older.length >= pageLimit && roomForOlderMessages(messages.value.length) > 0;
      await mergeAuthorLabels(older, labelMergeRequestId, channelId);
    } catch (err) {
      if (generation !== loadOlderGeneration || selectedChannelId.value !== channelId) return;
      loadMoreError.value = err instanceof Error ? err.message : String(err);
    } finally {
      // Stale flights must not clear a newer loadOlder; refresh/reset paths already reset the flag.
      if (generation === loadOlderGeneration) loadingOlder.value = false;
    }
  }

  async function markSeenLatest(
    channelId: string,
    memberId: string,
    rows: MessagePanelMessageRow[]
  ): Promise<void> {
    if (!options.open.value) return;
    if (selectedChannelId.value !== channelId || selectedMemberId.value !== memberId) return;
    if (!memberId || rows.length === 0) return;
    const self = selfId();
    if (!self) return;
    const latest = latestMessage(rows);
    const messageId = asId(latest?.Id);
    if (!messageId) return;
    const session = sessions.value.find(item => item.memberId === memberId);
    const authorUid = asId(latest?.AuthorUid);
    if (session && session.lastSeenMessageId === messageId) {
      session.unread = false;
      session.lastMessageId = messageId;
      session.lastMessagePreview = previewMessageBody(latest?.Body);
      session.lastMessageAt = latest?.CreatedAt ?? session.lastMessageAt;
      session.lastMessageOwn = !!(self && authorUid && authorUid === self);
      return;
    }
    try {
      const memberStore = getMessagePanelChannelMemberStore(options.deps);
      await memberStore.UpdateById(memberId, { LastSeenMessageId: messageId }, ['Id', 'LastSeenMessageId']);
      if (session) {
        session.lastSeenMessageId = messageId;
        session.lastMessageId = messageId;
        session.lastMessagePreview = previewMessageBody(latest?.Body);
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
    const memberId = selectedMemberId.value;
    const trimmed = String(body || '').trim();
    if (!channelId || !trimmed) return;
    posting.value = true;
    error.value = '';
    try {
      const messageStore = getMessagePanelMessageStore(options.deps);
      await messageStore.Post({
        Model: CHANNEL_HOST,
        ResId: channelId,
        Body: trimmed,
        Type: 'comment',
      });
      if (memberId) await touchInterest(memberId);
      if (selectedChannelId.value === channelId && selectedMemberId.value === memberId) {
        await refreshThread();
      } else await refreshSessions();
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

  function cancelPeerSearch(): void {
    peerRequestId += 1;
    searchingPeers.value = false;
  }

  async function loadSuggestedPeers(): Promise<void> {
    const requestId = ++peerRequestId;
    peerQuery.value = '';
    peerHitSelfOnly.value = false;
    searchingPeers.value = true;
    error.value = '';
    try {
      const channelStore = getMessagePanelChannelStore(options.deps);
      const self = selfId();
      const rows = await channelStore.SearchChatPeers({ Limit: SUGGESTED_PEER_LIMIT });
      if (requestId !== peerRequestId) return;
      peerCandidates.value = mapPeerRows(
        Array.isArray(rows) ? rows : [],
        self,
        existingPeerIds()
      );
    } catch (err) {
      if (requestId !== peerRequestId) return;
      error.value = err instanceof Error ? err.message : String(err);
      peerCandidates.value = [];
    } finally {
      if (requestId === peerRequestId) searchingPeers.value = false;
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
    const requestId = ++peerRequestId;
    searchingPeers.value = true;
    error.value = '';
    try {
      const channelStore = getMessagePanelChannelStore(options.deps);
      const self = selfId();
      const rows = await channelStore.SearchChatPeers({ Query: q, Limit: 12 });
      if (requestId !== peerRequestId) return;
      const existing = existingPeerIds();
      const mapped = mapPeerRows(Array.isArray(rows) ? rows : [], self, existing);
      peerCandidates.value = mapped;
      const rawIds = (Array.isArray(rows) ? rows : []).map(row => asId(row.Id)).filter(Boolean);
      peerHitSelfOnly.value =
        mapped.length === 0 && rawIds.some(id => self && id === self);
    } catch (err) {
      if (requestId !== peerRequestId) return;
      error.value = err instanceof Error ? err.message : String(err);
      peerCandidates.value = [];
      peerHitSelfOnly.value = false;
    } finally {
      if (requestId === peerRequestId) searchingPeers.value = false;
    }
  }

  async function openDirectMessageWithPeer(peerUserId: string, isCurrent?: () => boolean): Promise<boolean> {
    const current = () => !isCurrent || isCurrent();
    const peer = String(peerUserId || '').trim();
    if (!peer || !current()) return false;
    const self = selfId();
    if (self && peer === self) {
      error.value = 'Cannot start a chat with yourself';
      return false;
    }
    opening.value = true;
    error.value = '';
    const scopeAtStart = companyScope();
    try {
      const channelStore = getMessagePanelChannelStore(options.deps);
      const created = await channelStore.GetOrCreateChat({ PeerUserId: peer }, [...CHANNEL_FIELDS]);
      if (!openPeerScopeUnchanged(scopeAtStart)) return false;
      const channelId = asId(created.Id);
      await refreshSessions();
      await waitForSessionsRefresh();
      if (!openPeerScopeUnchanged(scopeAtStart)) return false;
      if (channelId && self && !sessions.value.some(item => item.channelId === channelId)) {
        const memberStore = getMessagePanelChannelMemberStore(options.deps);
        const found = await memberStore.Search(
          {
            And: [
              ['ChannelId', '=', channelId],
              ['UserId', '=', self],
            ],
          },
          { fields: [...MEMBER_FIELDS], limit: 1 }
        );
        if (!openPeerScopeUnchanged(scopeAtStart)) return false;
        const member = Array.isArray(found) ? found[0] : undefined;
        if (member && asId(member.Id) && !sessions.value.some(item => item.channelId === channelId)) {
          sessions.value = [
            {
              memberId: asId(member.Id),
              channelId,
              label: messagePanelUserLabel(undefined, peer) || asId(created.DisplayName) || channelId,
              channelType: asId(created.ChannelType) || 'chat',
              peerUserId: peer,
              role: normalizeMemberRole(member.Role),
              memberCount: asMemberCount(created.MemberCount) || 2,
              lastSeenMessageId: asId(member.LastSeenMessageId),
              lastMessageId: '',
              lastMessagePreview: '',
              lastMessageAt: null,
              lastMessageOwn: false,
              unread: false,
              lastInterestAt: member.LastInterestAt ?? null,
            },
            ...sessions.value,
          ].sort(compareSessions);
        }
      }
      if (!openPeerScopeUnchanged(scopeAtStart) || !current()) return false;
      let loaded = channelId ? await selectSession(channelId, isCurrent) : false;
      if (!loaded && channelId && openPeerScopeUnchanged(scopeAtStart) && current()) {
        await refreshSessions();
        await waitForSessionsRefresh();
        if (!openPeerScopeUnchanged(scopeAtStart) || !current()) return false;
        loaded = await selectSession(channelId, isCurrent);
      }
      if (!openPeerScopeUnchanged(scopeAtStart) || !current()) return false;
      if (loaded && channelId && selectedChannelId.value === channelId) {
        showOpenDirectMessage.value = false;
        peerQuery.value = '';
        peerCandidates.value = [];
        return true;
      }
      return false;
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      opening.value = false;
    }
  }

  async function onPanelOpenChange(next: boolean): Promise<void> {
    if (options.open.value !== next) options.open.value = next;
    if (!next) {
      threadRequestId += 1;
      loadOlderGeneration += 1;
      loadingThread.value = false;
      loadingOlder.value = false;
      showOpenDirectMessage.value = false;
      peerQuery.value = '';
      peerCandidates.value = [];
      peerHitSelfOnly.value = false;
      // Keep selectedChannelId so the next open continues the same conversation.
    }
  }

  function assertLifecycleChannel(action: string): MessagePanelSessionItem | null {
    const session = selectedSession.value;
    if (!session?.channelId) {
      error.value = `${action} requires an open channel`;
      return null;
    }
    if (session.channelType === 'chat') {
      error.value = `${action} is not available for direct chats`;
      return null;
    }
    return session;
  }

  async function createChannel(
    input: { name: string; channelType: 'channel' | 'group'; memberUserIds?: string[] },
    isCurrent?: () => boolean
  ): Promise<boolean> {
    const current = () => !isCurrent || isCurrent();
    const name = String(input.name || '').trim();
    const channelType = input.channelType === 'group' ? 'group' : 'channel';
    if (!name || !current()) {
      if (!name) error.value = 'Channel name is required';
      return false;
    }
    const memberUserIds = [...new Set((input.memberUserIds || []).map(asId).filter(Boolean))];
    opening.value = true;
    error.value = '';
    const scopeAtStart = companyScope();
    try {
      const channelStore = getMessagePanelChannelStore(options.deps);
      const created = await channelStore.CreateChannel(
        {
          Name: name,
          ChannelType: channelType,
          MemberUserIds: memberUserIds.length > 0 ? memberUserIds : undefined,
        },
        [...CHANNEL_FIELDS]
      );
      if (!openPeerScopeUnchanged(scopeAtStart) || !current()) return false;
      const channelId = asId(created.Id);
      await refreshSessions();
      await waitForSessionsRefresh();
      if (!openPeerScopeUnchanged(scopeAtStart) || !current()) return false;
      // Prefer openChannel's retry: Create already succeeded, so do not leave the
      // form in a state that would CreateChannel again on the next submit.
      let loaded = channelId ? await openChannel(channelId, isCurrent) : false;
      if (!loaded && channelId && openPeerScopeUnchanged(scopeAtStart) && current()) {
        error.value = 'Channel created but could not open it; pick it from Channels';
      }
      return !!(loaded && channelId && selectedChannelId.value === channelId);
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      opening.value = false;
    }
  }

  async function inviteToChannel(userIds: string[], isCurrent?: () => boolean): Promise<boolean> {
    const current = () => !isCurrent || isCurrent();
    const session = assertLifecycleChannel('Invite');
    if (!session || !current()) return false;
    const ids = [...new Set(userIds.map(asId).filter(Boolean))];
    if (ids.length === 0) {
      error.value = 'Select at least one person to invite';
      return false;
    }
    opening.value = true;
    error.value = '';
    const channelId = session.channelId;
    try {
      const channelStore = getMessagePanelChannelStore(options.deps);
      const updated = await channelStore.Invite(
        { ChannelId: channelId, UserIds: ids },
        [...CHANNEL_FIELDS]
      );
      if (!current() || selectedChannelId.value !== channelId) return false;
      const nextCount = asMemberCount(updated.MemberCount);
      sessions.value = sessions.value.map(item =>
        item.channelId === channelId
          ? { ...item, memberCount: nextCount || item.memberCount + ids.length }
          : item
      );
      return true;
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      opening.value = false;
    }
  }

  async function leaveChannel(isCurrent?: () => boolean): Promise<boolean> {
    const current = () => !isCurrent || isCurrent();
    const session = assertLifecycleChannel('Leave');
    if (!session || !current()) return false;
    opening.value = true;
    error.value = '';
    const channelId = session.channelId;
    try {
      const channelStore = getMessagePanelChannelStore(options.deps);
      await channelStore.Leave({ ChannelId: channelId });
      if (!current()) return false;
      if (selectedChannelId.value === channelId) clearSelectedSession();
      sessions.value = sessions.value.filter(item => item.channelId !== channelId);
      // Background reconcile keeps other sessions if the membership reload fails.
      await refreshSessions({ background: true });
      return true;
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      opening.value = false;
    }
  }

  async function kickFromChannel(userId: string, isCurrent?: () => boolean): Promise<boolean> {
    const current = () => !isCurrent || isCurrent();
    const session = assertLifecycleChannel('Kick');
    if (!session || !current()) return false;
    if (session.role !== 'owner') {
      error.value = 'Only the channel owner can kick members';
      return false;
    }
    const target = asId(userId);
    const self = selfId();
    if (!target) {
      error.value = 'Select a member to kick';
      return false;
    }
    if (self && target === self) {
      error.value = 'Cannot kick yourself';
      return false;
    }
    opening.value = true;
    error.value = '';
    const channelId = session.channelId;
    try {
      const channelStore = getMessagePanelChannelStore(options.deps);
      const removed = await channelStore.Kick({ ChannelId: channelId, UserId: target });
      if (!current() || selectedChannelId.value !== channelId) return false;
      // Prefer an authoritative MemberCount after Kick so a concurrent tip refresh
      // cannot be decremented twice; skip the header update when Kick was a no-op.
      if (Number(removed) > 0) {
        let nextCount: number | null = null;
        try {
          const rows = await channelStore.BrowseMany([channelId], [...CHANNEL_FIELDS]);
          if (!current() || selectedChannelId.value !== channelId) return false;
          const row = Array.isArray(rows) ? rows[0] : undefined;
          if (row) nextCount = asMemberCount(row.MemberCount);
        } catch {
          nextCount = null;
        }
        sessions.value = sessions.value.map(item => {
          if (item.channelId !== channelId) return item;
          if (nextCount != null) return { ...item, memberCount: nextCount };
          return { ...item, memberCount: Math.max(0, item.memberCount - 1) };
        });
      }
      return true;
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      opening.value = false;
    }
  }

  async function loadChannelMembers(channelId?: string): Promise<MessagePanelChannelMemberItem[]> {
    const id = asId(channelId || selectedChannelId.value);
    if (!id) return [];
    const memberStore = getMessagePanelChannelMemberStore(options.deps);
    const rosterStore = asChannelMemberRosterStore(memberStore);
    const rows = rosterStore.ListChannelMembers
      ? await rosterStore.ListChannelMembers({ ChannelId: id, Limit: 200 }, [...MEMBER_FIELDS])
      : await rosterStore.Search(
          { And: [['ChannelId', '=', id]] },
          { fields: [...MEMBER_FIELDS], limit: 200, orderBy: { field: 'Id', order: 'asc' } }
        );
    const members = (Array.isArray(rows) ? rows : [])
      .map(row => {
        const userId = asId(row.UserId);
        const memberId = asId(row.Id);
        if (!userId || !memberId) return null;
        return {
          memberId,
          userId,
          role: normalizeMemberRole(row.Role),
          label: messagePanelUserLabel(undefined, userId),
        } satisfies MessagePanelChannelMemberItem;
      })
      .filter((row): row is MessagePanelChannelMemberItem => !!row);
    const userIds = members.map(row => row.userId);
    const usersById = await loadUsersByIdSafe(userIds);
    return members.map(row => ({
      ...row,
      label: messagePanelUserLabel(usersById.get(row.userId), row.userId),
    }));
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
    sessionsLoaded,
    loadingThread,
    hasOlder,
    loadingOlder,
    loadMoreError,
    posting,
    opening,
    error,
    peerQuery,
    peerCandidates,
    peerHitSelfOnly,
    searchingPeers,
    showOpenDirectMessage,
    refreshSessions,
    resetSessionCache,
    selectSession,
    openChannel,
    clearSelectedSession,
    refreshThread,
    loadOlderMessages,
    postBody,
    searchPeers,
    loadSuggestedPeers,
    cancelPeerSearch,
    openDirectMessageWithPeer,
    createChannel,
    inviteToChannel,
    leaveChannel,
    kickFromChannel,
    loadChannelMembers,
    onPanelOpenChange,
  };
}
