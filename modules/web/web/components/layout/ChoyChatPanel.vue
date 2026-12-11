<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div
    v-if="caps.chat"
    data-testid="chat-panel-engine"
    data-anchor="choy.chat-panel"
    :class="props.class"
  >
    <ChoySheet v-if="isAuthenticated" v-model:open="open" :modal="false">
      <ChoySheetTrigger as-child>
        <button
          type="button"
          class="relative inline-flex cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-1.5 text-foreground transition-colors hover:bg-muted/70"
          :class="open ? 'bg-muted text-foreground' : ''"
          :aria-label="triggerAriaLabel"
          :aria-expanded="open"
          data-test="chat-panel-trigger"
        >
          <MessageSquare class="size-5" />
          <span
            v-if="unreadSessionCount > 0"
            class="absolute end-0 top-0 min-w-4 rounded-full bg-danger px-1 text-center text-[10px] leading-4 text-white"
            data-test="chat-panel-unread-badge"
            aria-hidden="true"
          >
            {{ unreadSessionCount > 99 ? '99+' : unreadSessionCount }}
          </span>
        </button>
      </ChoySheetTrigger>
      <ChoySheetContent
        side="right"
        :show-overlay="false"
        class="choy-chat-panel flex w-[min(26rem,100vw)] flex-col gap-0 overflow-hidden border-s bg-background p-0 shadow-xl sm:max-w-sm"
        @keydown.capture="onPanelKeydown"
      >
        <ChoySheetHeader
          v-if="!selectedChannelId"
          class="space-y-0 border-b border-border/70 px-3 py-2.5 text-start"
        >
          <div class="flex items-center gap-2 pe-8">
            <ChoySheetTitle class="text-sm font-semibold tracking-tight">{{ _t('Chat') }}</ChoySheetTitle>
            <ChoySheetDescription class="sr-only">
              {{ _t('Talk with teammates without leaving your page') }}
            </ChoySheetDescription>
          </div>
        </ChoySheetHeader>
        <template v-else>
          <ChoySheetTitle class="sr-only">
            {{ selectedSession?.label || _t('Chat') }}
          </ChoySheetTitle>
          <ChoySheetDescription class="sr-only">
            {{ _t('Talk with teammates without leaving your page') }}
          </ChoySheetDescription>
        </template>

        <!-- Session list / people picker (single column until a thread is open) -->
        <div
          v-if="!selectedChannelId"
          class="flex min-h-0 flex-1 flex-col"
          data-test="chat-messages-pane"
        >
          <div class="flex items-center justify-between gap-2 px-3 py-2">
            <span class="text-xs font-medium text-muted-foreground">
              {{ showOpenChat ? _t('New chat') : _t('Sessions') }}
            </span>
            <Button
              v-if="showOpenChat"
              type="button"
              size="sm"
              variant="ghost"
              class="h-7 rounded-full px-2.5 text-xs"
              data-test="chat-open-cancel"
              @click="closePeoplePicker"
            >
              {{ _t('Cancel') }}
            </Button>
            <Button
              v-else-if="sessions.length > 0"
              type="button"
              size="sm"
              variant="outline"
              class="h-7 gap-1 rounded-full px-2.5 text-xs"
              data-test="chat-open-new"
              @click="openPeoplePicker"
            >
              <Plus class="size-3.5" />
              {{ _t('New chat') }}
            </Button>
          </div>

          <!-- People picker (mutually exclusive with session empty state) -->
          <div v-if="showOpenChat" class="flex min-h-0 flex-1 flex-col" data-test="chat-open-form">
            <div class="shrink-0 space-y-2 px-3 pb-2">
              <Input
                ref="peerQueryInput"
                v-model="peerQuery"
                :placeholder="_t('Search people…')"
                data-test="chat-peer-query"
                :disabled="opening"
                @update:model-value="onPeerQueryInput"
              />
            </div>
            <div v-if="searchingPeers" class="flex flex-1 items-start justify-center px-3 py-4">
              <ChoySpinner :label="_t('Searching…')" />
            </div>
            <div
              v-else-if="peerCandidates.length > 0"
              class="min-h-0 flex-1 overflow-y-auto border-t border-border/70 px-2 py-2"
              data-test="chat-peer-results"
            >
              <p
                v-if="!peerQuery.trim()"
                class="m-0 px-2 py-1 text-[11px] font-medium text-muted-foreground"
              >
                {{ _t('Suggested people') }}
              </p>
              <button
                v-for="peer in peerCandidates"
                :key="peer.id"
                type="button"
                class="mb-0.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start hover:bg-muted/80"
                :data-test="`chat-peer-${peer.id}`"
                :disabled="opening"
                @click="onPickPeer(peer.id)"
              >
                <Avatar class="size-7 shrink-0">
                  <AvatarFallback class="bg-muted text-[10px] font-medium">
                    {{ initialsFromLabel(peer.label) }}
                  </AvatarFallback>
                </Avatar>
                <span class="min-w-0 flex-1">
                  <span class="flex items-center gap-2">
                    <span class="min-w-0 flex-1 truncate text-sm font-medium">{{ peer.label }}</span>
                    <span
                      v-if="peer.existingChat"
                      class="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                      data-test="chat-peer-existing"
                    >
                      {{ _t('Already chatting') }}
                    </span>
                  </span>
                  <span
                    v-if="shouldShowPeerUsername(peer.label, peer.username)"
                    class="block truncate text-[11px] text-muted-foreground"
                  >
                    @{{ peer.username }}
                  </span>
                </span>
              </button>
            </div>
            <p
              v-else-if="peerQuery.trim()"
              class="m-0 px-3 py-2 text-xs text-muted-foreground"
              data-test="chat-peer-empty"
            >
              {{
                peerHitSelfOnly
                  ? _t('You cannot start a chat with yourself')
                  : _t('No other people found')
              }}
            </p>
            <p v-else class="m-0 px-3 py-2 text-xs text-muted-foreground">
              {{ _t('Type a name or username to find a teammate') }}
            </p>
          </div>

          <!-- Session list -->
          <div v-else class="flex min-h-0 flex-1 flex-col" data-test="chat-session-list">
            <div
              v-if="sessions.length >= 2"
              class="shrink-0 px-3 pb-2"
              data-test="chat-session-filter-wrap"
            >
              <Input
                v-model="sessionFilter"
                :placeholder="_t('Filter conversations…')"
                data-test="chat-session-filter"
              />
            </div>
            <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
              <div v-if="loadingSessions" class="flex justify-center py-8">
                <ChoySpinner :label="_t('Loading...')" />
              </div>
              <div
                v-else-if="sessions.length === 0"
                class="flex flex-col items-center gap-4 px-4 py-10"
                data-test="chat-session-empty"
              >
                <ChoyEmpty
                  class="w-full border-none p-0"
                  :title="_t('No conversations yet')"
                  :description="_t('Start a new chat to message a teammate.')"
                />
                <Button
                  type="button"
                  size="sm"
                  class="gap-1"
                  data-test="chat-empty-cta"
                  @click="openPeoplePicker"
                >
                  <Plus class="size-3.5" />
                  {{ _t('New chat') }}
                </Button>
              </div>
              <div
                v-else-if="filteredSessions.length === 0"
                class="px-3 py-8 text-center text-xs text-muted-foreground"
                data-test="chat-session-filter-empty"
              >
                {{ _t('No matching conversations') }}
              </div>
              <div
                v-for="item in filteredSessions"
                :key="item.memberId"
                class="mb-0.5 flex w-full items-start gap-1 rounded-lg px-1 py-1 transition-colors hover:bg-muted/60"
                :class="[item.unread ? 'bg-primary/5' : '', item.folded ? 'opacity-70' : '']"
              >
              <button
                type="button"
                class="flex min-w-0 flex-1 items-start gap-2.5 rounded-lg border-0 bg-transparent px-1 py-1 text-start"
                :data-test="`chat-session-${item.channelId}`"
                @click="selectSession(item.channelId)"
              >
                <Avatar class="mt-0.5 size-9 shrink-0">
                  <AvatarFallback class="bg-muted text-xs font-semibold">
                    {{ initialsFromLabel(item.label) }}
                  </AvatarFallback>
                </Avatar>
                <span class="min-w-0 flex-1">
                  <span class="flex items-center gap-2">
                    <span
                      class="min-w-0 flex-1 truncate text-sm text-foreground"
                      :class="item.unread ? 'font-semibold' : 'font-medium'"
                    >
                      {{ item.label }}
                    </span>
                    <span
                      v-if="item.lastMessageAt"
                      class="shrink-0 text-[10px] tabular-nums text-muted-foreground"
                    >
                      {{ formatChatSessionTime(item.lastMessageAt) }}
                    </span>
                  </span>
                  <span class="mt-0.5 flex items-center gap-2">
                    <span
                      class="min-w-0 flex-1 truncate text-xs text-muted-foreground"
                      :class="item.unread ? 'text-foreground/80' : ''"
                    >
                      {{ sessionPreviewText(item) }}
                    </span>
                    <span
                      v-if="item.unread"
                      class="size-2 shrink-0 rounded-full bg-danger"
                      data-test="chat-session-unread-dot"
                      aria-hidden="true"
                    />
                  </span>
                </span>
              </button>
              <button
                type="button"
                class="mt-1 shrink-0 rounded-md border-0 bg-transparent px-1.5 py-1 text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground"
                :data-test="`chat-session-fold-${item.channelId}`"
                :aria-label="item.folded ? _t('Unfold conversation') : _t('Fold conversation')"
                @click.stop="setSessionFolded(item.channelId, !item.folded)"
              >
                {{ item.folded ? _t('Unfold') : _t('Fold') }}
              </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Thread (full width after selection; replaces sheet title chrome) -->
        <div v-else class="flex min-h-0 flex-1 flex-col" data-test="chat-thread">
          <div
            class="flex items-center gap-2 border-b border-border/70 px-2 py-2.5 pe-10"
            data-test="chat-thread-header"
          >
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              class="rounded-full"
              data-test="chat-thread-back"
              :aria-label="_t('Back')"
              @click="clearSelectedSession"
            >
              <ChevronLeft class="size-4" />
            </Button>
            <Avatar class="size-8">
              <AvatarFallback class="bg-muted text-xs font-semibold">
                {{ initialsFromLabel(selectedSession?.label) }}
              </AvatarFallback>
            </Avatar>
            <div class="min-w-0 flex-1">
              <p class="m-0 truncate text-sm font-semibold">
                {{ selectedSession?.label || _t('Conversation') }}
              </p>
            </div>
          </div>

          <div
            ref="messageListEl"
            class="min-h-0 flex-1 overflow-y-auto px-3 py-3"
            data-test="chat-message-list"
          >
            <div
              class="flex min-h-full flex-col justify-end gap-3"
              :class="messages.length === 0 && !loadingThread ? 'justify-center' : 'justify-end'"
            >
              <div v-if="loadingThread" class="flex justify-center py-6">
                <ChoySpinner :label="_t('Loading...')" />
              </div>
              <ChoyEmpty
                v-else-if="messages.length === 0"
                class="w-full border-none py-6"
                :title="_t('No messages yet')"
                :description="_t('Say hello to start the thread.')"
              />
              <template v-else>
                <template v-for="item in threadTimeline" :key="timelineKey(item)">
                  <div
                    v-if="timelineIsDay(item)"
                    class="flex items-center justify-center py-1"
                    data-test="chat-day-separator"
                  >
                    <span
                      class="rounded-full bg-muted px-2.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                    >
                      {{ dayHeading(timelineDayAt(item)) }}
                    </span>
                  </div>
                  <div
                    v-else
                    class="flex w-full gap-2"
                    :class="isOwn(timelineMessage(item)) ? 'justify-end' : 'justify-start'"
                    :data-test="`chat-message-${timelineMessage(item).Id}`"
                  >
                    <Avatar v-if="!isOwn(timelineMessage(item))" class="mt-0.5 size-7 shrink-0">
                      <AvatarFallback class="bg-muted text-[10px] font-medium">
                        {{ initialsFromLabel(authorLabel(timelineMessage(item))) }}
                      </AvatarFallback>
                    </Avatar>
                    <div
                      class="flex max-w-[85%] flex-col gap-1"
                      :class="isOwn(timelineMessage(item)) ? 'items-end' : 'items-start'"
                    >
                      <div
                        class="rounded-2xl px-3 py-2 text-sm leading-relaxed"
                        :class="
                          isOwn(timelineMessage(item))
                            ? 'rounded-br-md bg-primary/90 text-primary-foreground'
                            : 'rounded-bl-md bg-muted text-foreground'
                        "
                      >
                        <button
                          v-if="!isOwn(timelineMessage(item)) && showInboundAuthor && timelineMessage(item).AuthorUid"
                          type="button"
                          class="mb-0.5 border-0 bg-transparent p-0 text-[11px] font-medium text-muted-foreground underline-offset-2 hover:underline"
                          :data-test="`chat-author-${timelineMessage(item).AuthorUid}`"
                          @click="openAuthorChat(timelineMessage(item).AuthorUid)"
                        >
                          {{ authorLabel(timelineMessage(item)) }}
                        </button>
                        <div class="whitespace-pre-wrap break-words">{{ timelineMessage(item).Body || '' }}</div>
                      </div>
                      <span class="px-1 text-[10px] text-muted-foreground">
                        {{ formatChatMessageTime(timelineMessage(item).CreatedAt) }}
                      </span>
                    </div>
                  </div>
                </template>
              </template>
            </div>
          </div>

          <div class="border-t border-border/70 p-3">
            <form class="w-full" @submit.prevent="onSubmitDraft">
              <div
                class="flex items-end gap-2 rounded-2xl border border-border/80 bg-muted/25 p-1.5 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring/40"
              >
                <Textarea
                  ref="draftInput"
                  v-model="draft"
                  rows="1"
                  class="min-h-9 max-h-28 flex-1 resize-none border-0 bg-transparent px-2.5 py-2 shadow-none focus-visible:ring-0"
                  :placeholder="_t('Write a message…')"
                  :disabled="posting"
                  :aria-label="_t('Write a message…')"
                  data-test="chat-draft"
                  @keydown="onDraftKeydown"
                />
                <Button
                  type="submit"
                  size="icon-sm"
                  class="mb-0.5 rounded-full"
                  :disabled="posting || !draft.trim()"
                  :aria-label="_t('Send')"
                  :title="_t('Enter to send · Shift+Enter for a new line')"
                  data-test="chat-send"
                >
                  <ArrowUp class="size-4" />
                </Button>
              </div>
            </form>
            <p class="m-0 mt-1.5 text-[11px] text-muted-foreground" data-test="chat-send-hint">
              {{ _t('Enter to send · Shift+Enter for a new line') }}
            </p>
            <p
              v-if="composerError"
              class="m-0 mt-1.5 text-xs text-destructive"
              role="alert"
            >
              {{ composerError }}
            </p>
          </div>
        </div>

        <p
          v-if="error"
          class="m-0 border-t border-border px-3 py-2 text-xs text-destructive"
          role="alert"
          data-test="chat-panel-error"
        >
          {{ error }}
        </p>
      </ChoySheetContent>
    </ChoySheet>
  </div>
