// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Form hosts provide this so inactive ChoyTab / collapsed ChoyCollapsible panes
 * stay mounted and field paths keep registering for Browse/Save returnFields.
 * Explicit forceMount on the pane still wins (including false to opt out).
 */
import type { InjectionKey } from 'vue';

export const FORM_PANE_FORCE_MOUNT_KEY: InjectionKey<boolean> = Symbol('form-pane-force-mount');
