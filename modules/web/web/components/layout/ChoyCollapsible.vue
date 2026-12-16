<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { computed, inject } from 'vue';
import { ChevronRight } from 'lucide-vue-next';
import { cn } from '../../lib/utils';
import Collapsible from '../vendor/ui/collapsible/Collapsible.vue';
import CollapsibleContent from '../vendor/ui/collapsible/CollapsibleContent.vue';
import CollapsibleTrigger from '../vendor/ui/collapsible/CollapsibleTrigger.vue';
import {
  FORM_PANE_FORCE_MOUNT_KEY,
  resolvePaneForceMount,
} from '@/web/web/composables/formPaneForceMount';

defineOptions({ name: 'ChoyCollapsible' });

const open = defineModel<boolean>('open', { default: false });

const props = withDefaults(
  defineProps<{
    class?: HTMLAttributes['class'];
    triggerClass?: HTMLAttributes['class'];
    contentClass?: HTMLAttributes['class'];
    /** Visible trigger label when #trigger is not provided. */
    title?: string;
    disabled?: boolean;
    defaultOpen?: boolean;
    /**
     * Keep content mounted while collapsed. When omitted, inherits Form default
     * (true under ChoyFormView) so nested field paths stay registered. Pass false
     * to opt out.
     */
    forceMount?: boolean;
  }>(),
  {
    title: '',
    disabled: false,
    defaultOpen: false,
    // Keep absent distinct from explicit false (Boolean props otherwise coerce to false).
    forceMount: undefined,
  },
);

const formPaneForceMount = inject(FORM_PANE_FORCE_MOUNT_KEY, false);
/** Explicit prop wins; otherwise Form hosts default to keeping panes mounted. */
const effectiveForceMount = computed(() =>
  resolvePaneForceMount(props.forceMount, !!formPaneForceMount),
);

const triggerLabel = computed(() => String(props.title || '').trim());
/** Force-mounted while collapsed: keep fields registered but out of focus/a11y tree. */
const forceMountedClosed = computed(() => !open.value && effectiveForceMount.value);
</script>

<template>
  <Collapsible
    v-model:open="open"
    data-slot="choy-collapsible"
    data-testid="choy-collapsible"
    :class="cn('choy-collapsible group/choy-collapsible', props.class)"
    :disabled="disabled"
    :default-open="defaultOpen"
  >
    <CollapsibleTrigger
      as-child
      :class="cn('choy-collapsible__trigger', triggerClass)"
    >
      <button
        type="button"
        class="flex w-full items-center gap-2 rounded-sm py-1 text-start text-sm font-medium text-foreground outline-none hover:bg-accent/30 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"
        :disabled="disabled || undefined"
        :aria-expanded="open ? 'true' : 'false'"
        data-testid="choy-collapsible-trigger"
      >
        <ChevronRight
          class="size-4 shrink-0 text-muted-foreground transition-transform rtl:rotate-180 group-data-[state=open]/choy-collapsible:rotate-90"
          aria-hidden="true"
        />
        <span class="min-w-0 flex-1">
          <slot name="trigger">{{ triggerLabel }}</slot>
        </span>
      </button>
    </CollapsibleTrigger>
    <CollapsibleContent
      :force-mount="effectiveForceMount"
      :class="cn('choy-collapsible__content pt-2', contentClass)"
      data-testid="choy-collapsible-content"
    >
      <div
        data-testid="choy-collapsible-body"
        :inert="forceMountedClosed || undefined"
        :aria-hidden="forceMountedClosed ? 'true' : undefined"
      >
        <slot />
      </div>
    </CollapsibleContent>
  </Collapsible>
</template>