</template>

<script setup lang="ts">
import { ArrowUp, ChevronLeft, MessageSquare, Plus } from 'lucide-vue-next';
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import ChoyEmpty from './ChoyEmpty.vue';
import ChoySpinner from './ChoySpinner.vue';
import Button from '../vendor/ui/button/Button.vue';
import { Avatar, AvatarFallback } from '../vendor/ui/avatar';
import Input from '../vendor/ui/input/Input.vue';
import Textarea from '../vendor/ui/textarea/Textarea.vue';
import {
  ChoySheet,
  ChoySheetContent,
  ChoySheetDescription,
  ChoySheetHeader,
  ChoySheetTitle,
  ChoySheetTrigger,
} from './choySheet';
import { createTranslate } from '@/web/web/i18n';
import { useReactiveCollaborationCaps } from '@/web/web/platform/collaborationCaps';
import {
  CHANNEL_HOST,
  useChatPanelController,
  type ChatSessionItem,
} from '@/web/web/composables/chat/useChatPanelController';
import {
  buildChatTimeline,
  classifyChatDay,
  formatChatDayOther,
  formatChatMessageTime,
  formatChatSessionTime,
  formatSessionPreview,
  initialsFromLabel,
  isOwnChatMessage,
  shouldShowPeerUsername,
  type ChatTimelineItem,
} from '@/web/web/composables/chat/chatPanelLabels';
import { useInjectedCommentsThreadTips } from '@/web/web/composables/comments/useCommentsThreadTips';
import {
  readChatPanelQuery,
  subscribeOpenChatPanel,
  type ChatPanelOpenRequest,
} from '@/web/web/composables/chat/chatPanelBus';
import type { ChatMessageRow } from '@/web/web/composables/chat/chatStores';
import type { ClassValue } from '../../lib/utils';

