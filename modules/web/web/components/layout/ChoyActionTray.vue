<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div
    data-anchor="choy.action-tray"
    data-testid="choy-action-tray"
    :data-zone="props.zone || undefined"
    :data-embedded="props.embedded ? 'true' : undefined"
    :role="props.embedded ? undefined : 'toolbar'"
    :aria-label="props.embedded ? undefined : props.ariaLabel"
    :class="
      cn(
        'choy-action-tray',
        props.embedded
          ? 'contents'
          : 'flex flex-wrap items-center gap-2 min-h-control',
        props.class,
      )
    "
  >
    <slot />
  </div>
</template>

<script setup lang="ts">
import { computed, provide } from 'vue';
import {
  ChoyActionChromeKey,
  ChoyActionChromeZones,
  type ChoyActionChrome,
  type ChoyActionChromeZone,
} from '../../composables/choyActionChrome';
import { cn, type ClassValue } from '../../lib/utils';

/**
 * Dense Admin Action tray: Button row at control height.
 * Optional zone/chrome provides default variant/size for nested ChoyActionButton
 * (and StatusbarButton); callers may override per button.
 * Callers must keep at most one soft-primary Button in a primary tray.
 */
defineOptions({ name: 'ChoyActionTray' });

const props = defineProps<{
  class?: ClassValue;
  /** Named chrome defaults for nested action buttons. */
  zone?: ChoyActionChromeZone;
  /** Explicit chrome; wins over zone when both are set. */
  chrome?: ChoyActionChrome;
  /** Nested inside another toolbar (e.g. list selection bar): no role, display:contents. */
  embedded?: boolean;
  ariaLabel?: string;
}>();

const resolvedChrome = computed((): ChoyActionChrome | null => {
  if (props.chrome) return props.chrome;
  if (props.zone) return ChoyActionChromeZones[props.zone];
  return null;
});

provide(ChoyActionChromeKey, resolvedChrome);
</script>
