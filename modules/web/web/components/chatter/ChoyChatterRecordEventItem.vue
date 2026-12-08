<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <Message
    class="choy-chatter-record-event"
    data-anchor="choy.chatter.record-event"
    :data-event-kind="eventKind"
    align="start"
  >
    <MessageAvatar class="self-start" aria-hidden="true">
      <Avatar :class="isLifecycle ? 'size-6' : 'size-8'">
        <AvatarImage v-if="authorAvatarSrc" :src="authorAvatarSrc" :alt="authorLabel" />
        <AvatarFallback class="text-xs font-medium">{{ initials }}</AvatarFallback>
      </Avatar>
    </MessageAvatar>
    <MessageContent class="flex-1 gap-1">
      <MessageHeader class="gap-1.5 px-0">
        <span
          :class="
            isLifecycle
              ? 'font-medium text-muted-foreground'
              : 'font-semibold text-foreground'
          "
        >
          {{ authorLabel }}
        </span>
        <time
          class="font-normal text-muted-foreground"
          :datetime="absoluteTime || undefined"
          :title="absoluteTime || undefined"
        >
          {{ relativeTime }}
        </time>
      </MessageHeader>

      <p
        v-if="isLifecycle"
        class="text-sm text-muted-foreground"
        data-anchor="choy.chatter.record-event.lifecycle"
      >
        {{ lifecycleSummary }}
      </p>

      <Bubble
        v-else-if="isAction"
        variant="outline"
        align="start"
        class="border-s-[3px] border-s-info bg-muted/40"
      >
        <BubbleContent class="wrap-break-word text-foreground/90">
          {{ actionSummary }}
        </BubbleContent>
      </Bubble>

      <Bubble
        v-else
        variant="outline"
        align="start"
        class="border-s-[3px] border-s-info bg-muted/40"
        :aria-label="updateAriaLabel"
      >
        <BubbleContent class="flex flex-col gap-1 text-foreground/90">
          <div
            v-for="(change, index) in changeLines"
            :key="`${change.field}:${index}`"
            class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5"
            data-anchor="choy.chatter.record-event.change"
          >
            <span class="font-medium text-foreground">{{ change.field }}</span>
            <!--
              Follow document direction: old at inline-start, new at inline-end.
              Mirror the arrow in RTL; isolate value text so Latin/numbers keep their script direction.
            -->
            <span
              class="inline-flex flex-wrap items-baseline gap-x-2"
              data-anchor="choy.chatter.record-event.change-values"
            >
              <span
                v-if="change.oldValue !== ''"
                class="text-muted-foreground line-through decoration-muted-foreground/50 [unicode-bidi:isolate]"
                dir="auto"
              >
                {{ change.oldValue }}
              </span>
              <span
                class="inline-block text-muted-foreground rtl:rotate-180"
                data-anchor="choy.chatter.record-event.change-arrow"
                aria-hidden="true"
              >→</span>
              <span class="[unicode-bidi:isolate]" dir="auto">{{ change.newValue }}</span>
            </span>
          </div>
        </BubbleContent>
      </Bubble>
    </MessageContent>
  </Message>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { ChatterRecordEventEntry } from './chatterTypes';
import {
  formatChoyRelativeTime,
  formatRecordEventSummary,
  listRecordEventChanges,
  resolveChoyChatterInitials,
} from './chatterHelpers';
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
    entry: ChatterRecordEventEntry;
    authorLabel: string;
    authorAvatarSrc?: string;
    fieldLabel?: (fieldName: string) => string;
    labels?: {
      created?: string;
      unlinked?: string;
      changed?: (field: string, oldValue: string, newValue: string) => string;
      action?: (name: string) => string;
      fieldFallback?: string;
      justNow?: string;
      minutesAgo?: (n: number) => string;
    };
  }>(),
  {
    authorAvatarSrc: '',
    labels: () => ({}),
    fieldLabel: undefined,
  },
);

const eventType = computed(() => String(props.entry.eventType || '').trim().toLowerCase());
const eventKind = computed(() => {
  if (eventType.value === 'create' || eventType.value === 'unlink') return 'lifecycle';
  if (eventType.value === 'action') return 'action';
  return 'update';
});
const isLifecycle = computed(() => eventKind.value === 'lifecycle');
const isAction = computed(() => eventKind.value === 'action');

const summaryLabels = computed(() => ({
  created: props.labels.created || 'Record created',
  unlinked: props.labels.unlinked || 'Record removed',
  changed:
    props.labels.changed ||
    ((field, oldValue, newValue) => `${field} changed from ${oldValue} to ${newValue}`),
  action: props.labels.action || (name => `Action: ${name}`),
  fieldFallback: props.labels.fieldFallback || 'Field',
}));

const timeParts = computed(() =>
  formatChoyRelativeTime(props.entry.at, {
    labels: {
      justNow: props.labels.justNow,
      minutesAgo: props.labels.minutesAgo,
    },
  }),
);
const relativeTime = computed(() => timeParts.value.relative);
const absoluteTime = computed(() => timeParts.value.absolute);

const changeLines = computed(() =>
  listRecordEventChanges(props.entry, summaryLabels.value.fieldFallback, props.fieldLabel),
);

const lifecycleSummary = computed(() =>
  formatRecordEventSummary(props.entry, summaryLabels.value, props.fieldLabel),
);
const actionSummary = computed(() => lifecycleSummary.value);
const updateAriaLabel = computed(() =>
  formatRecordEventSummary(props.entry, summaryLabels.value, props.fieldLabel),
);

const initials = computed(() => resolveChoyChatterInitials(props.authorLabel));
</script>
