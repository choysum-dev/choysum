<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <Breadcrumb
    ref="rootRef"
    data-anchor="choy.breadcrumb"
    :class="['choy-breadcrumb relative w-full min-w-0 max-w-full', props.class]"
  >
    <!--
      Off-flow measure strip (visibility:hidden still lays out).
      Do not use h-0/overflow-hidden — that zeroes getBoundingClientRect widths.
    -->
    <div
      ref="measureRef"
      aria-hidden="true"
      class="pointer-events-none invisible absolute start-0 top-0 -z-10 flex whitespace-nowrap"
      data-testid="choy-breadcrumb-measure"
    >
      <span
        v-for="(item, index) in items"
        :key="`m-${index}-${item.label}`"
        class="inline-flex items-center px-0 text-sm"
        :data-measure-index="index"
      >
        {{ item.label }}
      </span>
      <span
        class="inline-flex size-control items-center justify-center"
        data-measure="ellipsis"
      >
        <MoreHorizontal class="size-4" />
      </span>
      <span class="inline-flex items-center" data-measure="sep">
        <ChevronRight class="size-3.5" />
      </span>
    </div>

    <!--
      Kill vendor BreadcrumbList flex-wrap / wrap-break-word so overflow never
      grows the header; collapse plan must hide middle crumbs instead.
    -->
    <BreadcrumbList
      ref="listRef"
      class="min-w-0 !flex-nowrap overflow-hidden whitespace-nowrap [overflow-wrap:normal]"
      data-testid="choy-breadcrumb-list"
    >
      <template v-for="(seg, segIndex) in displaySegments" :key="seg.key">
        <BreadcrumbSeparator v-if="segIndex > 0">
          <ChevronRight class="rtl:rotate-180" />
        </BreadcrumbSeparator>
        <BreadcrumbItem class="shrink-0">
          <DropdownMenu v-if="seg.type === 'ellipsis'">
            <DropdownMenuTrigger as-child>
              <button
                type="button"
                data-testid="choy-breadcrumb-ellipsis"
                class="flex size-control items-center justify-center rounded-sm text-muted-foreground outline-hidden hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                :aria-label="moreLabel"
              >
                <MoreHorizontal class="size-4" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              class="min-w-[10rem]"
              data-testid="choy-breadcrumb-ellipsis-menu"
            >
              <DropdownMenuItem
                v-for="(hidden, hiddenIndex) in hiddenItems"
                :key="`h-${hiddenIndex}-${hidden.label}`"
                :disabled="!hidden.onSelect && !hidden.to"
                :data-testid="`choy-breadcrumb-hidden-${hiddenIndex}`"
                @select="() => activateHidden(hidden)"
              >
                {{ hidden.label }}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <template v-else>
            <BreadcrumbLink
              v-if="seg.item.onSelect && !seg.isLast"
              as-child
            >
              <button
                type="button"
                data-testid="choy-breadcrumb-action"
                @click="seg.item.onSelect"
              >
                {{ seg.item.label }}
              </button>
            </BreadcrumbLink>
            <BreadcrumbLink
              v-else-if="seg.item.to && !seg.isLast"
              as-child
            >
              <RouterLink :to="seg.item.to">
                {{ seg.item.label }}
              </RouterLink>
            </BreadcrumbLink>
            <!-- Intermediate non-link segments must not use BreadcrumbPage (aria-current=page). -->
            <span v-else-if="!seg.isLast">
              {{ seg.item.label }}
            </span>
            <BreadcrumbPage v-else>
              {{ seg.item.label }}
            </BreadcrumbPage>
          </template>
        </BreadcrumbItem>
      </template>
    </BreadcrumbList>
  </Breadcrumb>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ChevronRight, MoreHorizontal } from 'lucide-vue-next';
import { RouterLink, useRouter, type RouteLocationRaw } from 'vue-router';
import { createTranslate } from '../../i18n';
import type { ClassValue } from '../../lib/utils';
import Breadcrumb from '../vendor/ui/breadcrumb/Breadcrumb.vue';
import BreadcrumbItem from '../vendor/ui/breadcrumb/BreadcrumbItem.vue';
import BreadcrumbLink from '../vendor/ui/breadcrumb/BreadcrumbLink.vue';
import BreadcrumbList from '../vendor/ui/breadcrumb/BreadcrumbList.vue';
import BreadcrumbPage from '../vendor/ui/breadcrumb/BreadcrumbPage.vue';
import BreadcrumbSeparator from '../vendor/ui/breadcrumb/BreadcrumbSeparator.vue';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../vendor/ui/dropdown-menu';
import {
  collapseBreadcrumbAtTailStart,
  collapseBreadcrumbByBudget,
  collapseBreadcrumbByCount,
  type BreadcrumbCollapsePlan,
} from './collapseBreadcrumb';

