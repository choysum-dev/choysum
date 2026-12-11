// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { shouldAllowChannelCopy } from './channelFormActionGuards';

test('shouldAllowChannelCopy: blocks chat rows in RecordRow wrappers', () => {
  const rows = [
    {
      kind: 'record',
      key: 'c1',
      payload: {
        Id: 'c1',
        ChannelType: 'chat',
        ChatPairKey: 'u1:u2',
      },
    },
  ];
  expect(shouldAllowChannelCopy(rows, 'c1')).toBe(false);
});

test('shouldAllowChannelCopy: allows group channels', () => {
  const rows = [{ Id: 'g1', ChannelType: 'group', ChatPairKey: '' }];
  expect(shouldAllowChannelCopy(rows, 'g1')).toBe(true);
});

test('shouldAllowChannelCopy: blocks chat without pair key', () => {
  const rows = [{ payload: { Id: 'c2', ChannelType: 'chat', ChatPairKey: '' } }];
  expect(shouldAllowChannelCopy(rows, 'c2')).toBe(false);
});