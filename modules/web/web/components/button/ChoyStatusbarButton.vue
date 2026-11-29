<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyActionButton
    v-bind="$attrs"
    :variant="resolvedVariant"
    :size="resolvedSize"
    :as="props.as"
    :class="resolvedClass"
    :disabled="props.disabled"
    :busy="props.busy"
    :type="props.type"
    :action-id="props.actionId"
    :has-action="props.hasAction"
    :action-mode="props.actionMode"
    :requires-connectivity="props.requiresConnectivity"
    :confirm="props.confirm"
    :run="props.run"
    @execute="emit('execute')"
  >
    <slot />
  </ChoyActionButton>
</template>

<script setup lang="ts">
import { computed, inject, unref } from 'vue';
import ChoyActionButton from './ChoyActionButton.vue';
import { cn, type ClassValue } from '../../lib/utils';
import {
  ChoyActionChromeKey,
  type ChoyActionChromeSize,
} from '../../composables/choyActionChrome';
import type { ChoyActionConfirm, ChoyActionMode } from '../../composables/useChoyActionPolicy';

/** Allowed visual variants for Form statusbar domain CTAs. */
export type ChoyStatusbarVariant =
  | 'outline-primary'
  | 'outline-destructive'
  | 'outline'
  | 'ghost';

/** Same size tokens as ChoyActionButton / ChoyButton. */
export type ChoyStatusbarButtonSize = ChoyActionChromeSize;

/**
 * Form statusbar domain CTA defaults: size sm + neutral outline (border-input).
 * Quiet at rest (Odoo-like peer actions); hover uses brand wash instead of accent gray.
 * Use variant=outline-destructive for deactivate / uninstall; outline-primary only when
 * a host truly needs a branded cage.
 * When nested under ActionTray zone=statusbar, omitted props inherit that chrome.
 */
defineOptions({ name: 'ChoyStatusbarButton', inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    variant?: ChoyStatusbarVariant;
    size?: ChoyStatusbarButtonSize;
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
    // variant/size omit → statusbar zone chrome, else outline/sm fallback below.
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
  (): ChoyStatusbarVariant =>
    (props.variant ?? unref(chrome)?.variant ?? 'outline') as ChoyStatusbarVariant,
);
const resolvedSize = computed(
  (): ChoyStatusbarButtonSize => props.size ?? unref(chrome)?.size ?? 'sm',
);

/**
 * Default outline: brand hover (not accent gray).
 * outline-primary: keep brand border, force foreground resting text.
 */
const resolvedClass = computed(() =>
  cn(
    resolvedVariant.value === 'outline'
      ? 'hover:bg-primary/10 hover:text-primary'
      : resolvedVariant.value === 'outline-primary'
        ? 'text-foreground hover:text-primary'
        : undefined,
    props.class,
  ),
);
</script>
