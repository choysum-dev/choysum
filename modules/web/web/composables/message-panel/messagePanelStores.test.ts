// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { asChannelMemberRosterStore } from './messagePanelStores';

test('asChannelMemberRosterStore preserves the underlying store reference', () => {
  const store = {
    Search: async () => [],
    UpdateById: async () => ({ Id: 'm1' }),
    ListChannelMembers: async () => [],
  };
  expect(asChannelMemberRosterStore(store)).toBe(store);
});