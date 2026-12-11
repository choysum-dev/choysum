// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { canChannelFormAction, shouldAllowChannelCopy } from './channelFormActionGuards';

const COPY_ACTION = 'message.action.channel_copy';
const EDIT_ACTION = 'message.action.channel_edit';
const allowAllAcl = () => true;
const denyCopyAcl = (actionId: string) => actionId !== COPY_ACTION;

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

test('shouldAllowChannelCopy: denies copy when detail row is missing', () => {
  const rows = [{ Id: 'g1', ChannelType: 'group', ChatPairKey: '' }];
  expect(shouldAllowChannelCopy(rows, 'missing')).toBe(false);
});

test('shouldAllowChannelCopy: allows copy in create mode without record id', () => {
  expect(shouldAllowChannelCopy([], '')).toBe(true);
});

test('shouldAllowChannelCopy: blocks group with stale pair key metadata', () => {
  const rows = [{ Id: 'g1', ChannelType: 'group', ChatPairKey: 'u1:u2' }];
  expect(shouldAllowChannelCopy(rows, 'g1')).toBe(false);
});

test('shouldAllowChannelCopy: blocks chat without pair key', () => {
  const rows = [{ payload: { Id: 'c2', ChannelType: 'chat', ChatPairKey: '' } }];
  expect(shouldAllowChannelCopy(rows, 'c2')).toBe(false);
});

test('canChannelFormAction: denies copy for pair chat when ACL allows', () => {
  const rows = [
    {
      kind: 'record',
      key: 'c1',
      payload: { Id: 'c1', ChannelType: 'chat', ChatPairKey: 'u1:u2' },
    },
  ];
  expect(canChannelFormAction(COPY_ACTION, rows, 'c1', allowAllAcl, COPY_ACTION)).toBe(false);
});

test('canChannelFormAction: allows copy for group channel when ACL allows', () => {
  const rows = [{ Id: 'g1', ChannelType: 'group', ChatPairKey: '' }];
  expect(canChannelFormAction(COPY_ACTION, rows, 'g1', allowAllAcl, COPY_ACTION)).toBe(true);
});

test('canChannelFormAction: denies copy when ACL denies even for group', () => {
  const rows = [{ Id: 'g1', ChannelType: 'group', ChatPairKey: '' }];
  expect(canChannelFormAction(COPY_ACTION, rows, 'g1', denyCopyAcl, COPY_ACTION)).toBe(false);
});

test('canChannelFormAction: non-copy actions only need ACL', () => {
  const rows = [{ Id: 'c1', ChannelType: 'chat', ChatPairKey: 'u1:u2' }];
  expect(canChannelFormAction(EDIT_ACTION, rows, 'c1', allowAllAcl, COPY_ACTION)).toBe(true);
});