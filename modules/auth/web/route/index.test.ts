// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { registerGuard, setupRouter } from './index';

test('setupRouter registers guest/app routes and auth guards', () => {
  const added: Array<[string, unknown]> = [];
  const guards: unknown[] = [];
  setupRouter({
    router: {
      addRoute: (parent: string, route: unknown) => {
        added.push([parent, route]);
      },
      beforeEach: (guard: unknown) => {
        guards.push(guard);
      },
    },
  } as any);
  expect(added.some(([parent]) => parent === 'GuestLayout')).toBe(true);
  expect(added.some(([parent]) => parent === 'AppLayout')).toBe(true);
  expect(guards.length).toBe(4);
  expect(typeof registerGuard).toBe('function');
});