const props = defineProps<{
  class?: ClassValue;
}>();

const { _t } = createTranslate('web', { scope: 'web/components/layout/ChoyChatPanel' });
const caps = useReactiveCollaborationCaps();

const open = ref(false);
const isAuthenticated = ref(false);
const composerError = ref('');
const draft = ref('');
const draftsByChannel = new Map<string, string>();
const sessionFilter = ref('');
const messageListEl = ref<HTMLElement | null>(null);
const peerQueryInput = ref<unknown>(null);
const draftInput = ref<unknown>(null);
const selfUserId = ref('');
const selfUsername = ref('');
let stopAuthWatch: (() => void) | undefined;
let peerSearchTimer: ReturnType<typeof setTimeout> | undefined;
const companyScopeKey = ref('');

function readCompanyScopeKey(authStore: {
  identity?: { metadata?: Record<string, unknown> } | null;
}): string {
  const meta = authStore.identity?.metadata ?? {};
  const active = String(meta.activeCompanyId ?? '').trim();
  const enabled = Array.isArray(meta.enabledCompanyIds)
    ? meta.enabledCompanyIds.map(value => String(value ?? '').trim()).filter(Boolean).sort().join(',')
    : '';
  return `${active}|${enabled}`;
}

function resetPanelForCompanyScopeChange(): void {
  open.value = false;
  clearSelectedSession();
  sessions.value = [];
  closePeoplePicker();
  sessionFilter.value = '';
  draft.value = '';
  draftsByChannel.clear();
  composerError.value = '';
  void refreshSessions();
}

