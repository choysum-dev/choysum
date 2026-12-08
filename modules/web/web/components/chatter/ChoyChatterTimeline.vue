<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div class="choy-chatter-timeline" data-anchor="choy.chatter.timeline">
    <div
      v-if="loading && entries.length === 0 && !error"
      class="flex justify-center px-3 py-6"
    >
      <ChoySpinner :label="loadingLabel || 'Loading activity...'" />
    </div>
    <div
      v-else-if="error"
      class="px-3 py-4 text-center text-sm text-destructive"
      role="alert"
    >
      {{ error }}
    </div>
    <ChoyEmpty
      v-else-if="entries.length === 0"
      class="w-full border-none"
      :description="emptyLabel || 'No activity yet'"
    />
    <template v-else>
      <div
        v-if="hasMoreOlder || loadMoreError"
        class="flex flex-col items-center gap-1 py-1"
      >
        <p
          v-if="loadMoreError"
          class="px-3 text-center text-xs text-destructive"
          role="alert"
          data-anchor="choy.chatter.timeline.load-more-error"
        >
          {{ loadMoreError }}
        </p>
        <button
          v-if="hasMoreOlder"
          type="button"
          class="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:pointer-events-none disabled:opacity-60"
          data-anchor="choy.chatter.timeline.load-more"
          :disabled="loadingMore"
          @click="emit('loadMore')"
        >
          {{ loadingMore ? (loadingMoreLabel || 'Loading...') : (loadMoreLabel || 'Load earlier activity') }}
        </button>
      </div>
      <MessageScrollerProvider
        auto-scroll
        default-scroll-position="end"
      >
        <!-- Override kit size-full / flex-grow so a short feed does not stretch into empty space. -->
        <MessageScroller class="!h-auto max-h-[28rem] w-full min-h-0 shrink-0 grow-0">
          <!-- overscroll-y-auto: allow scroll chaining to the form when the timeline hits top/bottom (kit default is overscroll-contain). -->
          <MessageScrollerViewport class="!h-auto max-h-[28rem] overscroll-y-auto px-0.5">
            <MessageScrollerContent class="flex flex-col gap-1.5 py-0.5">
              <MessageScrollerItem
                v-for="entry in entries"
                :key="`${entry.kind}:${entry.id}`"
                :message-id="`${entry.kind}:${entry.id}`"
              >
                <ChoyChatterMessageItem
                  v-if="entry.kind === 'message'"
                  :entry="entry"
                  :author-label="resolveAuthorLabel(entry.authorUid)"
                  :author-avatar-src="resolveAuthorAvatar(entry.authorUid)"
                  :just-now-label="recordEventLabels.justNow"
                  :minutes-ago-label="recordEventLabels.minutesAgo"
                />
                <ChoyChatterRecordEventItem
                  v-else
                  :entry="entry"
                  :author-label="resolveAuthorLabel(entry.actorId)"
                  :author-avatar-src="resolveAuthorAvatar(entry.actorId)"
                  :field-label="resolveFieldLabel"
                  :labels="recordEventLabels"
                />
              </MessageScrollerItem>
            </MessageScrollerContent>
          </MessageScrollerViewport>
        </MessageScroller>
      </MessageScrollerProvider>
    </template>
  </div>
</template>

<script setup lang="ts">
import type { ChatterTimelineEntry } from './chatterTypes';
import { resolveChoyChatterAuthorLabel } from './chatterHelpers';
import ChoyChatterRecordEventItem from './ChoyChatterRecordEventItem.vue';
import ChoyChatterMessageItem from './ChoyChatterMessageItem.vue';
import ChoyEmpty from '../layout/ChoyEmpty.vue';
import ChoySpinner from '../layout/ChoySpinner.vue';
import MessageScroller from '../vendor/ui/message-scroller/MessageScroller.vue';
import MessageScrollerContent from '../vendor/ui/message-scroller/MessageScrollerContent.vue';
import MessageScrollerItem from '../vendor/ui/message-scroller/MessageScrollerItem.vue';
import MessageScrollerProvider from '../vendor/ui/message-scroller/MessageScrollerProvider.vue';
import MessageScrollerViewport from '../vendor/ui/message-scroller/MessageScrollerViewport.vue';

withDefaults(
  defineProps<{
    entries?: ChatterTimelineEntry[];
    loading?: boolean;
    loadingMore?: boolean;
    hasMoreOlder?: boolean;
    loadMoreError?: string | null;
    error?: string | null;
    resolveAuthorLabel?: (userId: string | null | undefined) => string;
    resolveAuthorAvatar?: (userId: string | null | undefined) => string;
    resolveFieldLabel?: (fieldName: string) => string;
    recordEventLabels?: {
      created?: string;
      unlinked?: string;
      changed?: (field: string, oldValue: string, newValue: string) => string;
      action?: (name: string) => string;
      fieldFallback?: string;
      justNow?: string;
      minutesAgo?: (n: number) => string;
      showMoreFields?: (n: number) => string;
      showFewerFields?: string;
    };
    loadingLabel?: string;
    loadingMoreLabel?: string;
    loadMoreLabel?: string;
    emptyLabel?: string;
  }>(),
  {
    entries: () => [],
    loading: false,
    loadingMore: false,
    hasMoreOlder: false,
    loadMoreError: null,
    error: null,
    resolveAuthorLabel: (userId: string | null | undefined) =>
      resolveChoyChatterAuthorLabel(userId),
    resolveAuthorAvatar: () => '',
    resolveFieldLabel: (fieldName: string) => fieldName,
    recordEventLabels: () => ({}),
  },
);

const emit = defineEmits<{
  loadMore: [];
}>();
</script>
