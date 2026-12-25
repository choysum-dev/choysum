// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { messageRoutes } from './routes';
import { messageSettingsAppMenu } from '../menu/menus';
import { appSettingActions, translationTermEditAction } from '../views/settings_actions';

test('message routes and menus seed auth.admin grants', () => {
  expect(messageRoutes.length).toBeGreaterThan(0);
  expect(
    messageRoutes.some((route) =>
      ((route.meta as { resource?: { defaultRoles?: string[] } } | undefined)?.resource?.defaultRoles || []).includes(
        'auth.admin',
      ),
    ),
  ).toBe(true);
  expect(
    ((messageSettingsAppMenu.meta as { resource?: { defaultRoles?: string[] } } | undefined)?.resource?.defaultRoles ||
      []) as string[],
  ).toEqual(['auth.admin']);
  expect(appSettingActions).toBeTruthy();
  expect(translationTermEditAction).toBeTruthy();
});
