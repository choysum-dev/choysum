<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div
    class="choy-comments-composer flex flex-col gap-1.5"
    data-anchor="choy.comments.composer"
    :data-expanded="isExpanded ? 'true' : 'false'"
  >
    <!--
      Soft panel: idle is one short row; focus / draft / posting expands height
      and reveals the post toolbar. Fill for focus uses sheet card color.
    -->
    <div
      class="rounded-md border border-border/80 bg-transparent transition-[border-color,background-color,box-shadow,padding] focus-within:border-ring focus-within:bg-card"
      :class="isExpanded ? 'p-2.5' : 'px-2.5 py-1.5'"
      data-anchor="choy.comments.composer.panel"
      @mousedown="onPanelMouseDown"
    >
      <Textarea
        :id="fieldId"
        name="choy_comments_body"
        autocomplete="off"
        :model-value="body"
        :rows="isExpanded ? 2 : 1"
        :placeholder="resolvedPlaceholder"
        :aria-label="resolvedPlaceholder"
        :aria-expanded="isExpanded"
        :disabled="posting || disabled"
        :class="
          isExpanded
            ? 'min-h-[2.5rem] resize-y'
            : 'min-h-control h-control resize-none'
        "
        class="border-0 bg-transparent p-0 shadow-none focus-visible:border-transparent focus-visible:ring-0"
        @update:model-value="body = $event"
        @focus="onFocus"
        @blur="onBlur"
        @keydown.ctrl.enter="!$event.isComposing && ($event.preventDefault(), submit())"
        @keydown.meta.enter="!$event.isComposing && ($event.preventDefault(), submit())"
      />
      <div
        v-if="isExpanded"
        class="mt-2 flex items-center justify-between gap-2"
        data-anchor="choy.comments.composer.toolbar"
      >
        <span class="text-xs text-muted-foreground" data-anchor="choy.comments.composer.shortcut">
          {{ shortcutHint }}
        </span>
        <ChoyAction
          size="sm"
          :disabled="disabled || !canSubmit"
          :busy="posting"
          @execute="submit"
        >
          {{ posting ? postingLabel : resolvedPostLabel }}
        </ChoyAction>
      </div>
    </div>
    <p
      v-if="error"
      class="m-0 text-xs text-destructive"
      role="alert"
    >
      {{ error }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue';
import ChoyAction from '../button/ChoyAction.vue';
import Textarea from '../vendor/ui/textarea/Textarea.vue';
import { createTranslate } from '@/web/web/i18n';
import { isConnectivityUnreachable } from '@/web/web/stores/connectivityStore';

/**
 * Comment composer: local draft only; emits post with trimmed body.
 * Idle = compact single row; expands on focus (or while draft/posting).
 */
const props = withDefaults(
  defineProps<{
    disabled?: boolean;
    posting?: boolean;
    error?: string | null;
    placeholder?: string;
    postLabel?: string;
  }>(),
  {
    disabled: false,
    posting: false,
    error: null,
    placeholder: undefined,
    postLabel: undefined,
  },
);

const emit = defineEmits<{
  post: [body: string];
}>();

const { _t } = createTranslate('web', { scope: 'web/components/comments/ChoyCommentComposer' });

const fieldId = useId();
const body = ref('');
const focused = ref(false);

const canSubmit = computed(() => body.value.trim().length > 0);
/** Keep expanded while typing, posting, or focused — collapse only when idle empty. */
const isExpanded = computed(
  () => focused.value || canSubmit.value || props.posting === true,
);
const resolvedPlaceholder = computed(() => props.placeholder?.trim() || _t('Write a comment...'));
const resolvedPostLabel = computed(() => props.postLabel?.trim() || _t('Post'));
const postingLabel = computed(() => _t('Posting…'));

/** Prefer ⌘ on Apple platforms; Ctrl elsewhere. */
const shortcutHint = computed(() => {
  const apple =
    typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPad|iPod/i.test(String(navigator.platform || navigator.userAgent || ''));
  return apple ? _t('⌘+Enter to post') : _t('Ctrl+Enter to post');
});

function onFocus(): void {
  focused.value = true;
}

function onBlur(): void {
  focused.value = false;
}

function focusField(): void {
  void nextTick(() => {
    (document.getElementById(fieldId) as HTMLTextAreaElement | null)?.focus();
  });
}

/** Clicking padding around the textarea still expands and focuses the field. */
function onPanelMouseDown(event: MouseEvent): void {
  if (props.disabled || props.posting) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('button, a, [role="button"]')) return;
  if (target?.tagName === 'TEXTAREA') {
    focused.value = true;
    return;
  }
  focused.value = true;
  focusField();
}

function submit(): void {
  const text = body.value.trim();
  // Match Post ActionButton: keyboard Ctrl/Cmd+Enter must not bypass offline gate.
  if (!text || props.posting || props.disabled || isConnectivityUnreachable()) return;
  emit('post', text);
}

/** Clears the draft after the host accepts a successful post. */
function clear(): void {
  body.value = '';
  focused.value = false;
}

/** Test/host helper: set the draft body without relying on DOM v-model. */
function setDraft(text: string): void {
  body.value = String(text ?? '');
}

defineExpose({ clear, submit, setDraft });
</script>