export type ChoyBreadcrumbItem = {
  label: string;
  to?: RouteLocationRaw;
  /** Custom activation (e.g. L1 app → navigateTo(app)); preferred over `to` when set. */
  onSelect?: () => void;
};

type DisplaySegment =
  | { type: 'ellipsis'; key: string }
  | { type: 'item'; key: string; item: ChoyBreadcrumbItem; isLast: boolean };

const { _t } = createTranslate('web', {
  scope: 'web/components/view/ChoyBreadcrumb',
});
const moreLabel = computed(() => _t('More'));

/** Leave air so a barely-fitting trail still collapses instead of packing edge-to-edge. */
const BUDGET_SAFETY_PX = 48;
/** Below this host width, also enforce maxItems so deep trails collapse on phones. */
const SOFT_MAX_ITEMS_BELOW_PX = 720;

/**
 * Breadcrumb nav over vendor Breadcrumb* (shadcn / sidebar-09 look).
 * Collapses by available width when measurable; otherwise by `maxItems`.
 * Hidden middle crumbs stay reachable via the ellipsis dropdown.
 */
const props = withDefaults(
  defineProps<{
    class?: ClassValue;
    items?: ChoyBreadcrumbItem[];
    /**
     * Count-based fallback when width is not measurable (default 4).
     * When width is measurable, the pixel budget (plus overflow tighten) wins
     * so wide headers can still show trails longer than this cap.
     */
    maxItems?: number;
  }>(),
  {
    items: () => [],
    maxItems: 4,
  },
);

const items = computed(() => props.items || []);

const rootRef = ref<HTMLElement | null>(null);
const listRef = ref<HTMLElement | null>(null);
const measureRef = ref<HTMLElement | null>(null);
const availableWidth = ref(0);
const itemWidths = ref<number[]>([]);
const ellipsisWidth = ref(0);
const separatorWidth = ref(0);
/** When list.scrollWidth overflows, raise this toward n-1 to hide more middle crumbs. */
const overflowTailStart = ref<number | null>(null);

let router: ReturnType<typeof useRouter> | null = null;
try {
  router = useRouter();
} catch {
  router = null;
}

let resizeObserver: ResizeObserver | null = null;
let overflowPasses = 0;

function resolveEl(raw: unknown): HTMLElement | null {
  if (!raw) return null;
  if (raw instanceof HTMLElement) return raw;
  const el = (raw as { $el?: unknown }).$el;
  return el instanceof HTMLElement ? el : null;
}

function resolveRootEl(): HTMLElement | null {
  return resolveEl(rootRef.value);
}

function resolveListEl(): HTMLElement | null {
  return resolveEl(listRef.value);
}

function estimateLabelWidth(label: string): number {
  const units = Array.from(label || '').reduce((sum, ch) => {
    return sum + (/[\u3400-\u9fff\uf900-\ufaff]/.test(ch) ? 14 : 8);
  }, 0);
  return Math.max(12, units);
}

function readWidths() {
  const measureRoot = measureRef.value;
  if (!measureRoot) {
    itemWidths.value = [];
    ellipsisWidth.value = 0;
    separatorWidth.value = 0;
    return;
  }
  const crumbEls = measureRoot.querySelectorAll('[data-measure-index]');
  const widths: number[] = [];
  for (let i = 0; i < items.value.length; i += 1) {
    const el = crumbEls[i] as HTMLElement | undefined;
    const measured = el ? Math.ceil(el.getBoundingClientRect().width) : 0;
    widths.push(measured > 0 ? measured : estimateLabelWidth(items.value[i]?.label || ''));
  }
  itemWidths.value = widths;
  const ellipsisEl = measureRoot.querySelector('[data-measure=ellipsis]') as HTMLElement | null;
  const sepEl = measureRoot.querySelector('[data-measure=sep]') as HTMLElement | null;
  const ellipsisMeasured = ellipsisEl
    ? Math.ceil(ellipsisEl.getBoundingClientRect().width)
    : 0;
  const sepMeasured = sepEl ? Math.ceil(sepEl.getBoundingClientRect().width) : 0;
  ellipsisWidth.value = ellipsisMeasured > 0 ? ellipsisMeasured : 28;
  separatorWidth.value = sepMeasured > 0 ? sepMeasured : 16;
}

