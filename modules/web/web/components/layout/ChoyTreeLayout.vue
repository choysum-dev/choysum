<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div
    ref="rootEl"
    data-anchor="choy.tree-layout"
    data-testid="choy-tree-layout"
    :data-nav-mode="navMode"
    :data-nav-width="String(navWidthPx)"
    :data-auto-width-source="autoWidthSource"
    :class="cn('choy-tree-layout flex h-full min-h-0 min-w-0 flex-col', props.class)"
  >
    <ChoySplitPane
      ref="splitRef"
      class="h-full min-h-0 min-w-0 w-full flex-1"
      start-size-unit="px"
      :start-size="navWidthPx"
      :start-min-size="navMinPx"
      :start-max-size="navMaxPx"
      :end-min-size="mainMinPercent"
      :handle-label="handleLabel"
      @start-resize="onStartResize"
      @handle-dblclick="restoreAutoWidth"
    >
      <template #start>
        <div
          ref="navEl"
          class="choy-tree-layout__nav h-full min-h-0 overflow-auto p-2 [scrollbar-gutter:stable]"
        >
          <slot name="nav" />
        </div>
      </template>
      <template #end>
        <div v-if="$slots.toolbar" class="choy-tree-layout__toolbar shrink-0 px-2 py-1">
          <slot name="toolbar" />
        </div>
        <div class="choy-tree-layout__main flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <slot />
        </div>
      </template>
    </ChoySplitPane>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { cn, type ClassValue } from '../../lib/utils';
import { createTranslate } from '@/web/web/i18n';
import { resolveListColumnPrefsUserId } from '@/web/web/composables/listColumnWidthPrefs';
import {
  readTreeLayoutWidthPref,
  writeTreeLayoutWidthPref,
} from '@/web/web/composables/treeLayoutWidthPrefs';
import { useAuthStore } from '@/auth/web/stores/auth';
import ChoySplitPane from './ChoySplitPane.vue';
import {
  clampTreeNavWidthPx,
  defaultTreeNavWidthBounds,
  estimateTreeNavWidthFromNodes,
  measureTreeNavContentWidthPx,
  resolveTreeNavMaxPx,
  treeNavMainMinPercent,
  type TreeNavWidthNode,
} from './choyTreeLayoutWidth';

defineOptions({ name: 'ChoyTreeLayout' });

const props = withDefaults(
  defineProps<{
    class?: ClassValue;
    /**
     * Persistence bucket. Views that share a store should pass the same key so
     * list / kanban / chart keep one nav width.
     */
    storageKey?: string;
    /**
     * `visible` fits currently rendered rows (expand/collapse may resize).
     * `tree` fits `treeWidthNodes`, including collapsed descendants.
     */
    autoWidthSource?: 'visible' | 'tree';
    /** Full catalog used when `autoWidthSource` is `tree`. */
    treeWidthNodes?: TreeNavWidthNode[];
  }>(),
  {
    storageKey: '',
    autoWidthSource: 'visible',
    treeWidthNodes: () => [],
  },
);

const { _t } = createTranslate('web', { scope: 'web/components/layout/ChoyTreeLayout' });
const handleLabel = computed(() => _t('Resize navigation'));

const rootEl = ref<HTMLElement | null>(null);
const navEl = ref<HTMLElement | null>(null);
const splitRef = ref<{ resizeStart?: (size: number) => void } | null>(null);

const bounds = defaultTreeNavWidthBounds();
const containerPx = ref(0);
const navMode = ref<'auto' | 'manual'>('auto');
const navWidthPx = ref(bounds.fallbackPx);
const applyingProgrammatic = ref(false);
let persistTimer: ReturnType<typeof setTimeout> | null = null;

const navMinPx = computed(() => bounds.minPx);
const navMaxPx = computed(() => resolveTreeNavMaxPx(containerPx.value, bounds));
const mainMinPercent = computed(() => treeNavMainMinPercent(containerPx.value, bounds));

let resizeObserver: ResizeObserver | null = null;
let mutationObserver: MutationObserver | null = null;
let measureTimer: ReturnType<typeof setTimeout> | null = null;

function prefsUserId(): string {
  try {
    return resolveListColumnPrefsUserId(useAuthStore() as any);
  } catch {
    return 'anon';
  }
}

