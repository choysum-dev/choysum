<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div
    ref="rootEl"
    data-anchor="choy.split-pane"
    data-testid="choy-split-pane"
    :data-stacked="stacked ? 'true' : 'false'"
    :class="cn('choy-split-pane flex min-h-0 min-w-0 flex-1', stacked ? 'flex-col' : '', props.class)"
  >
    <template v-if="stacked">
      <div class="choy-split-pane__start max-h-[40vh] min-h-0 overflow-auto border-b border-border">
        <slot name="start" />
      </div>
      <div class="choy-split-pane__end flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <slot name="end" />
      </div>
    </template>
    <ResizablePanelGroup
      v-else
      direction="horizontal"
      class="min-h-0 min-w-0 flex-1"
      @layout="onLayout"
    >
      <ResizablePanel
        ref="startPanelRef"
        :default-size="startSize"
        :min-size="startMinSize"
        :max-size="startMaxSize"
        :size-unit="startSizeUnit"
        class="min-h-0"
        @resize="onStartResize"
      >
        <div class="choy-split-pane__start h-full min-h-0 overflow-auto">
          <slot name="start" />
        </div>
      </ResizablePanel>
      <ResizableHandle
        with-handle
        :aria-label="handleLabel || undefined"
        @dblclick="onHandleDblClick"
      />
      <ResizablePanel
        :default-size="endDefaultSize"
        :min-size="endMinSize"
        class="min-h-0"
      >
        <div class="choy-split-pane__end flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
          <slot name="end" />
        </div>
      </ResizablePanel>
    </ResizablePanelGroup>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { cn, type ClassValue } from '../../lib/utils';
import ResizableHandle from '../vendor/ui/resizable/ResizableHandle.vue';
import ResizablePanel from '../vendor/ui/resizable/ResizablePanel.vue';
import ResizablePanelGroup from '../vendor/ui/resizable/ResizablePanelGroup.vue';

defineOptions({ name: 'ChoySplitPane' });

const props = withDefaults(
  defineProps<{
    class?: ClassValue;
    /** Left / start panel size. Percent unless `startSizeUnit` is `px`. */
    startSize?: number;
    startMinSize?: number;
    startMaxSize?: number;
    /** `%` (default) or `px` for a fixed-width start pane. */
    startSizeUnit?: '%' | 'px';
    /** End / main panel minimum size (percent). */
    endMinSize?: number;
    /** Accessible name for the resize handle. */
    handleLabel?: string;
    /** Viewport width (px) at or below which panes stack vertically. */
    stackBelow?: number;
  }>(),
  {
    startSize: 22,
    startMinSize: 14,
    startMaxSize: 40,
    startSizeUnit: '%',
    endMinSize: 40,
    handleLabel: '',
    stackBelow: 768,
  },
);

const emit = defineEmits<{
  /** Start pane size in the current `startSizeUnit`. */
  startResize: [size: number];
  handleDblclick: [];
}>();

const rootEl = ref<HTMLElement | null>(null);
const startPanelRef = ref<{
  resize?: (size: number) => void;
  getSize?: () => number;
} | null>(null);
const stacked = ref(false);
const layoutReady = ref(false);
let media: MediaQueryList | null = null;
let applyingSize = false;
let pendingStartSize: number | null = null;
const START_SIZE_RETRY_LIMIT = 8;
let startSizeRetry = 0;
let startSizeRetryQueued = false;
let startSizeRetryHandle: number | null = null;

const endDefaultSize = computed(() => {
  if (props.startSizeUnit === 'px') return undefined;
  return 100 - Number(props.startSize || 0);
});

function syncStacked(): void {
  stacked.value = !!media?.matches;
}

/** Imperative Reka resize asserts until the group has published a layout. */
function startPanelLayoutReady(): boolean {
  return layoutReady.value;
}

function clearStartSizeRetry(): void {
  if (startSizeRetryHandle != null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(startSizeRetryHandle);
  }
  startSizeRetryHandle = null;
  startSizeRetryQueued = false;
}

function queueStartSizeRetry(size: number): void {
  pendingStartSize = size;
  if (startSizeRetryQueued || startSizeRetry >= START_SIZE_RETRY_LIMIT) return;
  startSizeRetryQueued = true;
  startSizeRetry += 1;
  const retry = () => {
    startSizeRetryHandle = null;
    startSizeRetryQueued = false;
    const pending = pendingStartSize;
    if (pending == null) return;
    applyStartSize(pending);
  };
  if (typeof requestAnimationFrame === 'function') {
    startSizeRetryHandle = requestAnimationFrame(() => {
      void nextTick(retry);
    });
    return;
  }
  void nextTick(retry);
}

function applyStartSize(size: number): void {
  if (stacked.value) return;
  const panel = startPanelRef.value;
  if (!panel?.resize) return;
  if (!startPanelLayoutReady()) {
    queueStartSizeRetry(size);
    return;
  }
  pendingStartSize = null;
  startSizeRetry = 0;
  applyingSize = true;
  panel.resize(size);
  void nextTick(() => {
    applyingSize = false;
  });
}

function onStartResize(size: number): void {
  if (applyingSize) return;
  emit('startResize', size);
}

function onLayout(sizes: number[]): void {
  if (!Array.isArray(sizes) || sizes.length < 2) return;
  if (!sizes.every((size) => typeof size === 'number' && Number.isFinite(size))) return;
  layoutReady.value = true;
  const pending = pendingStartSize;
  if (pending != null) applyStartSize(pending);
}

function onHandleDblClick(event: MouseEvent): void {
  event.preventDefault();
  emit('handleDblclick');
}

onMounted(() => {
  const matchMediaFn =
    (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia.bind(window)
      : null) ||
    (typeof (globalThis as { matchMedia?: typeof window.matchMedia }).matchMedia === 'function'
      ? (globalThis as { matchMedia: typeof window.matchMedia }).matchMedia.bind(globalThis)
      : null);
  if (matchMediaFn) {
    media = matchMediaFn(`(max-width: ${props.stackBelow}px)`);
    syncStacked();
    media.addEventListener('change', syncStacked);
  }
  if (typeof props.startSize === 'number') {
    void nextTick(() => applyStartSize(props.startSize as number));
  }
});

onBeforeUnmount(() => {
  media?.removeEventListener('change', syncStacked);
  media = null;
  pendingStartSize = null;
  clearStartSizeRetry();
});

defineExpose({
  rootEl,
  stacked,
  getStartSize(): number | undefined {
    return startPanelRef.value?.getSize?.();
  },
  resizeStart(size: number): void {
    applyStartSize(size);
  },
});
</script>
