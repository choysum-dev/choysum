// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { ComputedRef, InjectionKey, Ref } from 'vue';

/** Presentation skin for ChoyAction: toolbar button vs dropdown menu item. */
export type ChoyActionAs = 'button' | 'menu-item';

/**
 * Provided by DropdownMenuContent as `menu-item` so nested ChoyAction defaults
 * to the menu skin. Explicit `as` on ChoyAction always wins.
 */
export const ChoyActionAsKey: InjectionKey<
  ChoyActionAs | null | Ref<ChoyActionAs | null> | ComputedRef<ChoyActionAs | null>
> = Symbol('choy.action-as');
