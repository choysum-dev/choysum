// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  buildChatTimeline,
  channelTypeLabel,
  chatUserLabel,
  classifyChatDay,
  formatChatDayOther,
  formatChatMessageTime,
  formatChatSessionTime,
  formatSessionPreview,
  humanizeSessionLabel,
  initialsFromLabel,
  isOwnChatMessage,
  peerIdFromChatPairKey,
  previewChatBody,
  shouldShowPeerUsername,
} from './chatPanelLabels';

test('humanizeSessionLabel: chat pair name → Direct message', () => {
  expect(humanizeSessionLabel('chat:admin:dcd10snhsa6cq8d9rvm0', 'chat')).toBe('Direct message');
  expect(humanizeSessionLabel('chat:u1:u2', 'chat')).toBe('Direct message');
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

test('humanizeSessionLabel: group chat: prefix stays visible', () => {
  expect(humanizeSessionLabel('chat:ops', 'group')).toBe('chat:ops');
});

test('initialsFromLabel: matches sidebar footer rules', () => {
  expect(initialsFromLabel('Alice Bob')).toBe('AB');
  expect(initialsFromLabel('admin')).toBe('A');
  expect(initialsFromLabel('bbb')).toBe('B');
  expect(initialsFromLabel('Jane 王')).toBe('J');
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
  expect(channelTypeLabel('custom')).toBe('custom');
  expect(channelTypeLabel('')).toBe('Channel');
});

test('formatChatMessageTime: empty and valid', () => {
  expect(formatChatMessageTime(null)).toBe('');
  expect(formatChatMessageTime('not-a-date')).toBe('');
  expect(formatChatMessageTime('2026-01-01T12:34:00Z')).toMatch(/\d/);
});

test('formatChatSessionTime: today vs older day', () => {
  const now = new Date('2026-03-10T15:00:00');
  expect(formatChatSessionTime('2026-03-10T09:05:00', now)).toMatch(/\d/);
  expect(formatChatSessionTime('2026-03-09T09:05:00', now)).toMatch(/9|Mar|3/i);
  expect(formatChatSessionTime(null, now)).toBe('');
});

test('previewChatBody: collapses and truncates', () => {
  expect(previewChatBody('  hello\nworld  ')).toBe('hello world');
  expect(previewChatBody('x'.repeat(80)).endsWith('…')).toBe(true);
});

test('chatUserLabel: FullName wins over DisplayName=Username', () => {
  expect(
    chatUserLabel({ Username: 'alice', DisplayName: 'alice', FullName: 'Alice Chen' })
  ).toBe('Alice Chen');
  expect(chatUserLabel({ Username: 'alice', DisplayName: 'alice' })).toBe('alice');
  expect(chatUserLabel({ Username: 'alice', DisplayName: 'A. Chen' })).toBe('A. Chen');
});

test('shouldShowPeerUsername: hide when identical to label', () => {
  expect(shouldShowPeerUsername('Alice Chen', 'alice')).toBe(true);
  expect(shouldShowPeerUsername('alice', 'alice')).toBe(false);
  expect(shouldShowPeerUsername('alice', '')).toBe(false);
});

test('classifyChatDay / formatSessionPreview / buildChatTimeline', () => {
  const now = new Date('2026-03-10T15:00:00');
  expect(classifyChatDay('2026-03-10T09:00:00', now)).toBe('today');
  expect(classifyChatDay('2026-03-09T09:00:00', now)).toBe('yesterday');
  expect(classifyChatDay('2026-03-01T09:00:00', now)).toBe('other');
  expect(formatChatDayOther('2026-03-01T09:00:00')).toMatch(/1|Mar|3/i);
  expect(formatSessionPreview('hi', { lastMessageOwn: true, ownPrefix: 'You: ' })).toBe('You: hi');
  expect(formatSessionPreview('hi', { lastMessageOwn: false, ownPrefix: 'You: ' })).toBe('hi');

  const timeline = buildChatTimeline([
    { Id: '1', CreatedAt: '2026-03-09T10:00:00' },
    { Id: '2', CreatedAt: '2026-03-09T11:00:00' },
    { Id: '3', CreatedAt: '2026-03-10T09:00:00' },
  ]);
  expect(timeline.map(item => item.kind)).toEqual(['day', 'message', 'message', 'day', 'message']);
});

test('peerIdFromChatPairKey: picks the other user', () => {
  expect(peerIdFromChatPairKey('u1:u2', 'u1')).toBe('u2');
  expect(peerIdFromChatPairKey('u1:u2', 'u2')).toBe('u1');
  expect(peerIdFromChatPairKey('u1:u2', '')).toBe('');
  expect(peerIdFromChatPairKey('u1:u2', 'u3')).toBe('');
});