const {
  sessions,
  messages,
  authorLabels,
  selectedChannelId,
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
  selectSession,
  setSessionFolded,
  openChannel,
  openChatWithPeer,
  clearSelectedSession,
  postBody,
  searchPeers,
  loadSuggestedPeers,
  cancelPeerSearch,
  onPanelOpenChange,
  refreshSessions,
  refreshThread,
} = useChatPanelController({ open, selfUserId, companyScopeKey });

const triggerAriaLabel = computed(() => {
  const n = unreadSessionCount.value;
  if (n <= 0) return _t('Chat');
  return _t('%s unread chats', n);
});

/** Direct chats already show the peer in the header — skip per-bubble author. */
const showInboundAuthor = computed(() => selectedSession.value?.channelType !== 'chat');

const tipModel = computed(() => (open.value && selectedChannelId.value ? CHANNEL_HOST : ''));
const tipResId = computed(() => (open.value ? selectedChannelId.value || undefined : undefined));

useInjectedCommentsThreadTips(tipModel, tipResId, async () => {
  await refreshSessions();
  if (selectedChannelId.value) await refreshThread();
});

const filteredSessions = computed(() => {
  const q = sessionFilter.value.trim().toLowerCase();
  if (!q) return sessions.value;
  return sessions.value.filter(item => {
    const hay = `${item.label} ${item.lastMessagePreview}`.toLowerCase();
    return hay.includes(q);
  });
});

