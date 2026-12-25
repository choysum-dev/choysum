// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { partnerMenus, partnerSettingsAppMenu } from './menus';

test('partner menus seed auth.admin grants', () => {
  expect(
    ((partnerSettingsAppMenu.meta as { resource?: { defaultRoles?: string[] } } | undefined)?.resource?.defaultRoles ||
      []) as string[],
  ).toEqual(['auth.admin']);
  expect(
    ((partnerMenus[0]?.meta as { resource?: { defaultRoles?: string[] } } | undefined)?.resource?.defaultRoles ||
      []) as string[],
  ).toEqual(['auth.admin']);
});
