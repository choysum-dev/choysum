// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  channelTypeLabel,
  formatChatMessageTime,
  humanizeSessionLabel,
  initialsFromLabel,
  isOwnChatMessage,
  peerIdFromChatPairKey,
} from './chatPanelLabels';

test('humanizeSessionLabel: chat:login:id → login', () => {
  expect(humanizeSessionLabel('chat:admin:dcd10snhsa6cq8d9rvm0', 'chat')).toBe('admin');
});

test('humanizeSessionLabel: opaque chat key → Direct message', () => {
  expect(humanizeSessionLabel('chat:dcd10snhsa6cq8d9rvm0:dcdxx', 'chat')).toBe('Direct message');
});

test('humanizeSessionLabel: empty chat → Direct message', () => {
  expect(humanizeSessionLabel('', 'chat')).toBe('Direct message');
});

test('humanizeSessionLabel: keeps plain channel names', () => {
  expect(humanizeSessionLabel('General', 'channel')).toBe('General');
});

test('initialsFromLabel: words and single token', () => {
  expect(initialsFromLabel('Alice Bob')).toBe('AB');
  expect(initialsFromLabel('admin')).toBe('AD');
  expect(initialsFromLabel('')).toBe('?');
});

test('isOwnChatMessage: matches id or username', () => {
  expect(isOwnChatMessage('u1', 'u1', 'admin')).toBe(true);
  expect(isOwnChatMessage('admin', 'u1', 'admin')).toBe(true);
  expect(isOwnChatMessage('other', 'u1', 'admin')).toBe(false);
});

test('channelTypeLabel: product wording', () => {
  expect(channelTypeLabel('chat')).toBe('Direct message');
  expect(channelTypeLabel('group')).toBe('Group');
  expect(channelTypeLabel('channel')).toBe('Channel');
});

test('formatChatMessageTime: empty and valid', () => {
  expect(formatChatMessageTime(null)).toBe('');
  expect(formatChatMessageTime('not-a-date')).toBe('');
  expect(formatChatMessageTime('2026-01-01T12:34:00Z')).toMatch(/\d/);
});

test('peerIdFromChatPairKey: picks the other user', () => {
  expect(peerIdFromChatPairKey('u1:u2', 'u1')).toBe('u2');
  expect(peerIdFromChatPairKey('u1:u2', 'u2')).toBe('u1');
  expect(peerIdFromChatPairKey('u1:u2', '')).toBe('');
  expect(peerIdFromChatPairKey('u1:u2', 'u3')).toBe('');
});
