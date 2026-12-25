<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<!--
  Mid-thickness view chrome host (pair with ChoyFieldBase naming; not a fat behavior base).

  New view type checklist:
  1. registerViewKind({ id, fieldPresentation, defaultMode })
  2. page meta.viewKind (+ model/pageKind for index ViewSwitcher; option.to for escapes)
  3. wrap with ChoyViewBase; fill #primary-actions / #secondary-actions / #center / #nav / default body
  4. useProvideViewScope({ kind })
  5. wire busy / error / hasFrame / hasSettled / @retry / @cancel
  6. collection: Search first-frame + #search or embedded Search
  7. export from kit + chrome/mount unit test

  Left chrome contract (List / Kanban / Form / Chart):
  [identity: max-width title + ⋮ title-menu] [primary → secondary] | [find] | [trailing]
-->
<template>
  <ChoyViewContainer
    :class="containerClass"
    :sheet-surface="sheetSurface"
    :scroll-regions="scrollRegions"
    v-bind="attrs"
  >
    <!--
      Action Bar + optional header-extra (Form statusbar / Chart controls) share
      view-header; vertical rhythm is view-header gap (not padding on extra).
      Paper shell / in-paper density: sheetSurface + sheetPad.
    -->
    <template v-if="showChromeHeader()" #header>
      <div v-if="showHeaderRegion()" :data-anchor="chromeAnchor || undefined">
        <ChoyViewActionBar
          layout="thirds"
          class="gap-2 border-b-0 [border-bottom-width:0px]"
          :primary-actions-label="primaryActionsLabel"
          :secondary-actions-label="secondaryActionsLabel"
        >
          <template v-if="pageTitle || showTitleOverflow" #identity>
            <div
              v-if="showTitleOverflow"
              data-slot="view-action-bar-title-menu"
              class="flex min-w-0 max-w-full items-center"
            >
              <ChoyPageTitleActions
                :has-io-menu="!!pageTitleActionsIo"
                :action-import="pageTitleActionsIo?.actionImport ?? false"
                :action-export="pageTitleActionsIo?.actionExport ?? false"
                :action-import-upload-hint="pageTitleActionsIo?.actionImportUploadHint"
                :action-import-column-mapping="pageTitleActionsIo?.actionImportColumnMapping"
                :action-list-ref="(pageTitleActionsIo?.actionListRef as any)"
                :action-company-id="pageTitleActionsIo?.actionCompanyId"
                :store="store"
                :menu-title="pageTitle || undefined"
                :menu-title-id="pageTitleId"
                :menu-title-class="resolvedPageTitleClass"
              >
                <template v-if="slots['title-menu']" #title-menu>
                  <slot name="title-menu" />
                </template>
              </ChoyPageTitleActions>
            </div>
            <ChoyCopyablePageTitle
              v-else-if="pageTitle"
              :id="pageTitleId || undefined"
              :text="pageTitle"
              :class="resolvedPageTitleClass"
            />
          </template>

          <template v-if="showPrimaryTray()" #primary-actions>
            <slot name="primary-actions" />
          </template>

          <!--
            Leading secondary tray after primary.
            List selection toolbar lives in #primary-actions; Form domain CTAs use statusbar.
            Do not park List selection chrome in this leading tray.
          -->
          <template v-if="showLeadingSecondary()" #secondary-actions>
            <slot name="secondary-actions" />
          </template>

          <!-- ActionBar thirds pads an empty center when this slot is omitted. -->
          <template v-if="slots.center" #center>
            <slot name="center" />
          </template>

          <template v-if="slots.trailing" #trailing>
            <slot name="trailing" />
          </template>
        </ChoyViewActionBar>
      </div>

      <div
        v-if="slots['header-extra']"
        data-slot="view-header-extra"
        class="min-w-0 shrink-0"
      >
        <slot name="header-extra" />
      </div>
    </template>

    <!--
      Optional #nav sits in view-body under the header. Busy / error chrome
      stays on the main pane so the tree remains usable during reload.
    -->
    <ChoyTreeLayout
      v-if="showBodyNav()"
      class="min-h-0 min-w-0 w-full flex-1"
      :storage-key="treeNavStorageKey"
    >
      <template #nav>
        <slot name="nav" />
      </template>
      <ChoyViewBusyHost
        v-bind="resolvedBusyHostAttrs"
        :busy="busy"
        :mode="mode"
        :class="resolvedBusyHostClass"
        :busy-label="busyLabel"
        :error="error"
        :has-frame="hasFrame"
        :has-settled="hasSettled"
        :error-fallback-title="errorFallbackTitle"
        @retry="emit('retry')"
        @cancel="emit('cancel')"
      >
        <slot />
      </ChoyViewBusyHost>
    </ChoyTreeLayout>
    <ChoyViewBusyHost
      v-else
      v-bind="resolvedBusyHostAttrs"
      :busy="busy"
      :mode="mode"
      :class="resolvedBusyHostClass"
      :busy-label="busyLabel"
      :error="error"
      :has-frame="hasFrame"
      :has-settled="hasSettled"
      :error-fallback-title="errorFallbackTitle"
      @retry="emit('retry')"
      @cancel="emit('cancel')"
    >
      <slot />
    </ChoyViewBusyHost>

    <template v-if="slots.footer" #footer>
      <slot name="footer" />
    </template>
  </ChoyViewContainer>
