// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { homeRoutes } from './homeRoutes';
import { getResourceDeclarationFromMeta } from '@/core/web/resource';

test('home route: /home is authenticated and granted to base.user', () => {
  expect(homeRoutes).toHaveLength(1);
  const home = homeRoutes[0] as any;
  expect(home.name).toBe('Home');
  expect(home.path).toBe('home');
  expect(home.meta?.requiresAuth).toBe(true);
  expect(getResourceDeclarationFromMeta(home.meta)?.id).toBe('web.route.home');
  expect(getResourceDeclarationFromMeta(home.meta)?.defaultRoles).toEqual(['base.user']);
});
