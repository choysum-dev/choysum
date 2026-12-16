// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  FORM_PANE_FORCE_MOUNT_KEY,
  resolvePaneForceMount,
} from './formPaneForceMount';

test('FORM_PANE_FORCE_MOUNT_KEY is a unique symbol', () => {
  expect(typeof FORM_PANE_FORCE_MOUNT_KEY).toBe('symbol');
  expect(String(FORM_PANE_FORCE_MOUNT_KEY)).toContain('form-pane-force-mount');
});

test('resolvePaneForceMount: Form default when prop absent', () => {
  expect(resolvePaneForceMount(undefined, true)).toBe(true);
  expect(resolvePaneForceMount(undefined, false)).toBe(false);
});

test('resolvePaneForceMount: explicit true/false win over Form default', () => {
  expect(resolvePaneForceMount(false, true)).toBe(false);
  expect(resolvePaneForceMount(true, false)).toBe(true);
});
