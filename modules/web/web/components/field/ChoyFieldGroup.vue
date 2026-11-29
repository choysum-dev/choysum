<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { cn } from '../../lib/utils';

/**
 * Vertical field stack for command forms (login, setup, embedded dialogs).
 * Default gap is 0 so inline-error reserve owns inter-field rhythm.
 * Record Form sheets use ChoyGrid / ChoyCol instead — do not wrap those here.
 */
defineOptions({ name: 'ChoyFieldGroup' });

const props = defineProps<{
  class?: HTMLAttributes['class'];
}>();
</script>

<template>
  <div
    data-slot="choy-field-group"
    :class="cn('flex w-full flex-col gap-0', props.class)"
  >
    <slot />
  </div>
</template>
