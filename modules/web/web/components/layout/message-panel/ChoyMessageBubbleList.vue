<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div
    class="flex min-h-full flex-col gap-3"
    :class="variant === 'thread' && messageCount === 0 && !loading ? 'justify-center' : 'justify-end'"
  >
    <div v-if="showLoadingSpinner" class="flex justify-center py-6">
      <ChoySpinner :label="_t('Loading...')" />
    </div>
    <ChoyEmpty
      v-else-if="variant === 'thread' && messageCount === 0"
      class="w-full border-none py-6"
      :title="_t('No messages yet')"
      :description="_t('Say hello to start the thread.')"
    />
    <p
      v-else-if="variant === 'discussion' && messageCount === 0"
      class="m-0 py-6 text-center text-xs text-muted-foreground"
    >
      {{ _t('No messages yet') }}
    </p>
    <template v-else>
      <div
        v-if="hasOlder || loadMoreError"
        class="flex flex-col items-center gap-1 py-1"
        :data-test="loadOlderTestId"
      >
        <p
          v-if="loadMoreError"
          class="m-0 text-center text-xs text-destructive"
          :data-test="loadOlderErrorTestId"
        >
          {{ loadMoreError }}
        </p>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          class="h-7 text-xs"
          :data-test="loadOlderBtnTestId"
          :disabled="loadingOlder"
          @click="onLoadOlderClick"
        >
          {{
            loadingOlder
              ? _t('Loading...')
              : loadMoreError
                ? _t('Retry')
                : _t('Load earlier messages')
          }}
        </Button>
      </div>
      <template v-for="item in timeline" :key="timelineKey(item)">
        <div
          v-if="timelineIsDay(item)"
          class="flex items-center justify-center py-1"
          :data-test="daySeparatorTestId"
        >
          <span class="rounded-full bg-muted px-2.5 py-0.5 text-[10px] font-medium text-muted-foreground">
            {{ dayHeading(timelineDayAt(item)) }}
          </span>
        </div>
        <div
          v-else
          class="flex w-full gap-2"
          :class="isOwn(timelineMessage(item)) ? 'justify-end' : 'justify-start'"
          :data-test="`${messageTestPrefix}-${timelineMessage(item).Id}`"
        >
          <Avatar v-if="!isOwn(timelineMessage(item))" class="mt-0.5 size-7 shrink-0">
            <AvatarFallback class="bg-muted text-[10px] font-medium">
              {{ initialsFromLabel(getAuthorLabel(timelineMessage(item))) }}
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
                  ? 'rounded-ee-md bg-primary/90 text-primary-foreground'
                  : 'rounded-es-md bg-muted text-foreground'
              "
            >
              <button
                v-if="showAuthorButton(timelineMessage(item))"
                type="button"
                class="mb-0.5 border-0 bg-transparent p-0 text-[11px] font-medium text-muted-foreground underline-offset-2 hover:underline"
                :data-test="`${authorTestPrefix}-${timelineMessage(item).AuthorUid}`"
                        @click="onAuthorClick(String(timelineMessage(item).AuthorUid || ''))"
              >
                <bdi>{{ getAuthorLabel(timelineMessage(item)) }}</bdi>
              </button>
              <span
                v-else-if="showAuthorPlain(timelineMessage(item))"
                class="mb-0.5 text-[11px] font-medium text-muted-foreground"
              >
                <bdi>{{ getAuthorLabel(timelineMessage(item)) }}</bdi>
              </span>
              <div class="whitespace-pre-wrap break-words">
                <bdi class="block">{{ timelineMessage(item).Body || '' }}</bdi>
              </div>
            </div>
            <span class="px-1 text-[10px] text-muted-foreground">
              {{ formatChatMessageTime(timelineMessage(item).CreatedAt) }}
            </span>
          </div>
        </div>
      </template>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import ChoyEmpty from '../ChoyEmpty.vue';