</template>

<script setup lang="ts">
import { computed, useAttrs, useSlots } from 'vue';
import { cn, type ClassValue } from '../../lib/utils';
import ChoyCopyablePageTitle from '@/web/web/components/layout/ChoyCopyablePageTitle.vue';
import ChoyPageTitleActions from '@/web/web/components/layout/ChoyPageTitleActions.vue';
import ChoyViewContainer, {
  type ChoyViewScrollRegions,
} from '@/web/web/components/view/ChoyViewContainer.vue';
import ChoyViewActionBar from '@/web/web/components/view/ChoyViewActionBar.vue';
import ChoyViewBusyHost from '@/web/web/components/view/ChoyViewBusyHost.vue';
import ChoyTreeLayout from '@/web/web/components/layout/ChoyTreeLayout.vue';
import { slotHasContent } from '@/web/web/components/button/statInfoHelpers';
import { createTranslate } from '@/web/web/i18n';
import type { ViewBusyMode } from './viewBusy';

defineOptions({ name: 'ChoyViewBase', inheritAttrs: false });

const { _t } = createTranslate('web', { scope: 'web/components/view/ViewBase' });

export type ChoyViewBaseTitleActionsIo = {
  actionImport?: boolean;
  actionExport?: boolean;
  actionImportUploadHint?: string;
  actionImportColumnMapping?: Record<string, string>;
  actionListRef?: unknown;
  actionCompanyId?: string;
};

/** In-paper density on view-body-host (`form` | `board` | `flush` | `none`). */
export type ChoyViewSheetPad = 'form' | 'board' | 'flush' | 'none';

const props = withDefaults(
  defineProps<{
    /** When false, header ActionBar is omitted. */
    showHeader?: boolean;
    /** Force primary tray even without title/overflow (domain primary buttons). */
    showActions?: boolean;
    class?: ClassValue;
    /** data-anchor on the chrome wrapper under #header. */
    chromeAnchor?: string;
    primaryActionsLabel?: string;
    secondaryActionsLabel?: string;
    pageTitle?: string | null;
    pageTitleId?: string | null;
    pageTitleClass?: ClassValue;
    pageTitleActionsIo?: ChoyViewBaseTitleActionsIo | null;
    /** When true, mount ChoyPageTitleActions (IO ⋮ / title-menu) beside the page title. */
    showTitleOverflow?: boolean;
    store?: { storeId?: string; fullModelName?: string; state?: { result?: { total?: number } } };
    busy?: boolean;
    mode?: ViewBusyMode;
    busyLabel?: string;
    busyHostClass?: ClassValue;
    /** Extra attrs on ChoyViewBusyHost (e.g. data-anchor / data-region). */
    busyHostAttrs?: Record<string, unknown>;
    error?: unknown;
    hasFrame?: boolean;
    hasSettled?: boolean;
    errorFallbackTitle?: string;
    /**
     * Floating paper on view-body. Off for embedded / dialog hosts.
     * Default true (page views).
     */
    sheetSurface?: boolean;
    /**
     * In-paper density on view-body-host.
     * form = document (content-padding); board = collection/canvas (section-gap);
     * flush|none = no pad (rare full-bleed / embedded).
     */
    sheetPad?: ChoyViewSheetPad;
    /**
     * Which regions share the main vertical scroller.
     * `body` (default): List/Kanban — only the sheet scrolls.
     * `body+footer`: Form — sheet and view-footer scroll together under a fixed header.
     */
    scrollRegions?: ChoyViewScrollRegions;
  }>(),
  {
    showHeader: true,
    showActions: false,
    showTitleOverflow: false,
    busy: false,
    mode: 'block',
    hasFrame: false,
    hasSettled: false,
    busyHostAttrs: () => ({}),
    sheetSurface: true,
    sheetPad: 'flush',
    scrollRegions: 'body',
  },
);

