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
    <ChoySheet v-if="isAuthenticated" v-model:open="open">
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
        class="choy-chat-panel flex w-[min(24rem,100vw)] flex-col gap-0 p-0 sm:max-w-sm"
      >
        <ChoySheetHeader class="border-b border-border px-4 py-3 text-start">
          <ChoySheetTitle>{{ _t('Chat') }}</ChoySheetTitle>
          <ChoySheetDescription class="sr-only">
            {{ _t('Sessions and messages') }}
          </ChoySheetDescription>
        </ChoySheetHeader>

        <Tabs v-model="panelTab" class="flex min-h-0 flex-1 flex-col">
          <TabsList class="mx-3 mt-2 grid w-auto grid-cols-2">
            <TabsTrigger value="messages">{{ _t('Messages') }}</TabsTrigger>
            <TabsTrigger value="assistant">{{ _t('Assistant') }}</TabsTrigger>
          </TabsList>

          <TabsContent
            value="messages"
            class="mt-0 flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
          >
            <div class="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
              <span class="text-xs text-muted-foreground">{{ _t('Sessions') }}</span>
              <ChoyAction
                as="button"
                size="sm"
                variant="link"
                data-test="chat-open-new"
                @execute="showOpenChat = !showOpenChat"
              >
                {{ _t('New chat') }}
              </ChoyAction>
            </div>

            <div
              v-if="showOpenChat"
              class="flex flex-col gap-2 border-b border-border px-3 py-2"
              data-test="chat-open-form"
            >
              <Input
                v-model="peerUserIdDraft"
                :placeholder="_t('Peer user id')"
                data-test="chat-peer-user-id"
                :disabled="opening"
                @keydown.enter.prevent="onOpenChat"
              />
              <div class="flex justify-end gap-2">
                <ChoyAction
                  as="button"
                  size="sm"
                  variant="ghost"
                  :disabled="opening"
                  @execute="showOpenChat = false"
                >
                  {{ _t('Cancel') }}
                </ChoyAction>
                <ChoyAction
                  as="button"
                  size="sm"
                  data-test="chat-open-submit"
                  :busy="opening"
                  :disabled="!peerUserIdDraft.trim()"
                  @execute="onOpenChat"
                >
                  {{ _t('Open') }}
                </ChoyAction>
              </div>
            </div>

            <div class="grid min-h-0 flex-1 grid-rows-[minmax(0,9rem)_minmax(0,1fr)]">
              <div
                class="overflow-y-auto border-b border-border"
                data-test="chat-session-list"
              >
                <div v-if="loadingSessions" class="flex justify-center p-3">
                  <ChoySpinner :label="_t('Loading...')" />
                </div>
                <ChoyEmpty
                  v-else-if="sessions.length === 0"
                  class="w-full border-none p-3"
                  :description="_t('No conversations yet')"
                />
                <button
                  v-for="item in sessions"
                  :key="item.memberId"
                  type="button"
                  class="flex w-full flex-col gap-0.5 border-0 bg-transparent px-3 py-2 text-start text-sm hover:bg-muted/60"
                  :class="
                    item.channelId === selectedChannelId ? 'bg-primary/10 text-foreground' : 'text-foreground'
                  "
                  :data-test="`chat-session-${item.channelId}`"
                  @click="selectSession(item.channelId)"
                >
                  <span class="truncate font-medium">{{ item.label }}</span>
                  <span class="truncate text-xs text-muted-foreground">{{ item.channelType }}</span>
                </button>
              </div>

              <div class="flex min-h-0 flex-col" data-test="chat-thread">
                <div
                  v-if="!selectedChannelId"
                  class="flex flex-1 items-center justify-center p-3 text-sm text-muted-foreground"
                >
                  {{ _t('Select a conversation') }}
                </div>
                <template v-else>
                  <div class="min-h-0 flex-1 overflow-y-auto px-3 py-2" data-test="chat-message-list">
                    <div v-if="loadingThread" class="flex justify-center p-3">
                      <ChoySpinner :label="_t('Loading...')" />
                    </div>
                    <ChoyEmpty
                      v-else-if="messages.length === 0"
                      class="w-full border-none p-3"
                      :description="_t('No messages yet')"
                    />
                    <div
                      v-for="row in messages"
                      :key="String(row.Id)"
                      class="mb-2 rounded-md bg-muted/40 px-2.5 py-1.5 text-sm"
                      :data-test="`chat-message-${row.Id}`"
                    >
                      <div class="text-[11px] text-muted-foreground">
                        {{ authorLabel(row) }}
                      </div>
                      <div class="whitespace-pre-wrap break-words">{{ row.Body || '' }}</div>
                    </div>
                  </div>
                  <div class="border-t border-border p-3">
                    <ChoyCommentComposer
                      ref="composerRef"
                      :posting="posting"
                      :error="composerError"
                      :placeholder="_t('Write a message…')"
                      :post-label="_t('Send')"
                      @post="onPost"
                    />
                  </div>
                </template>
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
          </TabsContent>

          <TabsContent value="assistant" class="mt-0 flex flex-1 flex-col p-4">
            <ChoyEmpty
              class="w-full border-none"
              :description="_t('Assistant is not available yet')"
            />
          </TabsContent>
        </Tabs>
      </ChoySheetContent>
    </ChoySheet>
  </div>
</template>

<script setup lang="ts">
import { MessageSquare } from 'lucide-vue-next';
import { onMounted, onUnmounted, ref, watch } from 'vue';
import ChoyAction from '../button/ChoyAction.vue';
import ChoyCommentComposer from '../comments/ChoyCommentComposer.vue';
import ChoyEmpty from './ChoyEmpty.vue';
import ChoySpinner from './ChoySpinner.vue';
import Input from '../vendor/ui/input/Input.vue';
import Tabs from '../vendor/ui/tabs/Tabs.vue';
import TabsContent from '../vendor/ui/tabs/TabsContent.vue';
import TabsList from '../vendor/ui/tabs/TabsList.vue';
import TabsTrigger from '../vendor/ui/tabs/TabsTrigger.vue';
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
const composerRef = ref<{ clear?: () => void } | null>(null);
let stopAuthWatch: (() => void) | undefined;

const {
  sessions,
  messages,
  selectedChannelId,
  loadingSessions,
  loadingThread,
  posting,
  opening,
  error,
  peerUserIdDraft,
  showOpenChat,
  panelTab,
  selectSession,
  postBody,
  openChatWithPeer,
  onPanelOpenChange,
} = useChatPanelController({ open });

watch(open, next => {
  void onPanelOpenChange(next);
});

function authorLabel(row: ChatMessageRow): string {
  const uid = String(row.AuthorUid || '').trim();
  return uid || _t('Unknown');
}

async function onPost(body: string): Promise<void> {
  composerError.value = '';
  try {
    await postBody(body);
    composerRef.value?.clear?.();
  } catch (err) {
    composerError.value = err instanceof Error ? err.message : String(err);
  }
}

async function onOpenChat(): Promise<void> {
  try {
    await openChatWithPeer(peerUserIdDraft.value);
  } catch {
    // error ref already set by controller
  }
}

onMounted(async () => {
  try {
    const { useAuthStore } = await import('@/auth/web/stores/auth');
    const authStore = useAuthStore();
    isAuthenticated.value = !!authStore.isAuthenticated;
    stopAuthWatch = authStore.$subscribe(() => {
      const next = !!authStore.isAuthenticated;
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
});
</script>
