// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { ChoyViewSwitcherOption } from '@/web';

/** Settings ↔ Parameters escape destinations for the sandbox AppSetting list page. */
export function sandboxAppSettingViewSwitcherOptions(labels: {
  settings: string;
  list: string;
}): ChoyViewSwitcherOption[] {
  return [
    { value: 'settings', label: labels.settings, to: '/sandbox/settings' },
    { value: 'list', label: labels.list, to: '/web/app-settings/sandbox' },
  ];
}
