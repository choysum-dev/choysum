// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { ComputedRef, InjectionKey, Ref } from 'vue';

/** Visual tokens ActionButton resolves via zone chrome. */
export type ChoyActionChromeVariant =
  | 'default'
  | 'secondary'
  | 'outline'
  | 'outline-brand'
  | 'outline-primary'
  | 'outline-destructive'
  | 'soft-primary'
  | 'soft-destructive'
  | 'ghost'
  | 'destructive'
  | 'link';

export type ChoyActionChromeSize =
  | 'default'
  | 'sm'
  | 'lg'
  | 'icon'
  | 'xs'
  | 'icon-xs'
  | 'icon-sm'
  | 'icon-lg';

/** Optional look defaults for buttons nested under an ActionTray / chrome host. */
export type ChoyActionChrome = {
  variant?: ChoyActionChromeVariant;
  size?: ChoyActionChromeSize;
};

/**
 * Named zones for view chrome trays.
 * primary: soft-primary (New / Edit / Save); secondary + selection: ghost;
 * statusbar: outline-brand sm (Form domain CTAs). Explicit props always win.
 */
export type ChoyActionChromeZone = 'primary' | 'secondary' | 'selection' | 'statusbar';

export const ChoyActionChromeZones: Record<
  ChoyActionChromeZone,
  Required<Pick<ChoyActionChrome, 'variant' | 'size'>>
> = {
  primary: { variant: 'soft-primary', size: 'default' },
  secondary: { variant: 'ghost', size: 'default' },
  selection: { variant: 'ghost', size: 'default' },
  statusbar: { variant: 'outline-brand', size: 'sm' },
};

export const ChoyActionChromeKey: InjectionKey<
  ChoyActionChrome | null | Ref<ChoyActionChrome | null> | ComputedRef<ChoyActionChrome | null>
> = Symbol('choy.action-chrome');
