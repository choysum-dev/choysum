<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<!--
  Optional Form sheet chrome (sibling of ChoySection, not nested in one):
  editable primary title (left) + related stats (right).
  Action-bar titleProp remains navigation chrome; #title is the business field.
-->
<template>
  <div
    data-anchor="choy.form.sheet-header"
    data-testid="choy-form-sheet-header"
    :class="cn('mb-2 flex flex-col gap-3 sm:flex-row sm:items-start', props.class)"
  >
    <div
      v-if="$slots.title"
      data-slot="choy-form-sheet-title"
      data-testid="choy-form-sheet-title"
      class="choy-form-sheet-title order-2 min-w-0 w-full flex-1 sm:order-1"
    >
      <slot name="title" />
    </div>
    <div
      v-if="$slots.stats"
      data-slot="choy-form-sheet-stats"
      data-testid="choy-form-sheet-stats"
      class="choy-form-sheet-stats order-1 w-full sm:order-2 sm:ms-auto sm:w-auto sm:shrink-0"
    >
      <slot name="stats" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { cn, type ClassValue } from '../../lib/utils';

defineOptions({ name: 'ChoyFormSheetHeader' });

/**
 * Sheet header row for Form identity: #title (primary editable label) and optional #stats.
 */
const props = defineProps<{
  class?: ClassValue;
}>();

defineSlots<{
  title?(): any;
  stats?(): any;
}>();
</script>

<style scoped>
/*
  Title slot hosts a hide-label field: enlarge display + edit chrome like Odoo sheet name.
  Width comes from ChoyFieldBase fitWidth on the title field — not from this header.
*/
.choy-form-sheet-title :deep([data-slot='field'].choy-field-base) {
  gap: 0;
}

.choy-form-sheet-title :deep(.choy-field-display-text),
.choy-form-sheet-title :deep(.choy-varchar-display) {
  font-size: 1.5rem;
  line-height: 1.3;
  font-weight: 600;
  white-space: normal;
  overflow: visible;
  text-overflow: clip;
  max-width: none;
}

.choy-form-sheet-title :deep(.choy-varchar-input-wrap),
.choy-form-sheet-title :deep(input),
.choy-form-sheet-title :deep([data-slot='input']) {
  height: auto;
  min-height: 2.25rem;
  font-size: 1.5rem;
  line-height: 1.3;
  font-weight: 600;
  padding-inline: 0.5rem;
}

.choy-form-sheet-stats {
  display: flex;
  align-items: flex-start;
}
</style>
