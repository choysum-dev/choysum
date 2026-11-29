<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <!--
    Column host: toolbar row + Vue-owned search-fit row (narrow SearchFit teleports here).
    data-slot=view-action-bar stays on the toolbar so width observers keep measuring it.

    Leading contract: [identity: title + ⋮] [actions: primary → secondary] | find | trailing
    (No rule between identity and actions — the ⋮ already marks the boundary.)
  -->
  <div
    class="choy-view-action-bar-host flex min-w-0 w-full flex-col"
    data-testid="choy-view-action-bar-host"
  >
    <div
      data-slot="view-action-bar"
      :data-layout="props.layout"
      :class="
        cn(
          // Region gap (ActionBar ↔ body) belongs on ChoyViewContainer.
          // pb-* here is only air between controls and the hairline when bordered.
          'min-w-0 items-center gap-3 overflow-x-auto border-b border-border min-h-control',
          !isBorderless(props.class) ? 'pb-2' : undefined,
          props.layout === 'thirds'
            ? 'grid grid-cols-[minmax(0,auto)_minmax(0,1fr)_auto]'
            : 'flex flex-nowrap justify-between',
          props.class,
        )
      "
    >
      <!-- Keep the first thirds-grid column even when actions are empty so center/trailing do not shift. -->
      <div
        v-if="showLeading()"
        data-slot="view-action-bar-leading"
        :class="
          cn(
            'flex min-w-0 flex-nowrap items-center gap-1',
            props.layout === 'split' ? 'flex-1' : '',
          )
        "
      >
        <div
          v-if="$slots.identity"
          data-slot="view-action-bar-identity"
          class="flex min-w-0 shrink-0 items-center gap-0.5"
        >
          <slot name="identity" />
        </div>

        <div
          v-if="showActionsCluster()"
          data-slot="view-action-bar-actions"
          class="flex min-w-0 flex-nowrap items-center gap-2"
        >
          <ChoyActionTray
            v-if="$slots['primary-actions']"
            zone="primary"
            :aria-label="props.primaryActionsLabel"
          >
            <slot name="primary-actions" />
          </ChoyActionTray>
          <template v-if="$slots['primary-actions'] && $slots['secondary-actions']">
            <Separator
              orientation="vertical"
              class="mx-0 !h-4 w-px shrink-0"
            />
          </template>
          <ChoyActionTray
            v-if="$slots['secondary-actions']"
            zone="secondary"
            :aria-label="props.secondaryActionsLabel"
          >
            <slot name="secondary-actions" />
          </ChoyActionTray>
          <div
            v-if="$slots['actions-overflow']"
            data-slot="view-action-bar-overflow"
            class="flex shrink-0 items-center"
          >
            <slot name="actions-overflow" />
          </div>
        </div>
      </div>
      <!--
        Thirds layout reserves the middle column even with no #center so trailing
        controls stay on the right (Form / Chart empty-pad contract).
      -->
      <div
        v-if="$slots.center || props.layout === 'thirds'"
        class="min-w-0 flex-1"
        data-slot="view-action-bar-center"
      >
        <slot name="center" />
      </div>
      <div
        v-if="$slots.trailing"
        class="flex shrink-0 items-center justify-end gap-3"
        data-slot="view-action-bar-trailing"
      >
        <slot name="trailing" />
      </div>
    </div>
    <div
      ref="searchFitRowRef"
      data-slot="search-fit-row"
      class="min-w-0"
    />
  </div>
</template>

<script setup lang="ts">
import { provide, ref, useSlots, type Ref } from 'vue';
import ChoyActionTray from '../layout/ChoyActionTray.vue';
import { Separator } from '../vendor/ui/separator';
import { cn, type ClassValue } from '../../lib/utils';
import { ChoySearchFitRowKey } from './choySearchFitContext';

defineOptions({ name: 'ChoyViewActionBar' });

const props = withDefaults(
  defineProps<{
    class?: ClassValue;
    /** split = flex toolbar; thirds = grid with a center column. */
    layout?: 'split' | 'thirds';
    primaryActionsLabel?: string;
    secondaryActionsLabel?: string;
  }>(),
  {
    layout: 'split',
    primaryActionsLabel: 'Primary actions',
    secondaryActionsLabel: 'Secondary actions',
  },
);

const slots = useSlots();
const searchFitRowRef = ref<HTMLElement | null>(null);
// Template-ref Element typings diverge from lib.dom HTMLElement under QuickJS.
provide(ChoySearchFitRowKey, searchFitRowRef as unknown as Ref<HTMLElement | null>);

function showActionsCluster(): boolean {
  return !!(slots['primary-actions'] || slots['secondary-actions'] || slots['actions-overflow']);
}

function showLeading(): boolean {
  return !!(slots.identity || showActionsCluster() || props.layout === 'thirds');
}

/** True when the consumer clears the bottom hairline (no pb air needed). */
function isBorderless(value: ClassValue | undefined): boolean {
  if (value == null || value === false || value === '') return false;
  if (typeof value === 'string') {
    return /(?:^|\s)(?:!)?border-b-0(?:\s|$)/.test(value) || /\[border-bottom-width:0px\]/.test(value);
  }
  if (typeof value === 'number') return false;
  if (Array.isArray(value)) return value.some((item) => isBorderless(item as ClassValue));
  if (typeof value === 'object') {
    return Object.entries(value).some(
      ([key, on]) =>
        !!on &&
        (/(?:^|:)(?:!)?border-b-0(?:$|:)/.test(key) || key.includes('[border-bottom-width:0px]')),
    );
  }
  return false;
}
</script>
