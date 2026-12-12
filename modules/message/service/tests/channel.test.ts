// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Channel, {
  assertChannelType,
  assertChatPairKeyFormat,
  buildChatPairKey,
  CHANNEL_TYPES,
} from '../models/channel';
import ChannelMember from '../models/channel_member';
import Message from '../models/message';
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
  'message.Message:read',
  'message.Message:write',
  'message.Message:create',
  'message.Message:delete',
  'Message:read',
  'Message:write',
  'Message:create',
  'Message:delete',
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

function errorText(err: unknown): string {
  if (err == null) return '';
  const parts: string[] = [];
  if (err instanceof Error) {
    parts.push(err.message, err.name, String(err));
    const cause = (err as Error & { cause?: unknown }).cause;
    if (cause) parts.push(errorText(cause));
  } else if (typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    if ('message' in rec) parts.push(String(rec.message));
    if ('code' in rec) parts.push(String(rec.code));
    try {
      parts.push(JSON.stringify(err));
    } catch {
      parts.push(String(err));
    }
  } else {
    parts.push(String(err));
  }
  return parts.filter(Boolean).join('\n');
}

function expectUniqueOrInvalid(err: unknown): void {
  expect(err).toBeTruthy();
  // Repository SQL writes may wrap UNIQUE into validation_failed, or — on QuickJS CI —
  // only surface core.db EXECUTION_FAILED ("Failed to execute query") when the driver
  // error message is the ThrowError placeholder "[uninitialized]".
  const text = errorText(err);
  const isDomain = isMessageError(err) && (err as any).code === MessageErrCode.INVALID_ARGUMENT;
  const isUnique =
    /unique constraint|unique index|duplicate key|UNIQUE constraint failed|sql_unique_violation|sql constraint failed/i.test(
      text
    );
  const code = typeof err === 'object' && err !== null ? String((err as { code?: unknown }).code || '') : '';
  const domain = typeof err === 'object' && err !== null ? String((err as { domain?: unknown }).domain || '') : '';
  const isOpaqueDbFail =
    /Failed to execute query/i.test(text) ||
    (domain === 'core.db' && (code === 'EXECUTION_FAILED' || code === 'QUERY_FAILED'));
  if (!(isDomain || isUnique || isOpaqueDbFail)) {
    throw new Error(`expected unique/invalid membership error, got: ${text.slice(0, 500)}`);
  }
}

test('message channel helpers: ChannelType and ChatPairKey', () => {
  expect(CHANNEL_TYPES).toEqual(['chat', 'channel', 'group']);
  expect(assertChannelType('chat')).toBe('chat');
  expect(assertChannelType(' channel ')).toBe('channel');
  expect(() => assertChannelType('')).toThrow();
  expect(() => assertChannelType('dm')).toThrow();

  expect(buildChatPairKey(USER_B, USER_A)).toBe(`${USER_A}:${USER_B}`);
  expect(buildChatPairKey(USER_A, USER_B)).toBe(`${USER_A}:${USER_B}`);
  expect(assertChatPairKeyFormat(`${USER_B}:${USER_A}`)).toBe(`${USER_A}:${USER_B}`);
  expect(() => assertChatPairKeyFormat('only-one')).toThrow();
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

test('message.Channel: ChannelType and ChatPairKey are immutable after create', async () => {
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

  err = undefined;
  try {
    await Channel.UpdateById(id, { ChatPairKey: buildChatPairKey(USER_A, USER_B) } as any, ['Id'] as any);
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);

  const browsed = await Channel.Browse(id, ['Id', 'ChannelType']);
  expect(String((browsed as any).ChannelType)).toBe('group');
});

test('message.Channel: ChatPairKey unique with CompanyId and with null company', async () => {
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
        ChatPairKey: `${USER_B}:${USER_A}`,
        CompanyId: companyId,
      } as any,
      ['Id'] as any
    );
  } catch (e) {
    err = e;
  }
  expectUniqueOrInvalid(err);

  const nullPair = buildChatPairKey(USER_A, USER_C);
  await Channel.Create(
    { Name: 'chat-ac-null', ChannelType: 'chat', ChatPairKey: nullPair, CompanyId: null } as any,
    ['Id'] as any
  );
  err = undefined;
  try {
    await Channel.Create(
      { Name: 'chat-ac-null-2', ChannelType: 'chat', ChatPairKey: nullPair, CompanyId: null } as any,
      ['Id'] as any
    );
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
});

