<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <DropdownMenu
    v-if="showMenu"
    v-model:open="menuOpen"
    :modal="!hoverOpen"
  >
    <!-- Hover host outside trigger so dismiss returns focus to the slotted button. -->
    <div
      class="inline-flex min-w-0 max-w-full"
      data-slot="page-io-menu-trigger-host"
      @pointerenter="onTriggerEnter"
      @pointerleave="onTriggerLeave"
    >
      <DropdownMenuTrigger as-child>
        <slot name="trigger" :open="menuOpen" :aria-label="menuAriaLabel">
          <ChoyButton
            type="button"
            variant="ghost"
            size="icon"
            :aria-label="menuAriaLabel"
            data-testid="page-io-menu-trigger"
          >
            <EllipsisVertical class="size-4" aria-hidden="true" />
          </ChoyButton>
        </slot>
      </DropdownMenuTrigger>
    </div>
    <DropdownMenuContent
      :align="contentAlign"
      @pointerenter="onContentEnter"
      @pointerleave="onContentLeave"
    >
      <template v-for="item in visibleItems" :key="item.key">
        <!-- Export split: MenuItem = quick CSV; gear is OUTSIDE the item so it cannot fire @select. -->
        <div
          v-if="item.key === 'export' && splitExportRow"
          class="group/export-row relative flex items-stretch rounded-sm pe-1 hover:bg-accent"
          data-testid="page-io-menu-export-row"
        >
          <DropdownMenuItem
            :disabled="item.disabled || quickExportBusy"
            class="min-w-0 flex-1 gap-2 bg-transparent pe-9 focus:bg-transparent data-[highlighted]:bg-transparent"
            data-testid="page-io-menu-export"
            @select="onQuickExportSelect"
          >
            <Download class="size-4 shrink-0" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate">{{ item.label }}</span>
          </DropdownMenuItem>
          <TooltipProvider :delay-duration="300">
            <Tooltip>
              <TooltipTrigger as-child>
                <button
                  type="button"
                  class="absolute end-1 top-1/2 z-10 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground group-hover/export-row:text-accent-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  data-testid="page-io-menu-export-settings"
                  :aria-label="exportSettingsAriaLabel"
                  :disabled="item.disabled"
                  @click.prevent="onExportSettingsClick"
                  @pointerdown.stop.prevent
                >
                  <SlidersHorizontal class="size-4" aria-hidden="true" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right" :side-offset="6">
                {{ exportSettingsAriaLabel }}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
        <ChoyAction
          v-else
          :disabled="item.disabled"
          :data-testid="`page-io-menu-${item.key}`"
          @execute="onCommand(item.key)"
        >
          <Upload v-if="item.key === 'import'" class="size-4" aria-hidden="true" />
          <Download v-else-if="item.key === 'export'" class="size-4" aria-hidden="true" />
          {{ item.label }}
        </ChoyAction>
      </template>
      <template v-if="$slots.default">
        <DropdownMenuSeparator v-if="visibleItems.length" />
        <slot />
      </template>
    </DropdownMenuContent>
  </DropdownMenu>

  <RecordImportShell
    v-if="importEnabled"
    v-model:open="importOpen"
    :model="resolvedModel"
    :config="importShellConfig"
    :company-id="actionCompanyId"
    @imported="onImported"
  />
  <RecordExportShell
    v-if="exportEnabled"
    v-model:open="exportOpen"
    :model="resolvedModel"
    :store="resolvedStore!"
    :list-ref="resolvedListRef"
    :company-id="actionCompanyId"
  />
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useSlots, watch } from 'vue';
import { Download, EllipsisVertical, SlidersHorizontal, Upload } from 'lucide-vue-next';
import ChoyButton from '../button/ChoyButton.vue';
import ChoyAction from '../button/ChoyAction.vue';
import DropdownMenu from '../vendor/ui/dropdown-menu/DropdownMenu.vue';
import DropdownMenuContent from '../vendor/ui/dropdown-menu/DropdownMenuContent.vue';
import DropdownMenuItem from '../vendor/ui/dropdown-menu/DropdownMenuItem.vue';
import DropdownMenuSeparator from '../vendor/ui/dropdown-menu/DropdownMenuSeparator.vue';
import DropdownMenuTrigger from '../vendor/ui/dropdown-menu/DropdownMenuTrigger.vue';
import Tooltip from '../vendor/ui/tooltip/Tooltip.vue';
import TooltipContent from '../vendor/ui/tooltip/TooltipContent.vue';
import TooltipProvider from '../vendor/ui/tooltip/TooltipProvider.vue';
import TooltipTrigger from '../vendor/ui/tooltip/TooltipTrigger.vue';
import { createTranslate } from '@/web/web/i18n';
import { useRecordIoMenu } from '@/web/web/composables/useRecordIoMenu';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import type { PageIoMenuItem, RecordIoConfig } from '@/web/web/composables/recordIoTypes';
import {
  useRecordExportScope,
  type RecordExportListRef,
} from '@/web/web/composables/useRecordExportScope';
import { useQuickRecordExport } from '@/web/web/composables/export/useQuickRecordExport';
import { useResolvedOptionalPageStore, usePageContext } from '@/web/web/composables/usePageContext';
import { RecordImportShell } from '@/web/web/dialogs/import';
import { RecordExportShell } from '@/web/web/dialogs/export';

