// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  buildChatTimeline,
  channelTypeLabel,
  messagePanelUserLabel,
  classifyChatDay,
  formatChatDayOther,
  chatSessionTimeLabel,
  formatChatMessageTime,
  formatChatSessionTime,
  formatSessionPreview,
  humanizeSessionLabel,
  initialsFromLabel,
  isOwnChatMessage,
  peerIdFromChatPairKey,
  previewMessageBody,
  shouldShowPeerUsername,
} from './messagePanelLabels';

test('humanizeSessionLabel: chat pair name → Direct message', () => {
  expect(humanizeSessionLabel('chat:admin:dcd10snhsa6cq8d9rvm0', 'chat')).toBe('Direct message');
  expect(humanizeSessionLabel('chat:u1:u2', 'chat')).toBe('Direct message');
});

test('humanizeSessionLabel: opaque chat key → Direct message', () => {
  expect(humanizeSessionLabel('chat:dcd10snhsa6cq8d9rvm0:dcdxx', 'chat')).toBe('Direct message');
});

test('humanizeSessionLabel: empty chat → Direct message', () => {
  expect(humanizeSessionLabel('', 'chat')).toBe('Direct message');
  expect(humanizeSessionLabel('', 'group')).toBe('Group');
  expect(humanizeSessionLabel('', 'channel')).toBe('Channel');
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
  expect(isOwnChatMessage('', 'u1', 'admin')).toBe(false);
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
  expect(formatChatMessageTime(new Date('2026-01-01T12:34:00Z'))).toMatch(/\d/);
});

test('formatChatSessionTime: today vs older day', () => {
  const now = new Date('2026-03-10T15:00:00');
  expect(formatChatSessionTime('2026-03-10T09:05:00', now)).toMatch(/\d/);
  expect(formatChatSessionTime('2026-03-09T09:05:00', now)).toMatch(/9|Mar|3/i);
  expect(formatChatSessionTime(null, now)).toBe('');
});

test('chatSessionTimeLabel: relative today and absolute older days', () => {
  const now = new Date('2026-03-10T15:00:00');
  expect(chatSessionTimeLabel(null, now)).toEqual({ kind: 'empty' });
  expect(chatSessionTimeLabel('2026-03-10T14:59:30', now)).toEqual({ kind: 'justNow' });
  expect(chatSessionTimeLabel('2026-03-10T14:40:00', now)).toEqual({ kind: 'minutes', n: 20 });
  expect(chatSessionTimeLabel('2026-03-10T12:00:00', now)).toEqual({ kind: 'hours', n: 3 });
  expect(chatSessionTimeLabel('2026-03-09T09:05:00', now).kind).toBe('absolute');
  expect(chatSessionTimeLabel('2026-03-10T16:00:00', now).kind).toBe('absolute');
  const justAfterMidnight = new Date('2026-03-10T00:10:00');
  expect(chatSessionTimeLabel('2026-03-09T23:50:00', justAfterMidnight).kind).toBe('absolute');
});

test('previewMessageBody: collapses and truncates', () => {
  expect(previewMessageBody('  hello\nworld  ')).toBe('hello world');
  expect(previewMessageBody('')).toBe('');
  expect(previewMessageBody('short', 20)).toBe('short');
  expect(previewMessageBody('x'.repeat(80)).endsWith('…')).toBe(true);
  expect(previewMessageBody('x'.repeat(72), 72)).toBe('x'.repeat(72));
});