const threadTimeline = computed(() => buildChatTimeline(messages.value));

watch(open, next => {
  void onPanelOpenChange(next);
  if (!next) {
    closePeoplePicker();
    sessionFilter.value = '';
    draft.value = '';
    draftsByChannel.clear();
    composerError.value = '';
  }
});

watch(selectedChannelId, (next, prev) => {
  if (prev) draftsByChannel.set(prev, draft.value);
  draft.value = next ? (draftsByChannel.get(next) ?? '') : '';
  composerError.value = '';
  if (!next) lastFocusedChannelId = '';
});

// Re-resolve peer titles / unread badge once auth identity is known.
watch(selfUserId, (next, prev) => {
  if (!next || next === prev) return;
  if (!isAuthenticated.value) return;
  void refreshSessions();
});

watch(
  () => [messages.value.length, selectedChannelId.value, loadingThread.value] as const,
  async () => {
    await nextTick();
    const el = messageListEl.value;
    if (el) el.scrollTop = el.scrollHeight;
  }
);

let lastFocusedChannelId = '';
watch(
  () => [selectedChannelId.value, loadingThread.value] as const,
  async ([channelId, loading]) => {
    if (!channelId || loading) return;
    if (lastFocusedChannelId === channelId) return;
    lastFocusedChannelId = channelId;
    await focusDraft();
  }
);

function authorLabel(row: ChatMessageRow): string {
  const uid = String(row.AuthorUid || '').trim();
  if (!uid) return _t('Unknown');
  return authorLabels.value[uid] || uid;
}

function isOwn(row: ChatMessageRow): boolean {
  return isOwnChatMessage(row.AuthorUid, selfUserId.value, selfUsername.value);
}

