// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { sandboxAppSettingViewSwitcherOptions } from './sandbox_app_setting_list_switcher';

test('sandboxAppSettingViewSwitcherOptions wires Settings/Parameters escapes', () => {
  const opts = sandboxAppSettingViewSwitcherOptions({
    settings: 'Settings View',
    list: 'Parameters View',
  });
  expect(opts).toEqual([
    { value: 'settings', label: 'Settings View', to: '/sandbox/settings' },
    { value: 'list', label: 'Parameters View', to: '/web/app-settings/sandbox' },
  ]);
});
