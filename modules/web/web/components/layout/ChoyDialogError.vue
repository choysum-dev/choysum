<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { computed } from 'vue';
import { cn } from '../../lib/utils';

defineOptions({ name: 'ChoyDialogError' });

const props = withDefaults(
  defineProps<{
    class?: HTMLAttributes['class'];
    /** When empty and no default slot content would render, the banner is omitted. */
    message?: string;
    /** destructive = failure; success = completed; warning = soft non-blocking notice. */
    variant?: 'destructive' | 'success' | 'warning';
  }>(),
  {
    message: '',
    variant: 'destructive',
  },
);

const text = computed(() => String(props.message || '').trim());
const hasMessage = computed(() => text.value.length > 0);
</script>

<template>
  <div
    v-if="hasMessage || $slots.default"
    role="alert"
    data-slot="choy-dialog-error"
    data-testid="choy-dialog-error"
    :data-variant="variant"
    :class="
      cn(
        'text-sm',
        variant === 'success'
          ? 'text-success'
          : variant === 'warning'
            ? 'text-warning'
            : 'text-destructive',
        props.class,
      )
    "
  >
    <slot>{{ text }}</slot>
  </div>
</template>
