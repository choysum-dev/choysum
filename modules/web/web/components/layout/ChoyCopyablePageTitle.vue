<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <!-- Empty / blank: plain heading, no copy affordance. -->
  <h1
    v-if="!canCopy"
    :id="id || undefined"
    data-slot="page-title"
    :class="cn(rootClass)"
  >
    {{ displayText }}
  </h1>
  <h1
    v-else
    :id="id || undefined"
    data-slot="page-title"
    data-testid="choy-copyable-page-title"
    tabindex="0"
    :aria-label="ariaLabel"
    :title="displayText"
    :class="
      cn(
        'choy-copyable-page-title inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5',
        rootClass,
      )
    "
    @click="onCopy"
    @keydown.enter.prevent="onCopy"
    @keydown.space.prevent="onCopy"
    @mouseenter="hovering = true"
    @mouseleave="hovering = false"
    @focus="hovering = true"
    @blur="hovering = false"
  >
    <!-- Fixed-width icon slot: idle opacity-0 so title text never shifts. -->
    <span
      class="choy-copyable-page-title__icon inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground transition-opacity"
      :class="iconVisible ? 'opacity-100' : 'opacity-0'"
      data-testid="choy-copyable-page-title-icon"
      aria-hidden="true"
    >
      <span v-if="copied" data-testid="choy-copyable-page-title-check" class="inline-flex">
        <Check class="size-3.5 text-foreground" />
      </span>
      <span v-else data-testid="choy-copyable-page-title-copy" class="inline-flex">
        <Copy class="size-3.5" />
      </span>
    </span>
    <span class="min-w-0 truncate">{{ displayText }}</span>
  </h1>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { Check, Copy } from 'lucide-vue-next';
import type { ClassValue } from '../../lib/utils';
import { cn } from '../../lib/utils';
import { createTranslate } from '@/web/web/i18n';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import { copyTextToClipboard } from '@/web/web/composables/copyTextToClipboard';

defineOptions({ name: 'ChoyCopyablePageTitle' });

const { _t } = createTranslate('web', { scope: 'web/components/layout/ChoyCopyablePageTitle' });

const props = withDefaults(
  defineProps<{
    text?: string | null;
    id?: string | null;
    class?: ClassValue;
  }>(),
  {
    text: '',
    id: undefined,
    class: undefined,
  },
);

const displayText = computed(() => String(props.text ?? '').trim());
const canCopy = computed(() => displayText.value !== '');
const rootClass = computed(() => props.class);

const hovering = ref(false);
const copied = ref(false);
let successTimer: ReturnType<typeof setTimeout> | undefined;

const iconVisible = computed(() => hovering.value || copied.value);
// Keep the page title in the accessible name; append copy/copied as the action hint.
const ariaLabel = computed(() =>
  copied.value
    ? `${displayText.value}. ${_t('Copied')}`
    : `${displayText.value}. ${_t('Copy')}`,
);

function clearSuccessTimer(): void {
  if (successTimer != null) {
    clearTimeout(successTimer);
    successTimer = undefined;
  }
}

async function onCopy(): Promise<void> {
  if (!canCopy.value) return;
  try {
    await copyTextToClipboard(displayText.value);
    const alreadyCopied = copied.value;
    copied.value = true;
    clearSuccessTimer();
    successTimer = setTimeout(() => {
      copied.value = false;
      successTimer = undefined;
    }, 1500);
    if (!alreadyCopied) {
      ChoyMessage.success(_t('Copied'));
    }
  } catch {
    clearSuccessTimer();
    copied.value = false;
    ChoyMessage.error(_t('Copy failed'));
  }
}

onBeforeUnmount(() => {
  clearSuccessTimer();
});
</script>
