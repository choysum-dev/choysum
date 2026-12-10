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
          class="relative inline-flex cursor-pointer items-center justify-center border-0 bg-transparent p-1.5 text-foreground"
          :aria-label="_t('Chat')"
          data-test="chat-panel-trigger"
        >
          <MessageSquare class="size-5" />
        </button>
      </ChoySheetTrigger>
      <ChoySheetContent
        side="right"
        :show-overlay="false"
        class="choy-chat-panel flex w-[min(28rem,100vw)] flex-col gap-0 overflow-hidden border-s bg-background p-0 shadow-xl sm:max-w-md"
      >
        <ChoySheetHeader class="space-y-0 border-b border-border/70 px-3 py-2.5 text-start">
          <div class="flex items-center gap-2 pe-8">
            <ChoySheetTitle class="text-sm font-semibold tracking-tight">{{ _t('Chat') }}</ChoySheetTitle>
            <ChoySheetDescription class="sr-only">
              {{ _t('Talk with teammates without leaving your page') }}
            </ChoySheetDescription>
            <div class="ms-auto flex items-center gap-1">
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                class="rounded-full text-muted-foreground"
                data-test="chat-assistant-toggle"
                :aria-label="_t('Assistant')"
                :aria-pressed="panelView === 'assistant'"
                @click="panelView = panelView === 'assistant' ? 'messages' : 'assistant'"
              >
                <Sparkles class="size-3.5" />
              </Button>
            </div>
          </div>
        </ChoySheetHeader>

        <div
          v-if="panelView === 'assistant'"
          class="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 py-10"
          data-test="chat-assistant-pane"
        >
          <span
            class="inline-flex size-11 items-center justify-center rounded-2xl bg-muted text-muted-foreground"
            aria-hidden="true"
          >
            <Sparkles class="size-5" />
          </span>
          <ChoyEmpty
            class="w-full border-none p-0"
            :title="_t('Assistant')"
            :description="_t('Assistant is not available yet')"
          />
          <Button type="button" size="sm" variant="outline" @click="panelView = 'messages'">
            {{ _t('Back to messages') }}
          </Button>
        </div>

        <!-- Session list (single column until a thread is open) -->
        <div
          v-else-if="!selectedChannelId"
          class="flex min-h-0 flex-1 flex-col"
          data-test="chat-messages-pane"
        >
          <div class="flex items-center justify-between gap-2 px-3 py-2">
            <span class="text-xs font-medium text-muted-foreground">{{ _t('Sessions') }}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              class="h-7 gap-1 rounded-full px-2.5 text-xs"
              data-test="chat-open-new"
              @click="showOpenChat = !showOpenChat"
            >
              <Plus class="size-3.5" />
              {{ _t('New chat') }}
            </Button>
          </div>

          <div
            v-if="showOpenChat"
            class="space-y-2 border-b border-border/70 px-3 pb-3"
            data-test="chat-open-form"
          >
            <Input
              v-model="peerQuery"
              :placeholder="_t('Search people…')"
              data-test="chat-peer-query"
              :disabled="opening"
              @update:model-value="onPeerQueryInput"
            />
            <div v-if="searchingPeers" class="py-1">
              <ChoySpinner :label="_t('Searching…')" />
            </div>
            <div
              v-else-if="peerCandidates.length > 0"
              class="max-h-40 space-y-0.5 overflow-y-auto rounded-md border border-border/70 p-1"
              data-test="chat-peer-results"
            >
              <button
                v-for="peer in peerCandidates"
                :key="peer.id"
                type="button"
                class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start hover:bg-muted/80"
                :data-test="`chat-peer-${peer.id}`"
                :disabled="opening"
                @click="onPickPeer(peer.id)"
              >
                <Avatar class="size-7">
                  <AvatarFallback class="bg-muted text-[10px] font-medium">
                    {{ initialsFromLabel(peer.label) }}
                  </AvatarFallback>
                </Avatar>
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm font-medium">{{ peer.label }}</span>
                  <span v-if="peer.username" class="block truncate text-[11px] text-muted-foreground">
                    @{{ peer.username }}
                  </span>
                </span>
              </button>
            </div>
            <p v-else-if="peerQuery.trim()" class="m-0 text-xs text-muted-foreground">
              {{ _t('No people found') }}
            </p>
          </div>

          <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-3" data-test="chat-session-list">
            <div v-if="loadingSessions" class="flex justify-center py-8">
              <ChoySpinner :label="_t('Loading...')" />
            </div>
            <ChoyEmpty
              v-else-if="sessions.length === 0"
              class="w-full border-none py-10"
              :title="_t('No conversations yet')"
              :description="_t('Start a new chat to message a teammate.')"
            />
            <button
              v-for="item in sessions"
              :key="item.memberId"
              type="button"
              class="mb-0.5 flex w-full items-center gap-3 rounded-lg border-0 bg-transparent px-2 py-2.5 text-start transition-colors hover:bg-muted/60"
              :data-test="`chat-session-${item.channelId}`"
              @click="selectSession(item.channelId)"
            >
              <Avatar class="size-9 shrink-0">
                <AvatarFallback class="bg-muted text-xs font-semibold">
                  {{ initialsFromLabel(item.label) }}
                </AvatarFallback>
              </Avatar>
              <span class="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                {{ item.label }}
              </span>
            </button>
          </div>
        </div>

        <!-- Thread (full width after selection) -->
        <div v-else class="flex min-h-0 flex-1 flex-col" data-test="chat-thread">
          <div
            class="flex items-center gap-2 border-b border-border/70 px-2 py-2"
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
              <div
                v-for="row in messages"
                :key="String(row.Id)"
                class="flex w-full gap-2"
                :class="isOwn(row) ? 'justify-end' : 'justify-start'"
                :data-test="`chat-message-${row.Id}`"
              >
                <Avatar v-if="!isOwn(row)" class="mt-0.5 size-7 shrink-0">
                  <AvatarFallback class="bg-muted text-[10px] font-medium">
                    {{ initialsFromLabel(authorLabel(row)) }}
                  </AvatarFallback>
                </Avatar>
                <div class="flex max-w-[85%] flex-col gap-1" :class="isOwn(row) ? 'items-end' : 'items-start'">
                  <div
                    class="rounded-2xl px-3 py-2 text-sm leading-relaxed"
                    :class="
                      isOwn(row)
                        ? 'rounded-br-md bg-primary/90 text-primary-foreground'
                        : 'rounded-bl-md bg-muted text-foreground'
                    "
                  >
                    <div
                      v-if="!isOwn(row)"
                      class="mb-0.5 text-[11px] font-medium text-muted-foreground"
                    >
                      {{ authorLabel(row) }}
                    </div>
                    <div class="whitespace-pre-wrap break-words">{{ row.Body || '' }}</div>
                  </div>
                  <span class="px-1 text-[10px] text-muted-foreground">
                    {{ formatChatMessageTime(row.CreatedAt) }}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div class="border-t border-border/70 p-3">
            <form class="w-full" @submit.prevent="onSubmitDraft">
              <div
                class="flex items-end gap-2 rounded-2xl border border-border/80 bg-muted/25 p-1.5 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring/40"
              >
                <Textarea
                  v-model="draft"
                  rows="1"
                  class="min-h-9 max-h-28 flex-1 resize-none border-0 bg-transparent px-2.5 py-2 shadow-none focus-visible:ring-0"
                  :placeholder="_t('Write a message…')"
                  :disabled="posting"
                  :aria-label="_t('Write a message…')"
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
import { ArrowUp, ChevronLeft, MessageSquare, Plus, Sparkles } from 'lucide-vue-next';
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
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
import { useChatPanelController } from '@/web/web/composables/chat/useChatPanelController';
import {
  formatChatMessageTime,
  initialsFromLabel,
  isOwnChatMessage,
} from '@/web/web/composables/chat/chatPanelLabels';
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
const messageListEl = ref<HTMLElement | null>(null);
const selfUserId = ref('');
const selfUsername = ref('');
let stopAuthWatch: (() => void) | undefined;
let peerSearchTimer: ReturnType<typeof setTimeout> | undefined;