function sessionPreviewText(item: ChatSessionItem): string {
  if (!item.lastMessagePreview) return _t('No messages yet');
  return formatSessionPreview(item.lastMessagePreview, {
    lastMessageOwn: item.lastMessageOwn,
    ownPrefix: _t('You: '),
  });
}

function dayHeading(at: string | number | Date): string {
  const kind = classifyChatDay(at);
  if (kind === 'today') return _t('Today');
  if (kind === 'yesterday') return _t('Yesterday');
  return formatChatDayOther(at) || _t('Today');
}

function timelineKey(item: ChatTimelineItem<ChatMessageRow>): string {
  if (item.kind === 'day') return `day:${item.key}`;
  return `msg:${String(item.row.Id ?? '')}`;
}

function timelineIsDay(item: ChatTimelineItem<ChatMessageRow>): boolean {
  return item.kind === 'day';
}

function timelineDayAt(item: ChatTimelineItem<ChatMessageRow>): string | number | Date {
  return item.kind === 'day' ? item.at : '';
}

function timelineMessage(item: ChatTimelineItem<ChatMessageRow>): ChatMessageRow {
  if (item.kind === 'message') return item.row;
  return {};
}

function resolveFocusable(raw: unknown, fallbackSelector: string): HTMLElement | null {
  const host = raw && typeof raw === 'object' && '$el' in raw ? (raw as { $el?: unknown }).$el : raw;
  const tag = host && typeof host === 'object' ? String((host as { tagName?: unknown }).tagName || '').toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return host as HTMLElement;
  const el = host && typeof host === 'object' && 'querySelector' in host ? (host as HTMLElement) : null;
  const nested =
    (el?.querySelector?.('input, textarea') as HTMLElement | null) ||
    (document.querySelector(fallbackSelector) as HTMLElement | null);
  return nested;
}

async function focusPeerQuery(): Promise<void> {
  await nextTick();
  resolveFocusable(peerQueryInput.value, '[data-test=chat-peer-query]')?.focus();
}

async function focusDraft(): Promise<void> {
  await nextTick();
  resolveFocusable(draftInput.value, '[data-test=chat-draft]')?.focus();
}

function onPanelKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (showOpenChat.value) {
    event.preventDefault();
    event.stopPropagation();
    closePeoplePicker();
    return;
  }
  if (selectedChannelId.value) {
    event.preventDefault();
    event.stopPropagation();
    clearSelectedSession();
  }
}

async function openPeoplePicker(): Promise<void> {
  showOpenChat.value = true;
  peerQuery.value = '';
  peerHitSelfOnly.value = false;
  await loadSuggestedPeers();
  await focusPeerQuery();
}

function closePeoplePicker(): void {
  showOpenChat.value = false;
  peerQuery.value = '';
  peerCandidates.value = [];
  peerHitSelfOnly.value = false;
  cancelPeerSearch();
  if (peerSearchTimer) clearTimeout(peerSearchTimer);
}

async function onSubmitDraft(): Promise<void> {
  const channelId = selectedChannelId.value;
  const body = draft.value.trim();
  if (!body || posting.value) return;
  composerError.value = '';
  try {
    await postBody(body);
    draftsByChannel.set(channelId, '');
    if (selectedChannelId.value === channelId && draft.value.trim() === body) {
      draft.value = '';
    }
    await focusDraft();
  } catch (err) {
    composerError.value = err instanceof Error ? err.message : String(err);
  }
}

function onDraftKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  void onSubmitDraft();
}

function onPeerQueryInput(value: string | number): void {
  const q = String(value ?? '');
  peerQuery.value = q;
  if (peerSearchTimer) clearTimeout(peerSearchTimer);
  peerSearchTimer = setTimeout(() => {
    void searchPeers(q);
  }, 220);
}

async function onPickPeer(peerId: string, isCurrent?: () => boolean): Promise<void> {
  try {
    await openChatWithPeer(peerId, isCurrent);
  } catch {
    // error ref already set by controller
  }
}

async function openAuthorChat(authorUid: unknown, isCurrent?: () => boolean): Promise<void> {
  if (!isAuthenticated.value) return;
  const peer = String(authorUid || '').trim();
  if (!peer || peer === selfUserId.value) return;
  await onPickPeer(peer, isCurrent);
}

let chatOpenRequestSeq = 0;