import ChoySpinner from '../ChoySpinner.vue';
import Button from '../../vendor/ui/button/Button.vue';
import { Avatar, AvatarFallback } from '../../vendor/ui/avatar';
import { createTranslate } from '@/web/web/i18n';
import type { MessagePanelMessageRow } from '@/web/web/composables/message-panel/messagePanelStores';
import {
  classifyChatDay,
  formatChatDayOther,
  formatChatMessageTime,
  initialsFromLabel,
  type ChatTimelineItem,
} from '@/web/web/composables/message-panel/messagePanelLabels';

const props = defineProps<{
  variant: 'discussion' | 'thread';
  timeline: ChatTimelineItem<MessagePanelMessageRow>[];
  messageCount: number;
  loading?: boolean;
  hasOlder?: boolean;
  loadingOlder?: boolean;
  loadMoreError?: string;
  /** Thread: show inbound author chip when not direct chat. */
  showInboundAuthor?: boolean;
  /** Discussion: author chip is a button when channel caps allow. */
  allowPeerChannel?: boolean;
  getAuthorLabel: (row: MessagePanelMessageRow) => string;
  isOwn: (row: MessagePanelMessageRow) => boolean;
}>();

const emit = defineEmits<{
  loadOlder: [];
  authorClick: [authorUid: string];
}>();

function onLoadOlderClick(): void {
  emit('loadOlder');
}

function onAuthorClick(authorUid: string): void {
  emit('authorClick', authorUid);
}

const { _t } = createTranslate('web', {
  scope: 'web/components/layout/message-panel/ChoyMessageBubbleList',
});

const showLoadingSpinner = computed(() => {
  if (!props.loading) return false;
  if (props.variant === 'discussion') return true;
  return props.messageCount === 0;
});

const loadOlderTestId = props.variant === 'discussion' ? 'chat-comment-load-older' : 'chat-load-older';
const loadOlderErrorTestId =
  props.variant === 'discussion' ? 'chat-comment-load-older-error' : 'chat-load-older-error';
const loadOlderBtnTestId =
  props.variant === 'discussion' ? 'chat-comment-load-older-btn' : 'chat-load-older-btn';
const daySeparatorTestId =
  props.variant === 'discussion' ? 'chat-comment-day-separator' : 'chat-day-separator';
const messageTestPrefix = props.variant === 'discussion' ? 'chat-comment-message' : 'chat-message';
const authorTestPrefix = props.variant === 'discussion' ? 'chat-comment-author' : 'chat-author';

function showAuthorButton(row: MessagePanelMessageRow): boolean {
  const uid = String(row.AuthorUid || '').trim();
  if (!uid || props.isOwn(row)) return false;
  if (props.variant === 'discussion') {
    return Boolean(props.allowPeerChannel);
  }
  return Boolean(props.showInboundAuthor);
}

function showAuthorPlain(row: MessagePanelMessageRow): boolean {
  if (props.variant !== 'discussion') return false;
  const uid = String(row.AuthorUid || '').trim();
  return Boolean(uid && !props.isOwn(row) && !props.allowPeerChannel);
}

function dayHeading(at: string | number | Date): string {
  const kind = classifyChatDay(at);
  if (kind === 'today') return _t('Today');
  if (kind === 'yesterday') return _t('Yesterday');
  return formatChatDayOther(at) || _t('Today');
}

function timelineKey(item: ChatTimelineItem<MessagePanelMessageRow>): string {
  if (item.kind === 'day') return `day:${item.key}`;
  return `msg:${String(item.row.Id ?? '')}`;
}

function timelineIsDay(item: ChatTimelineItem<MessagePanelMessageRow>): boolean {
  return item.kind === 'day';
}

function timelineDayAt(item: ChatTimelineItem<MessagePanelMessageRow>): string | number | Date {
  return item.kind === 'day' ? item.at : '';
}

function timelineMessage(item: ChatTimelineItem<MessagePanelMessageRow>): MessagePanelMessageRow {
  if (item.kind === 'message') return item.row;
  return {};
}
</script>