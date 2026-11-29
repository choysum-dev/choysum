<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyButton
    v-if="aclVisible"
    v-bind="$attrs"
    :variant="resolvedVariant"
    :size="resolvedSize"
    :as="props.as"
    :class="props.class"
    :disabled="effectiveDisabled"
    :type="props.type"
    @click="onClick"
  >
    <slot />
  </ChoyButton>
</template>

<script setup lang="ts">
import { computed, inject, unref } from 'vue';
import ChoyButton from './ChoyButton.vue';
import type { ClassValue } from '../../lib/utils';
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

export type { ChoyActionConfirm };

/**
 * L3 action shell: ACL, confirm, busy, offline gate, then run/@execute.
 * Inner surface is always ChoyButton (L1). Does not call model methods by name.
 * When nested under ChoyActionTray zone chrome, omitted variant/size inherit the zone;
 * explicit props always win.
 */
defineOptions({ name: 'ChoyActionButton', inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    variant?: ChoyActionChromeVariant;
    size?: ChoyActionChromeSize;
    as?: string;
    class?: ClassValue;
    disabled?: boolean;
    busy?: boolean;
    type?: 'button' | 'submit' | 'reset';
    actionId?: string;
    hasAction?: (id: string | undefined) => boolean;
    actionMode?: ChoyActionMode;
    requiresConnectivity?: boolean;
    confirm?: ChoyActionConfirm;
    run?: () => void | Promise<void>;
  }>(),
  {
    // variant/size intentionally omitted: inherit ActionTray zone chrome when present.
    as: 'button',
    type: 'button',
    actionMode: 'hide',
    requiresConnectivity: true,
  },
);

const emit = defineEmits<{
  execute: [];
}>();

const chrome = inject(ChoyActionChromeKey, null);

const resolvedVariant = computed(
  (): ChoyActionChromeVariant => props.variant ?? unref(chrome)?.variant ?? 'default',
);
const resolvedSize = computed(
  (): ChoyActionChromeSize => props.size ?? unref(chrome)?.size ?? 'default',
);

const { pending, aclVisible, offlineBlocked, effectiveDisabled, activate } = useChoyActionPolicy(
  props,
  () => emit('execute'),
);

async function onClick(event: Event) {
  // Nested hosts (kanban cards, list rows) must not receive the same click.
  // Skip stopPropagation for as=span label chrome so the parent <label> still opens the file picker.
  await activate(event, {
    stopPropagation: props.as === 'button' || effectiveDisabled.value,
  });
}

defineExpose({
  onClick,
  effectiveDisabled,
  aclVisible,
  offlineBlocked,
  pending,
  resolvedVariant,
  resolvedSize,
});
</script>
