// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import User from '@/auth/service/models/user/user';

test('auth.User DefaultGet fills Theme light and Density comfortable', async () => {
  const defaults = (await User.DefaultGet({} as any)) as any;
  expect(defaults.Theme).toBe('light');
  expect(defaults.Density).toBe('comfortable');
});

test('auth.User DefaultGet keeps explicit Theme and Density', async () => {
  const defaults = (await User.DefaultGet({
    Theme: 'dark',
    Density: 'compact',
  } as any)) as any;
  expect(defaults.Theme).toBe('dark');
  expect(defaults.Density).toBe('compact');
});

test('auth.User DefaultGet preserves explicit null Theme and Density', async () => {
  const defaults = (await User.DefaultGet({
    Theme: null,
    Density: null,
  } as any)) as any;
  expect(defaults.Theme).toBe(null);
  expect(defaults.Density).toBe(null);
});