const {
  sessions,
  messages,
  authorLabels,
  selectedChannelId,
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
  selectSession,
  clearSelectedSession,
  postBody,
  searchPeers,
  openChatWithPeer,
  onPanelOpenChange,
  refreshSessions,
} = useChatPanelController({ open, selfUserId });

watch(open, next => {
  void onPanelOpenChange(next);
});

// Re-resolve peer titles once auth identity is known (open may race ahead of selfUserId).
watch(selfUserId, (next, prev) => {
  if (!open.value) return;
  if (!next || next === prev) return;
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

function authorLabel(row: ChatMessageRow): string {
  const uid = String(row.AuthorUid || '').trim();
  if (!uid) return _t('Unknown');
  return authorLabels.value[uid] || uid;
}

function isOwn(row: ChatMessageRow): boolean {
  return isOwnChatMessage(row.AuthorUid, selfUserId.value, selfUsername.value);
}

async function onSubmitDraft(): Promise<void> {
  const body = draft.value.trim();
  if (!body || posting.value) return;
  composerError.value = '';
  try {
    await postBody(body);
    draft.value = '';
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

async function onPickPeer(peerId: string): Promise<void> {
  try {
    await openChatWithPeer(peerId);
  } catch {
    // error ref already set by controller
  }
}

onMounted(async () => {
  try {
    const { useAuthStore } = await import('@/auth/web/stores/auth');
    const authStore = useAuthStore();
    isAuthenticated.value = !!authStore.isAuthenticated;
    selfUserId.value = String(authStore.currentUser?.Id || authStore.identity?.userId || '').trim();
    selfUsername.value = String((authStore.currentUser as { Username?: string } | null)?.Username || '').trim();
    stopAuthWatch = authStore.$subscribe(() => {
      const next = !!authStore.isAuthenticated;
      selfUserId.value = String(authStore.currentUser?.Id || authStore.identity?.userId || '').trim();
      selfUsername.value = String(
        (authStore.currentUser as { Username?: string } | null)?.Username || ''
      ).trim();
      if (next === isAuthenticated.value) return;
      isAuthenticated.value = next;
      if (!next) open.value = false;
    });
  } catch {
    isAuthenticated.value = false;
  }
});

onUnmounted(() => {
  stopAuthWatch?.();
  stopAuthWatch = undefined;
  if (peerSearchTimer) clearTimeout(peerSearchTimer);
});
</script>
