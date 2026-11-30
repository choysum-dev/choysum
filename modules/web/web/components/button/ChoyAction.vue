<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyButton
    v-if="isButton && aclVisible"
    v-bind="$attrs"
    :variant="resolvedVariant"
    :size="resolvedSize"
    :as="props.host"
    :class="props.class"
    :disabled="effectiveDisabled"
    :type="props.type"
    @click="onClick"
  >
    <slot />
  </ChoyButton>
  <DropdownMenuItem
    v-else-if="aclVisible"
    v-bind="$attrs"
    :class="props.class"
    :disabled="effectiveDisabled || pending"
    :inset="props.inset"
    :aria-busy="pending || undefined"
    :data-pending="pending ? 'true' : undefined"
    @select="onSelect"
  >
    <slot />
  </DropdownMenuItem>
</template>

<script setup lang="ts">
import { computed, inject, unref } from 'vue';
import ChoyButton from './ChoyButton.vue';
import DropdownMenuItem from '../vendor/ui/dropdown-menu/DropdownMenuItem.vue';
import type { ClassValue } from '../../lib/utils';
import {
  ChoyActionAsKey,
  type ChoyActionAs,
} from '../../composables/choyActionAs';
import {
  ChoyActionChromeKey,
  type ChoyActionChromeSize,
  type ChoyActionChromeVariant,
} from '../../composables/choyActionChrome';
import {
  useChoyActionPolicy,
  type ChoyActionConfirm,
  type ChoyActionMode,
} from '../../composables/useChoyActionPolicy';

export type { ChoyActionConfirm, ChoyActionAs };

/**
 * L3 action shell: ACL, confirm, busy, offline gate, then run/@execute.
 * `as=button` (default): ChoyButton skin; tray zone chrome supplies omitted variant/size.
 * `as=menu-item`: DropdownMenuItem skin (DropdownMenuContent provides this by default).
 * `host` is the DOM/element host for the button skin only (forwarded to ChoyButton `as`).
 */
defineOptions({ name: 'ChoyAction', inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    /** Presentation skin; omitted → inject from DropdownMenuContent, else button. */
    as?: ChoyActionAs;
    /** Button-skin DOM host (ChoyButton `as`); ignored for menu-item. */
    host?: string;
    variant?: ChoyActionChromeVariant;
    size?: ChoyActionChromeSize;
    class?: ClassValue;
    inset?: boolean;
    disabled?: boolean;
    busy?: boolean;
    type?: 'button' | 'submit' | 'reset';
    actionId?: string;
    /** Optional ACL override; omitted → ambient action ACL checker. */
    canAction?: (id: string | undefined) => boolean;
    actionMode?: ChoyActionMode;
    requiresConnectivity?: boolean;
    confirm?: ChoyActionConfirm;
    run?: () => void | Promise<void>;
  }>(),
  {
    // as intentionally omitted: inherit DropdownMenuContent provide when present.
    // variant/size intentionally omitted: inherit ActionTray zone chrome when button.
    host: 'button',
    type: 'button',
    actionMode: 'hide',
    requiresConnectivity: true,
  },
);

const emit = defineEmits<{
  execute: [];
}>();

const asInject = inject(ChoyActionAsKey, null);
const chrome = inject(ChoyActionChromeKey, null);

const resolvedAs = computed(
  (): ChoyActionAs => props.as ?? unref(asInject) ?? 'button',
);
const isButton = computed(() => resolvedAs.value === 'button');

const resolvedVariant = computed(
  (): ChoyActionChromeVariant =>
    isButton.value ? (props.variant ?? unref(chrome)?.variant ?? 'default') : 'default',
);
const resolvedSize = computed(
  (): ChoyActionChromeSize =>
    isButton.value ? (props.size ?? unref(chrome)?.size ?? 'default') : 'default',
);

const { pending, aclVisible, offlineBlocked, effectiveDisabled, activate } = useChoyActionPolicy(
  props,
  () => emit('execute'),
);

async function onClick(event: Event) {
  // Nested hosts (kanban cards, list rows) must not receive the same click.
  // Skip stopPropagation for host=span label chrome so the parent <label> still opens the file picker.
  // Call synchronously before awaiting activate (confirm / run) so the event does not bubble first.
  if (props.host === 'button' || effectiveDisabled.value) {
    event.stopPropagation();
  }
  await activate(event);
}

async function onSelect(event?: Event) {
  // Menu select should not bubble into clickable parents (kanban cards, list rows).
  // Payload may be missing in stubs / reka-ui select handlers — guard before calling.
  event?.stopPropagation?.();
  await activate(event);
}

defineExpose({
  onClick,
  onSelect,
  effectiveDisabled,
  aclVisible,
  offlineBlocked,
  pending,
  resolvedAs,
  resolvedVariant,
  resolvedSize,
});
</script>