async function applyChatOpenRequest(req: ChatPanelOpenRequest): Promise<void> {
  if (!isAuthenticated.value) return;
  const requestId = ++chatOpenRequestSeq;
  // Open after the current pointer event so a menu dismiss does not close the panel.
  await new Promise<void>(resolve => {
    setTimeout(resolve, 400);
  });
  if (!isAuthenticated.value || requestId !== chatOpenRequestSeq) return;
  const channelId = String(req.channelId || '').trim();
  const peerUserId = String(req.peerUserId || '').trim();
  if (!channelId && peerUserId && peerUserId === selfUserId.value) return;
  open.value = true;
  closePeoplePicker();
  if (channelId) {
    const opened = await openChannel(channelId, () => requestId === chatOpenRequestSeq);
    if (requestId !== chatOpenRequestSeq) return;
    if (!opened && !error.value) error.value = _t('Conversation is not available');
    return;
  }
  if (peerUserId) {
    await openAuthorChat(peerUserId, () => requestId === chatOpenRequestSeq);
    if (requestId !== chatOpenRequestSeq) return;
  }
}

function clearChatPanelQuery(): void {
  const history = typeof window !== 'undefined' ? window.history : undefined;
  if (!history || typeof history.replaceState !== 'function') return;
  const href = String(window.location?.href || '');
  const hashIndex = href.indexOf('#');
  const hash = hashIndex >= 0 ? href.slice(hashIndex) : '';
  const withoutHash = hashIndex >= 0 ? href.slice(0, hashIndex) : href;
  const queryIndex = withoutHash.indexOf('?');
  if (queryIndex < 0) return;
  const queryKey = (part: string): string => {
    const eq = part.indexOf('=');
    const raw = eq >= 0 ? part.slice(0, eq) : part;
    try {
      return decodeURIComponent(raw.replace(/\+/g, ' '));
    } catch {
      return raw;
    }
  };
  const params = withoutHash
    .slice(queryIndex + 1)
    .split('&')
    .filter(part => part.length > 0);
  if (!params.some(part => queryKey(part) === 'chat' || queryKey(part) === 'chatPeer')) return;
  const kept = params.filter(part => {
    const key = queryKey(part);
    return key !== 'chat' && key !== 'chatPeer';
  });
  const search = kept.length > 0 ? `?${kept.join('&')}` : '';
  history.replaceState(history.state, '', `${withoutHash.slice(0, queryIndex)}${search}${hash}`);
}

let stopChatOpen: (() => void) | undefined;

onMounted(async () => {
  try {
    const { useAuthStore } = await import('@/auth/web/stores/auth');
    const authStore = useAuthStore();
    isAuthenticated.value = !!authStore.isAuthenticated;
    selfUserId.value = String(authStore.currentUser?.Id || authStore.identity?.userId || '').trim();
    selfUsername.value = String((authStore.currentUser as { Username?: string } | null)?.Username || '').trim();
    if (isAuthenticated.value) void refreshSessions();
    stopChatOpen = subscribeOpenChatPanel(req => {
      void applyChatOpenRequest(req);
    });
    companyScopeKey.value = readCompanyScopeKey(authStore);
    const queryOpen = readChatPanelQuery();
    if (queryOpen && isAuthenticated.value) {
      clearChatPanelQuery();
      void applyChatOpenRequest(queryOpen);
    }
    stopAuthWatch = authStore.$subscribe(() => {
      const next = !!authStore.isAuthenticated;
      selfUserId.value = String(authStore.currentUser?.Id || authStore.identity?.userId || '').trim();
      selfUsername.value = String(
        (authStore.currentUser as { Username?: string } | null)?.Username || ''
      ).trim();
      const nextScopeKey = readCompanyScopeKey(authStore);
      if (next && nextScopeKey !== companyScopeKey.value) {
        companyScopeKey.value = nextScopeKey;
        if (isAuthenticated.value) resetPanelForCompanyScopeChange();
      }
      if (next && next !== isAuthenticated.value) void refreshSessions();
      if (next === isAuthenticated.value) return;
      isAuthenticated.value = next;
      if (!next) {
        open.value = false;
        companyScopeKey.value = '';
        lastFocusedChannelId = '';
      }
    });
  } catch {
    isAuthenticated.value = false;
  }
});

onUnmounted(() => {
  stopChatOpen?.();
  stopChatOpen = undefined;
  stopAuthWatch?.();
  stopAuthWatch = undefined;
  if (peerSearchTimer) clearTimeout(peerSearchTimer);
});
</script>