defineOptions({ name: 'ChoyPageIoMenu' });

export type PageIoMenuListRef = RecordExportListRef & {
  refresh?: () => Promise<void> | void;
};

type PageIoStore = {
  storeId?: string;
  fullModelName?: string;
  state?: { result?: { total?: number } };
};

const props = withDefaults(
  defineProps<{
    /** Low-level menu entries. When omitted, items are derived from action flags. */
    items?: PageIoMenuItem[];
    /** Enable Import panel and menu item. */
    actionImport?: boolean;
    /** Enable Export panel and menu item. */
    actionExport?: boolean;
    /** Optional CSV upload hint for ImportPanel. */
    actionImportUploadHint?: string;
    /** Optional default column mapping for ImportPanel. */
    actionImportColumnMapping?: Record<string, string>;
    /** List/kanban store; falls back to Page provided store when omitted. */
    store?: PageIoStore;
    /** Explicit list/kanban target; falls back to the page-registered main view. */
    actionListRef?: PageIoMenuListRef | null;
    /** Optional company override for import/export panels. */
    actionCompanyId?: string;
    /**
     * Open on pointer enter (non-modal so the pointer can reach the portaled
     * content). Click/focus still toggles via the trigger.
     */
    hoverOpen?: boolean;
    /** Dropdown content alignment (logical start/end; default end = chevron side). */
    contentAlign?: 'start' | 'center' | 'end';
  }>(),
  {
    hoverOpen: false,
    contentAlign: 'end',
  },
);

const emit = defineEmits<{
  (e: 'imported'): void;
}>();

const { _t } = createTranslate('web', { scope: 'web/components/layout/ChoyPageIoMenu' });
const slots = useSlots();

const importOpen = ref(false);
const exportOpen = ref(false);
const menuOpen = ref(false);
let closeTimer: ReturnType<typeof setTimeout> | null = null;

const pageCtx = usePageContext();
const resolvedStore = useResolvedOptionalPageStore<PageIoStore>(() => props.store);
const resolvedModel = computed(() => {
  const store = resolvedStore.value as
    | { fullModelName?: string; application?: string; modelName?: string }
    | null
    | undefined;
  const full = String(store?.fullModelName ?? '').trim();
  if (full) return full;
  const app = String(store?.application ?? '').trim();
  const name = String(store?.modelName ?? '').trim();
  if (app && name) return `${app}.${name}`;
  return '';
});
const resolvedListRef = computed(
  () => props.actionListRef ?? pageCtx?.actionTarget.value ?? null,
);

const requestedConfig = computed<RecordIoConfig>(() => {
  const config: RecordIoConfig = {};
  if (props.actionImport) {
    config.import = {
      enabled: true,
      uploadHint: props.actionImportUploadHint,
      columnMapping: props.actionImportColumnMapping,
    };
  }
  if (props.actionExport) {
    config.export = { enabled: true };
  }
  return config;
});

const importEnabled = computed(() => !!props.actionImport && !!resolvedModel.value);
const exportEnabled = computed(
  () => !!props.actionExport && !!resolvedStore.value && !!resolvedModel.value,
);
/** Split export row only for derived actionExport (not custom items-only menus). */
const splitExportRow = computed(() => !!props.actionExport);

/** Proxy so useRecordExportScope re-reads storeId when the page store resolves. */
const exportScopeStore = {
  get storeId() {
    return resolvedStore.value?.storeId;
  },
  get state() {
    return resolvedStore.value?.state;
  },
};

const exportScope = useRecordExportScope({
  store: exportScopeStore,
  getListRef: () => resolvedListRef.value,
});

