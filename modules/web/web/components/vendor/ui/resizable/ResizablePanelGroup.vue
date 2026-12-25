<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<script setup lang="ts">
import type { HTMLAttributes } from "vue"
import { SplitterGroup } from "reka-ui"
import { cn } from "../../../../lib/utils"

// Local props — avoid `defineProps<SplitterGroupProps>()` (reka type import breaks QuickJS FE SFC).
const props = withDefaults(defineProps<{
  class?: HTMLAttributes["class"]
  direction?: "horizontal" | "vertical"
  autoSaveId?: string
  keyboardResizeBy?: number
}>(), {
  direction: "horizontal",
})

const emits = defineEmits<{
  layout: [sizes: number[]]
}>()
</script>

<template>
  <SplitterGroup
    v-slot="slotProps"
    data-slot="resizable-panel-group"
    :direction="props.direction"
    :auto-save-id="props.autoSaveId"
    :keyboard-resize-by="props.keyboardResizeBy"
    :class="cn('flex h-full w-full data-[orientation=vertical]:flex-col', props.class)"
    @layout="emits('layout', $event)"
  >
    <slot v-bind="slotProps" />
  </SplitterGroup>
</template>
