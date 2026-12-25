// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { baseRoutes } from './routes';
import { appSettingActions, translationTermEditAction } from '../views/settings_actions';

test('base routes seed auth.admin grants and settings actions', () => {
  expect(baseRoutes.length).toBeGreaterThan(0);
  expect(
    baseRoutes.some((route) =>
      ((route.meta as { resource?: { defaultRoles?: string[] } } | undefined)?.resource?.defaultRoles || []).includes(
        'auth.admin',
      ),
    ),
  ).toBe(true);
  expect(appSettingActions).toBeTruthy();
  expect(translationTermEditAction).toBeTruthy();
});
