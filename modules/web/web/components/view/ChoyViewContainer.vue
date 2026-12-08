<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<!--
  Region spacing (header ↔ body ↔ footer) is flex gap on the root. Shell canvas
  is flush. When sheetSurface is on, view-body is the floating paper
  (choy.view.sheet) and view-header / view-footer share the same gutter so
  Action Bar and paper-outside strips track the sheet.

  scrollRegions:
    body (default) — List/Kanban: view-body is flex-1 + overflow-hidden; footer stays outside.
    body+footer — Form: one overflow-y-auto column wraps sheet + footer under a fixed header.
-->
<template>
  <div
    data-slot="view-container"
    :class="
      cn(
        'flex h-full min-h-0 w-full min-w-0 flex-1 flex-col',
        !hasGapUtility(props.class) ? 'gap-3' : undefined,
        props.class,
      )
    "
  >
    <!--
      flex + gap owns Action Bar ↔ header-extra rhythm (Form statusbar /
      Chart controls). Children should not add vertical padding for that gap.
    -->
    <div
      v-if="regionHasContent('header')"
      data-slot="view-header"
      :class="headerClass"
    >
      <slot name="header" />
    </div>

    <template v-if="scrollBodyAndFooter">
      <div data-slot="view-scroll" :class="scrollColumnClass">
        <div
          data-slot="view-body"
          data-anchor="choy.view.sheet"
          :data-sheet-surface="sheetSurface ? 'true' : 'false'"
          :class="bodyClassContentSized"
        >
          <slot />
        </div>
        <div v-if="regionHasContent('footer')" data-slot="view-footer" :class="footerClass">
          <slot name="footer" />
        </div>
      </div>
    </template>
    <template v-else>
      <div
        data-slot="view-body"
        data-anchor="choy.view.sheet"
        :data-sheet-surface="sheetSurface ? 'true' : 'false'"
        :class="bodyClassFill"
      >
        <slot />
      </div>
      <div v-if="regionHasContent('footer')" data-slot="view-footer" :class="footerClass">
        <slot name="footer" />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, useSlots } from 'vue';
import { cn, type ClassValue } from '../../lib/utils';
import { slotHasContent } from '../button/statInfoHelpers';
import { hasGapUtility, resolveRegionGapClass } from './viewContainerGap';

defineOptions({ name: 'ChoyViewContainer' });

/** Which regions share the main vertical scroller under view-header. */
export type ChoyViewScrollRegions = 'body' | 'body+footer';

const props = withDefaults(
  defineProps<{
    class?: ClassValue;
    /**
     * Floating paper on view-body (bg / radius / shadow + gutter mx).
     * Off for embedded / dialog hosts so they do not double-frame.
     */
    sheetSurface?: boolean;
    /**
     * `body` (default): only the sheet scrolls (List/Kanban).
     * `body+footer`: sheet + footer share one page scroller (Form).
     */
    scrollRegions?: ChoyViewScrollRegions;
  }>(),
  {
    sheetSurface: true,
    scrollRegions: 'body',
  },
);

const slots = useSlots();

const sheetSurface = computed(() => props.sheetSurface !== false);
const scrollBodyAndFooter = computed(() => props.scrollRegions === 'body+footer');

/** Shared inline gutter when the paper is on (Action Bar / footer track the sheet). */
const sheetGutterClass = 'mx-[var(--choy-view-sheet-gutter)]';

const headerClass = computed(() =>
  cn('flex shrink-0 flex-col gap-2', sheetSurface.value ? sheetGutterClass : undefined),
);

const footerClass = computed(() =>
  cn('shrink-0', sheetSurface.value ? sheetGutterClass : undefined),
);

const paperBodyClass = computed(() =>
  sheetSurface.value
    ? [
        sheetGutterClass,
        // rounded-md == --choy-view-sheet-radius / nav-pane; hairline keeps
        // the edge readable when pane ≈ card white.
        'rounded-md border border-border bg-card shadow-xs',
      ]
    : undefined,
);

/** List/Kanban: sheet fills remaining height; inner hosts own overflow. */
const bodyClassFill = computed(() =>
  cn('flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden', paperBodyClass.value),
);

/** Form page scroll: sheet height follows content inside the shared scroller. */
const bodyClassContentSized = computed(() =>
  cn('flex min-w-0 shrink-0 flex-col', paperBodyClass.value),
);

/**
 * Gap between sheet and footer inside the shared scroller mirrors the root
 * region gap (explicit gap-* on class, else default gap-3).
 */
const scrollColumnClass = computed(() =>
  cn(
    'flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto',
    resolveRegionGapClass(props.class),
  ),
);

/** Skip empty / comment-only header|footer so flex gap does not leave blank bands. */
function regionHasContent(name: 'header' | 'footer'): boolean {
  const raw = slots[name]?.();
  if (raw == null) return false;
  return slotHasContent(Array.isArray(raw) ? raw : [raw]);
}
</script>