test('previewMessageBody: grapheme truncation, fallback, and segmenter errors', () => {
  const intl = Intl as unknown as { Segmenter?: unknown };
  const original = intl.Segmenter;
  try {
    intl.Segmenter = undefined;
    expect(previewMessageBody('x'.repeat(80)).endsWith('…')).toBe(true);

    intl.Segmenter = class {
      segment() {
        throw new Error('segment failed');
      }
    };
    expect(previewMessageBody('y'.repeat(80)).endsWith('…')).toBe(true);

    intl.Segmenter = class {
      segment(text: string) {
        return [...text].map(segment => ({ segment }));
      }
    };
    expect(previewMessageBody('z'.repeat(80)).endsWith('…')).toBe(true);
    expect(previewMessageBody('abcdefghij', 4).endsWith('…')).toBe(true);

    intl.Segmenter = class {
      segment() {
        return [{ segment: 'longgrapheme' }];
      }
    };
    expect(previewMessageBody('anything-longer', 4)).toBe('…');

    intl.Segmenter = class {
      *segment() {
        yield { segment: '' };
      }
    };
    // Empty graphemes keep the original string when nothing is dropped... loop appends empty.
    expect(typeof previewMessageBody('abcdef', 4)).toBe('string');
  } finally {
    intl.Segmenter = original;
  }
});

test('messagePanelUserLabel: FullName wins over DisplayName=Username', () => {
  expect(
    messagePanelUserLabel({ Username: 'alice', DisplayName: 'alice', FullName: 'Alice Chen' })
  ).toBe('Alice Chen');
  expect(messagePanelUserLabel({ Username: 'alice', DisplayName: 'alice' })).toBe('alice');
  expect(messagePanelUserLabel({ Username: 'alice', DisplayName: 'A. Chen' })).toBe('A. Chen');
  expect(messagePanelUserLabel(undefined, 'fallback')).toBe('fallback');
  expect(messagePanelUserLabel({ Id: 'u9' })).toBe('u9');
  expect(messagePanelUserLabel({ FirstName: 'Ada', LastName: 'Lovelace' })).toBe('Ada Lovelace');
});

test('shouldShowPeerUsername: hide when identical to label', () => {
  expect(shouldShowPeerUsername('Alice Chen', 'alice')).toBe(true);
  expect(shouldShowPeerUsername('alice', 'alice')).toBe(false);
  expect(shouldShowPeerUsername('alice', '')).toBe(false);
  expect(shouldShowPeerUsername('', 'bob')).toBe(true);
});

test('classifyChatDay / formatSessionPreview / buildChatTimeline', () => {
  const now = new Date('2026-03-10T15:00:00');
  expect(classifyChatDay('2026-03-10T09:00:00', now)).toBe('today');
  expect(classifyChatDay('2026-03-09T09:00:00', now)).toBe('yesterday');
  expect(classifyChatDay('2026-03-01T09:00:00', now)).toBe('other');
  expect(formatChatDayOther('2026-03-01T09:00:00')).toMatch(/1|Mar|3/i);
  expect(formatSessionPreview('hi', { lastMessageOwn: true, ownPrefix: 'You: ' })).toBe('You: hi');
  expect(formatSessionPreview('hi', { lastMessageOwn: false, ownPrefix: 'You: ' })).toBe('hi');
  expect(formatSessionPreview('')).toBe('');
  expect(classifyChatDay('not-a-date', now)).toBe('other');
  expect(formatChatDayOther('not-a-date')).toBe('');

  const timeline = buildChatTimeline([
    { Id: '1', CreatedAt: '2026-03-09T10:00:00' },
    { Id: '2', CreatedAt: '2026-03-09T11:00:00' },
    { Id: '3', CreatedAt: '2026-03-10T09:00:00' },
  ]);
  expect(timeline.map(item => item.kind)).toEqual(['day', 'message', 'message', 'day', 'message']);
  const noDay = buildChatTimeline([{ Id: 'x', CreatedAt: 'not-a-date' }]);
  expect(noDay).toEqual([{ kind: 'message', row: { Id: 'x', CreatedAt: 'not-a-date' } }]);
});

test('peerIdFromChatPairKey: picks the other user', () => {
  expect(peerIdFromChatPairKey('u1:u2', 'u1')).toBe('u2');
  expect(peerIdFromChatPairKey('u1:u2', 'u2')).toBe('u1');
  expect(peerIdFromChatPairKey('u1:u2', '')).toBe('');
  expect(peerIdFromChatPairKey('u1:u2', 'u3')).toBe('');
  expect(peerIdFromChatPairKey('only-one', 'u1')).toBe('');
  expect(peerIdFromChatPairKey('a:b:c', 'u1')).toBe('');
});
