// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Form hosts provide this so inactive ChoyTab / collapsed ChoyCollapsible panes
 * stay mounted and field paths keep registering for Browse/Save returnFields.
 * Explicit forceMount on the pane still wins (including false to opt out).
 *
 * Providers must pass a plain boolean (ChoyFormView provides `true`). Consumers
 * inject once at setup; a Ref or later provide swap is not supported.
 */
import type { InjectionKey } from 'vue';

export const FORM_PANE_FORCE_MOUNT_KEY: InjectionKey<boolean> = Symbol('form-pane-force-mount');

/**
 * Explicit forceMount (including false) wins; otherwise inherit Form eager-mount.
 * Callers must keep absent as `undefined` (e.g. withDefaults forceMount: undefined).
 */
export function resolvePaneForceMount(
  explicit: boolean | undefined,
  formDefault: boolean,
): boolean {
  return explicit !== undefined ? !!explicit : !!formDefault;
}
