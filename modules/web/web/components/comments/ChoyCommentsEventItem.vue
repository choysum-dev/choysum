<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <Message
    class="choy-comments-record-event gap-1.5"
    data-anchor="choy.comments.record-event"
    :data-event-kind="eventKind"
    align="start"
  >
    <MessageAvatar class="self-start" aria-hidden="true">
      <!-- !size-* beats Avatar kit default size-control (twMerge does not collide them). -->
      <Avatar :class="isLifecycle ? '!size-5' : '!size-7'">
        <AvatarImage v-if="authorAvatarSrc" :src="authorAvatarSrc" :alt="authorLabel" />
        <AvatarFallback class="text-[0.65rem] font-medium">{{ initials }}</AvatarFallback>
      </Avatar>
    </MessageAvatar>
    <MessageContent class="min-w-0 flex-1 gap-0.5">
      <MessageHeader class="gap-1 px-0 text-xs">
        <span
          :class="
            isLifecycle
              ? 'font-medium text-foreground'
              : 'font-semibold text-foreground'
          "
        >
          {{ authorLabel }}
        </span>
        <TooltipProvider :delay-duration="400">
          <Tooltip>
            <TooltipTrigger as-child>
              <time
                class="cursor-default font-normal text-muted-foreground underline-offset-2 hover:underline"
                :datetime="absoluteTime || undefined"
              >
                {{ relativeTime }}
              </time>
            </TooltipTrigger>
            <TooltipContent v-if="absoluteTime" side="top" :side-offset="4">
              {{ absoluteTime }}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </MessageHeader>

      <p
        v-if="isLifecycle"
        class="pb-1 text-xs text-foreground"
        data-anchor="choy.comments.record-event.lifecycle"
      >
        <!-- Absolute time stays on the header tooltip; avoid duplicating it here.
             pb-1 matches BubbleContent py-1 so lifecycle→next gap reads like update→update. -->
        <span class="font-medium">{{ lifecycleSummary }}</span>
      </p>

      <Bubble
        v-else-if="isAction"
        variant="outline"
        align="start"
        class="border-border/70 bg-muted/20"
      >
        <BubbleContent class="wrap-break-word px-2 py-1 text-xs text-foreground/80">
          {{ actionSummary }}
        </BubbleContent>
      </Bubble>

      <Bubble
        v-else
        variant="outline"
        align="start"
        class="border-border/70 bg-muted/20"
        :aria-label="updateAriaLabel"
      >
        <BubbleContent class="flex flex-col gap-0.5 px-2 py-1 text-xs text-foreground/80">
          <button
            v-if="canCollapse"
            type="button"
            class="self-start text-[0.7rem] font-medium text-muted-foreground hover:text-foreground"
            data-anchor="choy.comments.record-event.fold-toggle"
            @click="expanded = !expanded"
          >
            {{ foldToggleLabel }}
          </button>
          <div
            v-for="(change, index) in visibleChangeLines"
            :key="`${change.field}:${index}`"
            class="flex flex-wrap items-baseline gap-x-1.5 gap-y-0"
            data-anchor="choy.comments.record-event.change"
          >
            <span class="min-w-0 shrink-0 text-[0.7rem] font-semibold tracking-tight text-foreground">
              {{ change.field }}
            </span>
            <!--
              Follow document direction: old at inline-start, new at inline-end.
              Mirror the arrow in RTL; isolate value text so Latin/numbers keep their script direction.
            -->
            <span
              class="inline-flex min-w-0 flex-wrap items-baseline gap-x-1.5"
              data-anchor="choy.comments.record-event.change-values"
            >
              <span
                v-if="change.oldValue !== ''"
                class="rounded-sm bg-muted/60 px-1 py-px text-muted-foreground line-through decoration-muted-foreground/50 [unicode-bidi:isolate]"
                dir="auto"
              >
                {{ change.oldValue }}
              </span>
              <span
                class="inline-block text-muted-foreground rtl:rotate-180"
                data-anchor="choy.comments.record-event.change-arrow"
                aria-hidden="true"
              >→</span>
              <span
                class="rounded-sm bg-background px-1 py-px font-medium text-foreground [unicode-bidi:isolate]"
                dir="auto"
              >{{ change.newValue }}</span>
            </span>
          </div>
        </BubbleContent>
      </Bubble>
    </MessageContent>
  </Message>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type { CommentsRecordEventEntry } from './commentsTypes';
import {
  formatChoyRelativeTime,
  formatRecordEventSummary,
  listRecordEventChanges,
  resolveChoyCommentsInitials,
} from './commentsHelpers';
import Avatar from '../vendor/ui/avatar/Avatar.vue';
import AvatarFallback from '../vendor/ui/avatar/AvatarFallback.vue';
import AvatarImage from '../vendor/ui/avatar/AvatarImage.vue';
import Bubble from '../vendor/ui/bubble/Bubble.vue';
import BubbleContent from '../vendor/ui/bubble/BubbleContent.vue';
import Message from '../vendor/ui/message/Message.vue';
import MessageAvatar from '../vendor/ui/message/MessageAvatar.vue';
import MessageContent from '../vendor/ui/message/MessageContent.vue';
import MessageHeader from '../vendor/ui/message/MessageHeader.vue';
import Tooltip from '../vendor/ui/tooltip/Tooltip.vue';
import TooltipContent from '../vendor/ui/tooltip/TooltipContent.vue';
import TooltipProvider from '../vendor/ui/tooltip/TooltipProvider.vue';
import TooltipTrigger from '../vendor/ui/tooltip/TooltipTrigger.vue';

const COLLAPSE_AFTER = 3;

const props = withDefaults(
  defineProps<{
    entry: CommentsRecordEventEntry;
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
      showMoreFields?: (n: number) => string;
      showFewerFields?: string;
    };
  }>(),
  {
    authorAvatarSrc: '',
    labels: () => ({}),
    fieldLabel: undefined,
  },
);

const expanded = ref(false);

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
const canCollapse = computed(() => changeLines.value.length > COLLAPSE_AFTER);
const visibleChangeLines = computed(() =>
  canCollapse.value && !expanded.value
    ? changeLines.value.slice(0, COLLAPSE_AFTER)
    : changeLines.value,
);
const foldToggleLabel = computed(() => {
  if (expanded.value) return props.labels.showFewerFields || 'Show fewer fields';
  const hidden = Math.max(0, changeLines.value.length - COLLAPSE_AFTER);
  return props.labels.showMoreFields?.(hidden) || `Show ${hidden} more fields`;
});

const lifecycleSummary = computed(() =>
  formatRecordEventSummary(props.entry, summaryLabels.value, props.fieldLabel),
);
const actionSummary = computed(() => lifecycleSummary.value);
const updateAriaLabel = computed(() =>
  formatRecordEventSummary(props.entry, summaryLabels.value, props.fieldLabel),
);

const initials = computed(() => resolveChoyCommentsInitials(props.authorLabel));
</script>
