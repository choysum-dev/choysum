<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <Message
    class="choy-comments-message"
    data-anchor="choy.comments.message"
    align="start"
  >
    <MessageAvatar class="self-start" aria-hidden="true">
      <Avatar class="size-8">
        <AvatarImage v-if="authorAvatarSrc" :src="authorAvatarSrc" :alt="authorLabel" />
        <AvatarFallback class="text-xs font-medium">{{ initials }}</AvatarFallback>
      </Avatar>
    </MessageAvatar>
    <MessageContent class="flex-1 gap-1">
      <MessageHeader class="gap-1.5 px-0">
        <button
          v-if="entry.authorUid && canOpenAuthorChat"
          type="button"
          class="border-0 bg-transparent p-0 font-semibold text-foreground underline-offset-2 hover:underline"
          data-anchor="choy.comments.message.author"
          @click="openPeerChannel"
        >
          {{ authorLabel }}
        </button>
        <span v-else class="font-semibold text-foreground">{{ authorLabel }}</span>
        <time
          class="font-normal text-muted-foreground"
          :datetime="absoluteTime || undefined"
          :title="absoluteTime || undefined"
        >
          {{ relativeTime }}
        </time>
      </MessageHeader>
      <Bubble variant="outline" align="start">
        <BubbleContent class="whitespace-pre-wrap wrap-break-word">
          {{ entry.body }}
        </BubbleContent>
      </Bubble>
    </MessageContent>
  </Message>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { CommentMessageEntry } from './commentsTypes';
import { formatChoyRelativeTime, resolveChoyCommentsInitials } from './commentsHelpers';
import { requestOpenMessagePanel } from '@/web/web/composables/message-panel/messagePanelBus';
import { useReactiveCollaborationCaps } from '@/web/web/platform/collaborationCaps';
import Avatar from '../vendor/ui/avatar/Avatar.vue';
import AvatarFallback from '../vendor/ui/avatar/AvatarFallback.vue';
import AvatarImage from '../vendor/ui/avatar/AvatarImage.vue';
import Bubble from '../vendor/ui/bubble/Bubble.vue';
import BubbleContent from '../vendor/ui/bubble/BubbleContent.vue';
import Message from '../vendor/ui/message/Message.vue';
import MessageAvatar from '../vendor/ui/message/MessageAvatar.vue';
import MessageContent from '../vendor/ui/message/MessageContent.vue';
import MessageHeader from '../vendor/ui/message/MessageHeader.vue';

const props = withDefaults(
  defineProps<{
    entry: CommentMessageEntry;
    authorLabel: string;
    authorAvatarSrc?: string;
    justNowLabel?: string;
    minutesAgoLabel?: (n: number) => string;
  }>(),
  {
    authorAvatarSrc: '',
    justNowLabel: undefined,
    minutesAgoLabel: undefined,
  },
);

const caps = useReactiveCollaborationCaps();
const canOpenAuthorChat = computed(() => caps.value.channels);

const timeParts = computed(() =>
  formatChoyRelativeTime(props.entry.at, {
    labels: {
      justNow: props.justNowLabel,
      minutesAgo: props.minutesAgoLabel,
    },
  }),
);
const relativeTime = computed(() => timeParts.value.relative);
const absoluteTime = computed(() => timeParts.value.absolute);
const initials = computed(() => resolveChoyCommentsInitials(props.authorLabel));

function openPeerChannel(): void {
  if (!caps.value.channels) return;
  const peerUserId = String(props.entry.authorUid || '').trim();
  if (!peerUserId) return;
  requestOpenMessagePanel({ peerUserId });
}
</script>