const emit = defineEmits<{
  retry: [];
  cancel: [];
}>();

const slots = useSlots();
const attrs = useAttrs();

/**
 * Title track: text-base, max-width, single-line ellipsis so long labels never
 * grow the action bar past adjacent control height.
 */
const defaultPageTitleClass =
  'min-w-0 max-w-[10rem] truncate text-base font-semibold leading-none text-foreground sm:max-w-[14rem]';

/** Default title chrome + optional BEM / extra classes from the product view. */
const resolvedPageTitleClass = computed(() => cn(defaultPageTitleClass, props.pageTitleClass));

const primaryActionsLabel = computed(() => props.primaryActionsLabel || _t('Primary actions'));
const secondaryActionsLabel = computed(() => props.secondaryActionsLabel || _t('Secondary actions'));

const containerClass = computed(() => cn('gap-5', props.class));

const sheetSurface = computed(() => props.sheetSurface !== false);
const sheetPad = computed<ChoyViewSheetPad>(() => props.sheetPad || 'flush');
const scrollRegions = computed<ChoyViewScrollRegions>(() =>
  props.scrollRegions === 'body+footer' ? 'body+footer' : 'body',
);

/** form/board presets only — flush/none leave host padding unset. */
const sheetPadClass = computed(() => {
  if (sheetPad.value === 'form') return 'p-[var(--choy-view-sheet-pad)]';
  if (sheetPad.value === 'board') return 'p-[var(--choy-layout-section-gap)]';
  return undefined;
});

const resolvedBusyHostClass = computed(() => cn(sheetPadClass.value, props.busyHostClass));

const resolvedBusyHostAttrs = computed(() => ({
  ...(props.busyHostAttrs || {}),
  'data-sheet-pad': sheetPad.value,
}));

/** Shared across list / kanban / chart when they reuse the same store. */
const treeNavStorageKey = computed(() => {
  const storeId = String(props.store?.storeId || '').trim();
  if (storeId) return storeId;
  return String(props.store?.fullModelName || '').trim();
});

/**
 * Slot presence is read during render (not via computed) so Vue 3.5 production
 * builds re-evaluate when a parent adds/removes a conditional named slot.
 */
function showPrimaryTray(): boolean {
  return props.showActions || !!slots['primary-actions'];
}

/** Leading secondary tray (#secondary-actions only), separated from primary. */
function showLeadingSecondary(): boolean {
  return !!slots['secondary-actions'];
}

function showHeaderRegion(): boolean {
  if (!props.showHeader) return false;
  return (
    !!props.pageTitle ||
    !!props.showTitleOverflow ||
    showPrimaryTray() ||
    showLeadingSecondary() ||
    !!slots.center ||
    !!slots.trailing
  );
}

/** Action Bar and/or header-extra (statusbar / Chart controls) as one chrome block. */
function showChromeHeader(): boolean {
  return showHeaderRegion() || !!slots['header-extra'];
}

/** Collection nav (category tree, etc.) under view-header, inside view-body. */
function showBodyNav(): boolean {
  const raw = slots.nav?.();
  if (raw == null) return false;
  return slotHasContent(Array.isArray(raw) ? raw : [raw]);
}
</script>