test('message.ChannelMember: chat allows at most two members', async () => {
  resetRequestContext(USER_A);
  const chat = await Channel.Create({ Name: 'dm', ChannelType: 'chat' } as any, ['Id', 'ChannelType'] as any);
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
  const channel = await Channel.Create({ Name: 'uniq-mem', ChannelType: 'group' } as any, ['Id'] as any);
  const channelId = String((channel as any).Id);
  await ChannelMember.Create({ ChannelId: channelId, UserId: USER_A } as any, ['Id'] as any);
  let err: unknown;
  try {
    await ChannelMember.Create({ ChannelId: channelId, UserId: USER_A } as any, ['Id'] as any);
  } catch (e) {
    err = e;
  }
  expectUniqueOrInvalid(err);
  const rows = await ChannelMember.Search(
    { And: [['ChannelId', '=', channelId], ['UserId', '=', USER_A]] },
    { fields: ['Id'], limit: 5 }
  );
  expect(rows.length).toBe(1);
});

test('message.ChannelMember: rejects ChannelId/UserId mutation on UpdateById', async () => {
  resetRequestContext(USER_A);
  const channel = await Channel.Create({ Name: 'no-move', ChannelType: 'group' } as any, ['Id'] as any);
  const other = await Channel.Create({ Name: 'other', ChannelType: 'group' } as any, ['Id'] as any);
  const member = await ChannelMember.Create(
    { ChannelId: String((channel as any).Id), UserId: USER_A } as any,
    ['Id'] as any
  );
  let err: unknown;
  try {
    await ChannelMember.UpdateById(String((member as any).Id), {
      ChannelId: String((other as any).Id),
    } as any);
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);

  err = undefined;
  try {
    await ChannelMember.UpdateById(String((member as any).Id), { UserId: USER_B } as any);
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
});

test('message.Channel: Copy rejects pair chats and allows plain channels', async () => {
  resetRequestContext(USER_A);
  const plain = await Channel.Create({ Name: 'CopyMe', ChannelType: 'group' } as any, ['Id'] as any);
  const copied = await Channel.Copy(String((plain as any).Id));
  expect(String((copied as any).Id)).not.toBe(String((plain as any).Id));

  const chat = await Channel.Create(
    { Name: 'chat-copy', ChannelType: 'chat', ChatPairKey: `${USER_B}:${USER_C}` } as any,
    ['Id'] as any
  );
  let err: unknown;
  try {
    await Channel.Copy(String((chat as any).Id));
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);

  const chatNoPair = await Channel.Create({ Name: 'chat-nopair', ChannelType: 'chat' } as any, ['Id'] as any);
  err = undefined;
  try {
    await Channel.Copy(String((chatNoPair as any).Id));
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);

  err = undefined;
  try {
    await Channel.Copy('missing-channel-id');
  } catch (e) {
    err = e;
  }
  expect(err).toBeTruthy();
});

test('message.ChannelMember: Create rejects LastSeenMessageId from another channel', async () => {
  resetRequestContext(USER_A);
  const channel = await Channel.Create({ Name: 'seen-create', ChannelType: 'group' } as any, ['Id'] as any);
  const channelId = String((channel as any).Id);
  const other = await Message.Create(
    { Type: 'comment', Body: 'other', Model: 'partner.Partner', ResId: uid('res') } as any,
    ['Id'] as any
  );
  let err: unknown;
  try {
    await ChannelMember.Create(
      { ChannelId: channelId, UserId: USER_A, LastSeenMessageId: String((other as any).Id) } as any,
      ['Id'] as any
    );
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);

  const onChannel = await Message.Create(
    { Type: 'comment', Body: 'hi', Model: 'message.Channel', ResId: channelId } as any,
    ['Id'] as any
  );
  const ok = await ChannelMember.Create(
    { ChannelId: channelId, UserId: USER_B, LastSeenMessageId: String((onChannel as any).Id) } as any,
    ['Id', 'LastSeenMessageId'] as any
  );
  expect(String((ok as any).LastSeenMessageId)).toBe(String((onChannel as any).Id));
});

test('message.ChannelMember: LastSeenMessageId must belong to the channel', async () => {
  resetRequestContext(USER_A);
  const channel = await Channel.Create({ Name: 'seen', ChannelType: 'group' } as any, ['Id'] as any);
  const channelId = String((channel as any).Id);
  const member = await ChannelMember.Create({ ChannelId: channelId, UserId: USER_A } as any, ['Id'] as any);
  const onChannel = await Message.Create(
    { Type: 'comment', Body: 'hi', Model: 'message.Channel', ResId: channelId } as any,
    ['Id'] as any
  );
  const other = await Message.Create(
    { Type: 'comment', Body: 'other', Model: 'partner.Partner', ResId: uid('res') } as any,
    ['Id'] as any
  );

  const ok = await ChannelMember.UpdateById(
    String((member as any).Id),
    { LastSeenMessageId: String((onChannel as any).Id) } as any,
    ['Id', 'LastSeenMessageId'] as any
  );
  expect(String((ok as any).LastSeenMessageId)).toBe(String((onChannel as any).Id));

  let err: unknown;
  try {
    await ChannelMember.UpdateById(String((member as any).Id), {
      LastSeenMessageId: String((other as any).Id),
    } as any);
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
});

test('message.Channel: DisplayName for channel/group uses Name; chat prefers peer', async () => {
  resetRequestContext(USER_A);
  __setMessageTargetRecordDialForTest(((model: string) => {
    if (model === 'auth.User') {
      return {
        Search: async (condition: any) => {
          const raw = condition?.[2];
          const ids = Array.isArray(raw) ? raw.map((item: unknown) => String(item)) : [String(raw ?? '')];
          if (ids.includes(USER_B)) return [{ Id: USER_B, DisplayName: 'Peer User' }];
          if (ids.includes('peerlogin')) return [{ Id: USER_B, DisplayName: 'Peer Login', Username: 'peerlogin' }];
          return ids.map((id: string) => ({ Id: id, DisplayName: id }));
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

    // Legacy Name `chat:login:id` must not leak into Message ResId chrome when peer is missing.
    const legacy = await Channel.Create(
      {
        Name: 'chat:admin:dcd10snhsa6cq8d9rvm0',
        ChannelType: 'chat',
        ChatPairKey: `${USER_A}:${USER_B}`,
      } as any,
      ['Id', 'DisplayName', 'Name'] as any
    );
    const legacyBrowsed = await Channel.Browse(String((legacy as any).Id), [
      'Id',
      'DisplayName',
      'Name',
      'ChatPairKey',
      'ChannelType',
    ]);
    expect(String((legacyBrowsed as any).DisplayName)).toBe('Peer User');
    expect(String((legacyBrowsed as any).Name)).toBe('chat:admin:dcd10snhsa6cq8d9rvm0');
  } finally {
    __setMessageTargetRecordDialForTest(undefined);
  }
});

test('message.Channel: CreateMany and Search membership scope empty without members', async () => {
  resetRequestContext(USER_A);
  const rows = await Channel.CreateMany(
    [
      { Name: 'g1', ChannelType: 'group' },
      { Name: 'g2', ChannelType: 'group' },
    ] as any,
    ['Id', 'Name'] as any
  );
  expect(rows).toHaveLength(2);

  // Force membership scoping (non-allowlist) with no memberships → empty Search/Count.
  const jsCtx = ensureRequestContext();
  jsCtx.req.recordRuleMode = 'apply';
  jsCtx.req.recordRuleAllow = CHANNEL_RECORD_RULES;
  const found = await Channel.Search({ And: [['Name', '=', 'g1']] } as any, { fields: ['Id'], limit: 10 } as any);
  expect(found).toHaveLength(0);
  expect(await Channel.Count({ And: [['Name', '=', 'g1']] } as any)).toBe(0);
});

test('message.ChannelMember: Update rejects identity and bulk LastSeen', async () => {
  resetRequestContext(USER_A);
  const channel = await Channel.Create({ Name: 'upd', ChannelType: 'group' } as any, ['Id'] as any);
  const member = await ChannelMember.Create(
    { ChannelId: String((channel as any).Id), UserId: USER_A } as any,
    ['Id'] as any
  );
  let err: unknown;
  try {
    await ChannelMember.Update({ And: [['Id', '=', String((member as any).Id)]] } as any, {
      UserId: USER_B,
    } as any);
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);

  err = undefined;
  try {
    await ChannelMember.Update({ And: [['Id', '=', String((member as any).Id)]] } as any, {
      LastSeenMessageId: uid('msg'),
    } as any);
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
});

test('message.ChannelMember: DisplayName composes user · channel without [object Object]', async () => {
  resetRequestContext(USER_A);
  const channel = await Channel.Create({ Name: 'Room', ChannelType: 'group' } as any, ['Id', 'Name'] as any);
  const channelId = String((channel as any).Id);
  __setMessageTargetRecordDialForTest(((model: string) => {
    if (model === 'auth.User') {
      return { Search: async () => [{ Id: USER_A, DisplayName: 'Author' }] };
    }
    if (model === 'message.Channel') {
      return { Search: async () => [{ Id: channelId, Name: 'Room', DisplayName: 'Room' }] };
    }
    return { Search: async () => [] };
  }) as any);
  try {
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
