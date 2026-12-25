<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<script setup lang="ts">
import type { HTMLAttributes } from "vue"
import { GripVertical } from 'lucide-vue-next'
import { SplitterResizeHandle } from "reka-ui"
import { cn } from "../../../../lib/utils"

// Local props — avoid `defineProps<SplitterResizeHandleProps>()` (reka type import breaks QuickJS FE SFC).
const props = defineProps<{
  class?: HTMLAttributes["class"]
  withHandle?: boolean
  disabled?: boolean
  id?: string
}>()
</script>

<template>
  <SplitterResizeHandle
    data-slot="resizable-handle"
    :id="props.id"
    :disabled="props.disabled"
    :class="cn('bg-border focus-visible:ring-ring relative flex w-px items-center justify-center after:absolute after:inset-y-0 after:left-1/2 after:w-1 after:-translate-x-1/2 focus-visible:ring-1 focus-visible:ring-offset-1 focus-visible:outline-hidden data-[orientation=vertical]:h-px data-[orientation=vertical]:w-full data-[orientation=vertical]:after:left-0 data-[orientation=vertical]:after:h-1 data-[orientation=vertical]:after:w-full data-[orientation=vertical]:after:-translate-y-1/2 data-[orientation=vertical]:after:translate-x-0 [&[data-orientation=vertical]>div]:rotate-90', props.class)"
  >
    <template v-if="props.withHandle">
      <div class="bg-border z-10 flex h-4 w-3 items-center justify-center rounded-xs border">
        <slot>
          <GripVertical class="size-2.5" />
        </slot>
      </div>
    </template>
  </SplitterResizeHandle>
</template>