const { busy: quickExportBusy, runQuickExport } = useQuickRecordExport({
  model: () => resolvedModel.value,
  companyId: () => String(props.actionCompanyId ?? '').trim() || exportScope.companyId.value,
  ids: () => exportScope.ids.value,
  domain: () => exportScope.domain.value,
  fields: () => exportScope.defaultFields.value,
});

const exportSettingsAriaLabel = computed(() => _t('Customize export fields'));

// Title-row entries follow the page action flags; panels still require a model.
const menuConfig = computed<RecordIoConfig>(() => requestedConfig.value);

const importShellConfig = computed<RecordIoConfig>(() => ({
  import: {
    enabled: true,
    uploadHint: props.actionImportUploadHint,
    columnMapping: props.actionImportColumnMapping,
  },
}));

function openPanel(kind: 'import' | 'export') {
  const enabled = kind === 'import' ? importEnabled.value : exportEnabled.value;
  if (!enabled) {
    // Entries stay reachable from action flags; fail loudly when the panel cannot open.
    ChoyMessage.warning(_t('No model/store available for this action.'));
    return;
  }
  if (kind === 'import') importOpen.value = true;
  else exportOpen.value = true;
}

const { items: configItems } = useRecordIoMenu({
  config: menuConfig,
  openImport: () => openPanel('import'),
  openExport: () => openPanel('export'),
});

const visibleItems = computed(() => {
  const useDerived = props.actionImport || props.actionExport;
  const source = props.items ?? (useDerived ? configItems.value : []);
  return source.filter(item => !item.hidden);
});

const showMenu = computed(() => visibleItems.value.length > 0 || !!slots.default);
const menuAriaLabel = computed(() =>
  visibleItems.value.length && !slots.default ? _t('Import and export') : _t('More actions'),
);

/** True while the open state was entered via hover (not click/keyboard). */
let openedByHover = false;
const HOVER_CLOSE_DELAY_MS = 160;

function clearCloseTimer() {
  if (closeTimer != null) {
    clearTimeout(closeTimer);
    closeTimer = null;
  }
}

function openFromHover() {
  if (!props.hoverOpen) return;
  clearCloseTimer();
  // Only claim hover ownership when hover is what opens a closed menu.
  // Pointer entry into an already click/keyboard-opened menu must not flip ownership.
  if (!menuOpen.value) {
    openedByHover = true;
    menuOpen.value = true;
  }
}

function closeFromHover() {
  if (!openedByHover) return;
  clearCloseTimer();
  menuOpen.value = false;
  openedByHover = false;
}

// Escape / trigger toggle / v-model close must drop hover ownership and cancel the delay.
// Sync flush so a same-tick pointer leave cannot schedule close on stale ownership.
watch(
  menuOpen,
  isOpen => {
    if (isOpen) return;
    openedByHover = false;
    clearCloseTimer();
  },
  { flush: 'sync' },
);

function flushHoverClose() {
  // Clear any pending id first so a manual flush does not race a live timer.
  clearCloseTimer();
  if (!openedByHover) return;
  closeFromHover();
}

function scheduleHoverClose() {
  // Click/keyboard-opened menus must not dismiss on a brief pointer leave.
  if (!props.hoverOpen || !openedByHover) return;
  clearCloseTimer();
  closeTimer = setTimeout(flushHoverClose, HOVER_CLOSE_DELAY_MS);
}

function onTriggerEnter() {
  openFromHover();
}

function onTriggerLeave() {
  scheduleHoverClose();
}

function onContentEnter() {
  openFromHover();
}

function onContentLeave() {
  scheduleHoverClose();
}

function onCommand(key: string) {
  const item = visibleItems.value.find(entry => entry.key === key);
  if (item && !item.disabled) {
    item.onClick();
  }
}

async function onQuickExportSelect() {
  const item = visibleItems.value.find(entry => entry.key === 'export');
  if (!item || item.disabled) return;
  if (!exportEnabled.value) {
    ChoyMessage.warning(_t('No model/store available for this action.'));
    return;
  }
  await runQuickExport();
}

function onExportSettingsClick() {
  const item = visibleItems.value.find(entry => entry.key === 'export');
  if (!item || item.disabled) return;
  menuOpen.value = false;
  openPanel('export');
}

function onImported() {
  void resolvedListRef.value?.refresh?.();
  emit('imported');
}

onBeforeUnmount(() => {
  clearCloseTimer();
});

defineExpose({ onCommand, menuOpen });
</script>
