<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<script setup lang="ts">
import { ref } from 'vue'
import { SplitterPanel } from "reka-ui"

// Local props — avoid `defineProps<SplitterPanelProps>()` (reka type import breaks QuickJS FE SFC).
const props = defineProps<{
  id?: string
  order?: number
  defaultSize?: number
  minSize?: number
  maxSize?: number
  collapsible?: boolean
  collapsedSize?: number
  sizeUnit?: '%' | 'px'
}>()

const emits = defineEmits<{
  collapse: []
  expand: []
  resize: [size: number, prevSize: number | undefined]
}>()

const panelRef = ref<{
  resize?: (size: number) => void
  getSize?: () => number
  collapse?: () => void
  expand?: () => void
} | null>(null)

defineExpose({
  resize(size: number) {
    panelRef.value?.resize?.(size)
  },
  getSize() {
    return panelRef.value?.getSize?.()
  },
  collapse() {
    panelRef.value?.collapse?.()
  },
  expand() {
    panelRef.value?.expand?.()
  },
})
</script>

<template>
  <SplitterPanel
    ref="panelRef"
    v-slot="slotProps"
    data-slot="resizable-panel"
    :id="props.id"
    :order="props.order"
    :default-size="props.defaultSize"
    :min-size="props.minSize"
    :max-size="props.maxSize"
    :collapsible="props.collapsible"
    :collapsed-size="props.collapsedSize"
    :size-unit="props.sizeUnit"
    @collapse="emits('collapse')"
    @expand="emits('expand')"
    @resize="(size, prev) => emits('resize', size, prev)"
  >
    <slot v-bind="slotProps" />
  </SplitterPanel>
</template>
