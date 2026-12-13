<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div class="border-t border-border/70 p-3">
    <form class="w-full" @submit.prevent="emit('submit')">
      <div
        class="flex items-end gap-2 rounded-2xl border border-border/80 bg-muted/25 p-1.5"
        :class="
          variant === 'thread'
            ? 'focus-within:border-ring focus-within:ring-1 focus-within:ring-ring/40'
            : ''
        "
      >
        <slot v-if="showAttachmentSlot" name="attachments" />
        <Textarea
          :id="draftId"
          :name="draftName"
          ref="draftRef"
          :model-value="modelValue"
          rows="1"
          class="min-h-9 max-h-28 flex-1 resize-none border-0 bg-transparent px-2.5 py-2 shadow-none focus-visible:ring-0 [unicode-bidi:plaintext]"
          :placeholder="_t('Write a message…')"
          :disabled="posting"
          :aria-label="variant === 'thread' ? _t('Write a message…') : undefined"
          :data-test="draftTestId"
          @update:model-value="onModelValueUpdate"
          @keydown="onDraftKeydown"
        />
        <Button
          type="submit"
          size="icon-sm"
          class="mb-0.5 rounded-full"
          :disabled="posting || !modelValue.trim()"
          :aria-label="_t('Send')"
          :title="_t('Enter to send · Shift+Enter for a new line')"
          :data-test="sendTestId"
        >
          <ArrowUp class="size-4" />
        </Button>
      </div>
    </form>
    <p class="m-0 mt-1.5 text-[11px] text-muted-foreground" :data-test="hintTestId">
      {{ _t('Enter to send · Shift+Enter for a new line') }}
    </p>
    <p
      v-if="errorMessage"
      class="m-0 mt-1.5 text-xs text-destructive"
      role="alert"
    >
      {{ errorMessage }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { ArrowUp } from 'lucide-vue-next';
import { computed, nextTick, ref } from 'vue';
import Button from '../../vendor/ui/button/Button.vue';
import Textarea from '../../vendor/ui/textarea/Textarea.vue';
import { createTranslate } from '@/web/web/i18n';
import { useReactiveCollaborationCaps } from '@/web/web/platform/collaborationCaps';

const props = defineProps<{
  variant: 'discussion' | 'thread';
  modelValue: string;
  posting?: boolean;
  errorMessage?: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: string];
  submit: [];
}>();

function onModelValueUpdate(value: string | number | null | undefined): void {
  emit('update:modelValue', String(value ?? ''));
}

const { _t } = createTranslate('web', {
  scope: 'web/components/layout/chat/ChoyChatComposerShell',
});

const caps = useReactiveCollaborationCaps();
const showAttachmentSlot = computed(() => caps.value.document);

const draftId = props.variant === 'discussion' ? 'chat-comment-draft' : 'chat-draft';
const draftName = draftId;
const draftTestId = props.variant === 'discussion' ? 'chat-comment-draft' : 'chat-draft';
const sendTestId = props.variant === 'discussion' ? 'chat-comment-send' : 'chat-send';
const hintTestId = props.variant === 'discussion' ? 'chat-comment-send-hint' : 'chat-send-hint';
const draftRef = ref<unknown>(null);

function resolveFocusable(raw: unknown, fallbackSelector: string): HTMLElement | null {
  const host = raw && typeof raw === 'object' && '$el' in raw ? (raw as { $el?: unknown }).$el : raw;
  const tag =
    host && typeof host === 'object' ? String((host as { tagName?: unknown }).tagName || '').toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return host as HTMLElement;
  const el = host && typeof host === 'object' && 'querySelector' in host ? (host as HTMLElement) : null;
  const nested =
    (el?.querySelector?.('input, textarea') as HTMLElement | null) ||
    (document.querySelector(fallbackSelector) as HTMLElement | null);
  return nested;
}

async function focusDraft(): Promise<void> {
  await nextTick();
  resolveFocusable(draftRef.value, `[data-test=${draftTestId}]`)?.focus();
}

function onDraftKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  emit('submit');
}

defineExpose({ focusDraft });
</script>