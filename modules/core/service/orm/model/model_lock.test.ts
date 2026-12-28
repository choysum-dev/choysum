// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { lockRowsById } from './model_lock';

test('lockRowsById sorts unique ids and searches each row with forUpdate', async () => {
  const calls: Array<{ condition: unknown; options: unknown }> = [];
  const Model = {
    async Search(condition: unknown, options: unknown) {
      calls.push({ condition, options });
      return [];
    },
  };

  const locked = await lockRowsById(Model as any, ['b', 'a', 'b', '', null], { withDeleted: true });
  expect(locked).toEqual(['a', 'b']);
  expect(calls).toEqual([
    {
      condition: { And: [['Id', '=', 'a']] },
      options: { fields: ['Id'], forUpdate: true, limit: 1, withDeleted: true },
    },
    {
      condition: { And: [['Id', '=', 'b']] },
      options: { fields: ['Id'], forUpdate: true, limit: 1, withDeleted: true },
    },
  ]);
});

test('lockRowsById skips search when no ids remain', async () => {
  let called = false;
  const Model = {
    async Search() {
      called = true;
      return [];
    },
  };
  expect(await lockRowsById(Model as any, ['', null])).toEqual([]);
  expect(called).toBe(false);
});
