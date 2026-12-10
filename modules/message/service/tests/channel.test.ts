// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Channel, { assertChannelType, buildChatPairKey, CHANNEL_TYPES } from '../models/channel';
import ChannelMember from '../models/channel_member';
import { MessageErrCode, isMessageError } from '../error';
import { buildChannelDisplayName, buildChannelMemberDisplayName } from '../display_label';
import { __setMessageTargetRecordDialForTest } from '../target_record';

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');
const USER_A = 'usr_chat_a___________';
const USER_B = 'usr_chat_b___________';
const USER_C = 'usr_chat_c___________';

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  if (typeof xid === 'string' && xid.trim()) {
    return xid.trim().slice(0, 20);
  }
  const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${token}`.slice(0, 20);
}

function ensureRequestContext(): any {
  const root: any = (globalThis as any).$choysum ?? {};
  if (!root.request) root.request = {};
  if (!root.request.context) root.request.context = {};
  const jsCtx = root.request.context;
  if (!jsCtx.ctx) jsCtx.ctx = {};
  if (!jsCtx.req) jsCtx.req = {};
  if (!jsCtx.identity) jsCtx.identity = {};
  (globalThis as any).$choysum = root;
  return jsCtx;
}

const CHANNEL_RECORD_RULES = [
  'message.Channel:read',
  'message.Channel:write',
  'message.Channel:create',
  'message.Channel:delete',
  'Channel:read',
  'Channel:write',
  'Channel:create',
  'Channel:delete',
  'message.ChannelMember:read',
  'message.ChannelMember:write',
  'message.ChannelMember:create',
  'message.ChannelMember:delete',
  'ChannelMember:read',
  'ChannelMember:write',
  'ChannelMember:create',
  'ChannelMember:delete',
];

function resetRequestContext(userId: string): void {
  const jsCtx = ensureRequestContext();
  jsCtx.ctx = {};
  jsCtx.req = {
    depth: 0,
    companyMode: 'skip',
    fieldRuleMode: 'skip',
    recordRuleMode: 'allowlist',
    recordRuleAllow: CHANNEL_RECORD_RULES,
  };
  jsCtx.identity = { userId };
  delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
  delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
}

test('message channel helpers: ChannelType and ChatPairKey', () => {
  expect(CHANNEL_TYPES).toEqual(['chat', 'channel', 'group']);
  expect(assertChannelType('chat')).toBe('chat');
  expect(assertChannelType(' channel ')).toBe('channel');
  expect(() => assertChannelType('')).toThrow();
  expect(() => assertChannelType('dm')).toThrow();

  expect(buildChatPairKey(USER_B, USER_A)).toBe(`${USER_A}:${USER_B}`);
  expect(buildChatPairKey(USER_A, USER_B)).toBe(`${USER_A}:${USER_B}`);
  expect(() => buildChatPairKey(USER_A, USER_A)).toThrow();
  expect(() => buildChatPairKey('', USER_B)).toThrow();

  expect(buildChannelDisplayName('channel', 'General', null)).toBe('General');
  expect(buildChannelDisplayName('chat', 'placeholder', 'Alice')).toBe('Alice');
  expect(buildChannelDisplayName('chat', 'placeholder', { Id: 'u1', DisplayName: 'Bob' })).toBe('Bob');
  expect(buildChannelMemberDisplayName('Alice', 'General')).toBe('Alice · General');
  expect(String(buildChannelDisplayName('chat', { Id: 'x' }, null)).includes('[object Object]')).toBe(false);
});

test('message.Channel: Create rejects invalid ChannelType and ChatPairKey on non-chat', async () => {
  resetRequestContext(USER_A);
  let err: unknown;
  try {
    await Channel.Create({ Name: 'x', ChannelType: 'dm' } as any, ['Id'] as any);
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_CHANNEL_TYPE);

  err = undefined;
  try {
    await Channel.Create(
      { Name: 'ops', ChannelType: 'channel', ChatPairKey: buildChatPairKey(USER_A, USER_B) } as any,
      ['Id'] as any
    );
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
});

test('message.Channel: ChannelType is immutable after create', async () => {
  resetRequestContext(USER_A);
  const created = await Channel.Create(
    { Name: 'immutable', ChannelType: 'group' } as any,
    ['Id', 'ChannelType'] as any
  );
  const id = String((created as any).Id);
  let err: unknown;
  try {
    await Channel.UpdateById(id, { ChannelType: 'channel' } as any, ['Id'] as any);
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
  const browsed = await Channel.Browse(id, ['Id', 'ChannelType']);
  expect(String((browsed as any).ChannelType)).toBe('group');
});

test('message.Channel: ChatPairKey unique with CompanyId for chat', async () => {
  resetRequestContext(USER_A);
  const companyId = uid('co');
  const pair = buildChatPairKey(USER_A, USER_B);
  const first = await Channel.Create(
    {
      Name: 'chat-ab-1',
      ChannelType: 'chat',
      ChatPairKey: pair,
      CompanyId: companyId,
    } as any,
    ['Id', 'ChatPairKey'] as any
  );
  expect(String((first as any).ChatPairKey)).toBe(pair);

  let err: unknown;
  try {
    await Channel.Create(
      {
        Name: 'chat-ab-2',
        ChannelType: 'chat',
        ChatPairKey: pair,
        CompanyId: companyId,
      } as any,
      ['Id'] as any
    );
  } catch (e) {
    err = e;
  }
  expect(err).toBeTruthy();
});

test('message.ChannelMember: chat allows at most two members', async () => {
  resetRequestContext(USER_A);
  const chat = await Channel.Create(
    { Name: 'dm', ChannelType: 'chat' } as any,
    ['Id', 'ChannelType'] as any
  );
  const channelId = String((chat as any).Id);
  await ChannelMember.Create({ ChannelId: channelId, UserId: USER_A } as any, ['Id'] as any);
  await ChannelMember.Create({ ChannelId: channelId, UserId: USER_B } as any, ['Id'] as any);

  let err: unknown;
  try {
    await ChannelMember.Create({ ChannelId: channelId, UserId: USER_C } as any, ['Id'] as any);
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
});

test('message.ChannelMember: ChannelId+UserId is unique', async () => {
  resetRequestContext(USER_A);
  const channel = await Channel.Create(
    { Name: 'uniq-mem', ChannelType: 'group' } as any,
    ['Id'] as any
  );
  const channelId = String((channel as any).Id);
  await ChannelMember.Create({ ChannelId: channelId, UserId: USER_A } as any, ['Id'] as any);
  let err: unknown;
  try {
    await ChannelMember.Create({ ChannelId: channelId, UserId: USER_A } as any, ['Id'] as any);
  } catch (e) {
    err = e;
  }
  expect(err).toBeTruthy();
});

test('message.Channel: DisplayName for channel/group uses Name; chat prefers peer', async () => {
  resetRequestContext(USER_A);
  __setMessageTargetRecordDialForTest(((model: string) => {
    if (model === 'auth.User') {
      return {
        Search: async (condition: any) => {
          const id = String(condition?.[2] ?? '');
          if (id === USER_B) return [{ Id: USER_B, DisplayName: 'Peer User' }];
          return [{ Id: id, DisplayName: id }];
        },
      };
    }
    return { Search: async () => [] };
  }) as any);
  try {
    const named = await Channel.Create(
      { Name: 'General', ChannelType: 'channel' } as any,
      ['Id', 'DisplayName'] as any
    );
    expect(String((named as any).DisplayName)).toBe('General');

    const chat = await Channel.Create(
      { Name: 'chat-placeholder', ChannelType: 'chat' } as any,
      ['Id', 'DisplayName'] as any
    );
    const chatId = String((chat as any).Id);
    await ChannelMember.Create({ ChannelId: chatId, UserId: USER_A } as any, ['Id'] as any);
    await ChannelMember.Create({ ChannelId: chatId, UserId: USER_B } as any, ['Id'] as any);
    const browsed = await Channel.Browse(chatId, ['Id', 'DisplayName', 'ChannelType', 'Name']);
    expect(String((browsed as any).DisplayName)).toBe('Peer User');
    expect(String((browsed as any).DisplayName).includes('[object Object]')).toBe(false);
  } finally {
    __setMessageTargetRecordDialForTest(undefined);
  }
});

test('message.ChannelMember: DisplayName composes user · channel without [object Object]', async () => {
  resetRequestContext(USER_A);
  __setMessageTargetRecordDialForTest(((model: string) => {
    if (model === 'auth.User') {
      return { Search: async () => [{ Id: USER_A, DisplayName: 'Author' }] };
    }
    if (model === 'message.Channel') {
      return { Search: async () => [{ Id: 'ignored', Name: 'Room' }] };
    }
    return { Search: async () => [] };
  }) as any);
  try {
    const channel = await Channel.Create(
      { Name: 'Room', ChannelType: 'group' } as any,
      ['Id', 'Name'] as any
    );
    const channelId = String((channel as any).Id);
    // Point dial Channel id at the created row.
    __setMessageTargetRecordDialForTest(((model: string) => {
      if (model === 'auth.User') {
        return { Search: async () => [{ Id: USER_A, DisplayName: 'Author' }] };
      }
      if (model === 'message.Channel') {
        return { Search: async () => [{ Id: channelId, Name: 'Room', DisplayName: 'Room' }] };
      }
      return { Search: async () => [] };
    }) as any);

    const member = await ChannelMember.Create(
      { ChannelId: channelId, UserId: USER_A } as any,
      ['Id', 'DisplayName'] as any
    );
    expect(String((member as any).DisplayName)).toBe('Author · Room');
    expect(String((member as any).DisplayName).includes('[object Object]')).toBe(false);
  } finally {
    __setMessageTargetRecordDialForTest(undefined);
  }
});