function persistManual(px: number): void {
  writeTreeLayoutWidthPref(props.storageKey, prefsUserId(), { mode: 'manual', px });
}

function persistAuto(): void {
  writeTreeLayoutWidthPref(props.storageKey, prefsUserId(), { mode: 'auto' });
}

function readContainerPx(): number {
  const w = (rootEl.value as HTMLElement | null)?.getBoundingClientRect?.().width;
  return typeof w === 'number' && Number.isFinite(w) ? w : 0;
}

function applyWidth(px: number): void {
  const next = clampTreeNavWidthPx(px, containerPx.value, bounds);
  // Skip no-op applies so remasure after expand/collapse does not flicker.
  if (Math.abs(next - navWidthPx.value) < 1) return;
  navWidthPx.value = next;
  applyingProgrammatic.value = true;
  splitRef.value?.resizeStart?.(next);
  void nextTick(() => {
    applyingProgrammatic.value = false;
  });
}

function measureAutoWidth(): number {
  let measured: number | null = null;
  if (props.autoWidthSource === 'tree') {
    measured = estimateTreeNavWidthFromNodes(props.treeWidthNodes, { density: 'nav' });
  } else {
    measured = measureTreeNavContentWidthPx(navEl.value as ParentNode | null);
  }
  return clampTreeNavWidthPx(measured ?? bounds.fallbackPx, containerPx.value, bounds);
}

function syncFromContent(): void {
  containerPx.value = readContainerPx();
  if (navMode.value === 'manual') {
    applyWidth(navWidthPx.value);
    return;
  }
  applyWidth(measureAutoWidth());
}

function scheduleMeasure(): void {
  if (measureTimer != null) clearTimeout(measureTimer);
  measureTimer = setTimeout(() => {
    measureTimer = null;
    syncFromContent();
  }, 16);
}

function schedulePersistManual(): void {
  if (persistTimer != null) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistManual(navWidthPx.value);
  }, 200);
}

function onStartResize(size: number): void {
  if (applyingProgrammatic.value) return;
  if (!(typeof size === 'number' && Number.isFinite(size))) return;
  const next = clampTreeNavWidthPx(size, containerPx.value, bounds);
  // Reka reports the current size on mount / container reflow; only a real drag
  // moves the nav far enough to leave auto mode.
  if (Math.abs(next - navWidthPx.value) < 2) return;
  navMode.value = 'manual';
  navWidthPx.value = next;
  schedulePersistManual();
}

function restoreAutoWidth(): void {
  navMode.value = 'auto';
  persistAuto();
  void nextTick(() => syncFromContent());
}

function loadPref(): void {
  const pref = readTreeLayoutWidthPref(props.storageKey, prefsUserId());
  if (pref.mode === 'manual') {
    navMode.value = 'manual';
    navWidthPx.value = clampTreeNavWidthPx(pref.px, containerPx.value, bounds);
    return;
  }
  navMode.value = 'auto';
}

function bindObservers(): void {
  const Observer = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  const root = rootEl.value as HTMLElement | null;
  const nav = navEl.value as HTMLElement | null;
  if (Observer && root) {
    resizeObserver = new Observer(() => scheduleMeasure());
    resizeObserver.observe(root);
  }
  if (typeof MutationObserver === 'function' && nav) {
    mutationObserver = new MutationObserver(() => {
      // Full-catalog sizing ignores expand/collapse DOM churn.
      if (navMode.value === 'auto' && props.autoWidthSource === 'visible') {
        scheduleMeasure();
      }
    });
    mutationObserver.observe(nav, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }
}

onMounted(() => {
  containerPx.value = readContainerPx();
  loadPref();
  bindObservers();
  void nextTick(() => syncFromContent());
});

onActivated(() => {
  loadPref();
  void nextTick(() => syncFromContent());
});

watch(
  () => props.storageKey,
  () => {
    loadPref();
    scheduleMeasure();
  },
);

watch(
  () => [props.autoWidthSource, props.treeWidthNodes] as const,
  () => {
    if (navMode.value === 'auto') scheduleMeasure();
  },
  { deep: true },
);

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  mutationObserver?.disconnect();
  resizeObserver = null;
  mutationObserver = null;
  if (measureTimer != null) clearTimeout(measureTimer);
  if (persistTimer != null) clearTimeout(persistTimer);
});
</script>