function readAvailableWidth() {
  const root = resolveRootEl();
  // Root is flex-1 min-w-0 in the shell header — clientWidth is the allocated
  // slot, not the intrinsic crumb width. Do not use parent.clientWidth (that
  // includes the sidebar trigger and over-budgets).
  availableWidth.value = root ? Math.floor(root.clientWidth) : 0;
}

function remasure() {
  overflowTailStart.value = null;
  overflowPasses = 0;
  readAvailableWidth();
  readWidths();
  void nextTick(() => {
    tightenForOverflow();
  });
}

const collapsePlan = computed((): BreadcrumbCollapsePlan => {
  const list = items.value;
  const n = list.length;
  if (!n) {
    return { visibleIndexes: [], hiddenIndexes: [], showEllipsis: false };
  }

  if (overflowTailStart.value != null) {
    return collapseBreadcrumbAtTailStart(n, overflowTailStart.value);
  }

  const budget = availableWidth.value;
  const widths = itemWidths.value;
  const countPlan = collapseBreadcrumbByCount(n, props.maxItems || 4);
  if (budget > 0 && widths.length === n) {
    // List gap applies on both sides of each separator flex child.
    const listGap = 6;
    const widthPlan = collapseBreadcrumbByBudget({
      itemWidths: widths,
      availableWidth: Math.max(0, budget - BUDGET_SAFETY_PX),
      ellipsisWidth: ellipsisWidth.value || 28,
      separatorWidth: (separatorWidth.value || 16) + 2 * listGap,
    });
    // Narrow hosts: keep the stricter of count vs width so 5-level tours
    // collapse even when short CJK labels still "fit" pixel-wise.
    if (budget < SOFT_MAX_ITEMS_BELOW_PX) {
      return widthPlan.visibleIndexes.length <= countPlan.visibleIndexes.length
        ? widthPlan
        : countPlan;
    }
    return widthPlan;
  }
  return countPlan;
});

const hiddenItems = computed(() =>
  collapsePlan.value.hiddenIndexes.map((i) => items.value[i]!).filter(Boolean),
);

const displaySegments = computed((): DisplaySegment[] => {
  const list = items.value;
  const n = list.length;
  if (!n) return [];
  const plan = collapsePlan.value;
  const lastIndex = n - 1;
  const segs: DisplaySegment[] = [];
  const visible = plan.visibleIndexes;
  for (let vi = 0; vi < visible.length; vi += 1) {
    const index = visible[vi]!;
    if (vi === 1 && plan.showEllipsis) {
      segs.push({ type: 'ellipsis', key: 'ellipsis' });
    }
    segs.push({
      type: 'item',
      key: `item-${index}-${list[index]!.label}`,
      item: list[index]!,
      isLast: index === lastIndex,
    });
  }
  return segs;
});

function activateHidden(item: ChoyBreadcrumbItem) {
  if (item.onSelect) {
    item.onSelect();
    return;
  }
  if (item.to && router) {
    void router.push(item.to);
  }
}

function currentTailStart(plan: BreadcrumbCollapsePlan, n: number): number {
  if (!plan.showEllipsis) return 1;
  // visible = [0, tailStart, ..., n-1]
  return plan.visibleIndexes[1] ?? n - 1;
}

function tightenForOverflow() {
  const listEl = resolveListEl();
  const n = items.value.length;
  if (!listEl || n < 3 || overflowPasses > n) return;
  // fe-qjs / detached nodes often report undefined; never treat that as overflow.
  const clientW = listEl.clientWidth;
  const scrollW = listEl.scrollWidth;
  if (!Number.isFinite(clientW) || clientW < 64) return;
  if (!Number.isFinite(scrollW) || scrollW <= clientW + 1) return;
  // Only refine after a real width budget was established.
  if (availableWidth.value < 64) return;

  const plan = collapsePlan.value;
  const tail = currentTailStart(plan, n);
  if (tail >= n - 1 && plan.showEllipsis) return;

  overflowPasses += 1;
  overflowTailStart.value = plan.showEllipsis ? Math.min(n - 1, tail + 1) : n - 1;
  void nextTick(() => {
    tightenForOverflow();
  });
}

function bindObserver() {
  resizeObserver?.disconnect();
  resizeObserver = null;
  const root = resolveRootEl();
  const parent = root?.parentElement ?? null;
  const Observer = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  if (!root || typeof Observer !== 'function') {
    remasure();
    return;
  }
  resizeObserver = new Observer(() => {
    remasure();
  });
  resizeObserver.observe(root);
  if (parent) resizeObserver.observe(parent);
  remasure();
}

onMounted(() => {
  void nextTick(() => {
    bindObserver();
  });
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
});

watch(
  items,
  () => {
    void nextTick(() => {
      remasure();
    });
  },
  { deep: true },
);
</script>
