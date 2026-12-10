// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withUser } from '@/core/service/api/context';
import { MessageErrCode, isMessageError, newMessageError, GrpcCode } from '../error';
import { __setMessageTargetRecordAuthForTest } from '../target_record';
import Channel from '../models/channel';
import ChannelMember from '../models/channel_member';
import Follower from '../models/follower';
import Message, {
  MESSAGE_POST_TIP_SOURCE,
  TOPIC_MESSAGE_NOTIFICATION_USER,
  TOPIC_MESSAGE_THREAD_CHANGED,
  __setMessagePublishTipForTest,
} from '../models/message';
import Notification from '../models/notification';

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');
const USER_A = 'usr_thr_a____________';
const USER_B = 'usr_thr_b____________';
const USER_C = 'usr_thr_c____________';
const CHANNEL_HOST = 'message.Channel';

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

const RECORD_RULES = [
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
  'message.Follower:read',
  'message.Follower:write',
  'message.Follower:create',
  'message.Follower:delete',
  'Follower:read',
  'Follower:write',
  'Follower:create',
  'Follower:delete',
  'message.Notification:read',
  'message.Notification:write',
  'message.Notification:create',
  'message.Notification:delete',
  'Notification:read',
  'Notification:write',
  'Notification:create',
  'Notification:delete',
  'message.MessageSubtype:read',
  'message.MessageSubtype:write',
  'message.MessageSubtype:create',
  'message.MessageSubtype:delete',
  'MessageSubtype:read',
  'MessageSubtype:write',
  'MessageSubtype:create',
  'MessageSubtype:delete',
];

function resetRequestContext(userId: string): void {
  const jsCtx = ensureRequestContext();
  jsCtx.ctx = {};
  jsCtx.req = {
    depth: 0,
    companyMode: 'skip',
    fieldRuleMode: 'skip',
    recordRuleMode: 'allowlist',
    recordRuleAllow: RECORD_RULES,
  };
  jsCtx.identity = { userId };
  delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
  delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
}

/** Probe Channel readability via membership (mirrors production assertTargetRecordReadable). */
async function installChannelMembershipAuth(): Promise<void> {
  __setMessageTargetRecordAuthForTest(async (model, resId) => {
    if (String(model || '').trim() !== CHANNEL_HOST) {
      throw newMessageError({
        code: MessageErrCode.PERMISSION_DENIED,
        message: 'Message is not allowed for this record',
      }).withGrpcCode(GrpcCode.PermissionDenied);
    }
    const userId = String((ensureRequestContext().identity as { userId?: string })?.userId || '').trim();
    if (!userId) {
      throw newMessageError({
        code: MessageErrCode.PERMISSION_DENIED,
        message: 'Message is not allowed for this record',
      }).withGrpcCode(GrpcCode.PermissionDenied);
    }
    const rows = await ChannelMember.sudo(
      () =>
        ChannelMember.Search(
          { And: [['ChannelId', '=', resId], ['UserId', '=', userId]] },
          { fields: ['Id'], limit: 1 }
        ),
      { hint: 'test.channelThread.membershipAuth' }
    );
    if (rows.length === 0) {
      throw newMessageError({
        code: MessageErrCode.PERMISSION_DENIED,
        message: 'Message is not allowed for this record',
      }).withGrpcCode(GrpcCode.PermissionDenied);
    }
  });
}

async function withChannelThreadScope<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  resetRequestContext(userId);
  await installChannelMembershipAuth();
  try {
    return await fn();
  } finally {
    __setMessageTargetRecordAuthForTest(undefined);
    __setMessagePublishTipForTest(undefined);
  }
}

test('message.Channel thread: member Post + SearchByRecord; non-member denied', async () => {
  resetRequestContext(USER_A);
  const chat = await Channel.GetOrCreateChat({ PeerUserId: USER_B }, ['Id'] as any);
  const channelId = String((chat as any).Id);

  await withChannelThreadScope(USER_A, async () => {
    const first = await Message.Post({
      Model: CHANNEL_HOST,
      ResId: channelId,
      Body: 'hello peer',
      Type: 'comment',
    });
    expect(String((first as any).Body)).toBe('hello peer');
    expect(String((first as any).ResId)).toBe(channelId);

    await Message.Post({ Model: CHANNEL_HOST, ResId: channelId, Body: 'second' });
    const rows = await Message.SearchByRecord(CHANNEL_HOST, channelId, ['Id', 'Body', 'CreatedAt']);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(String(rows[0].Body)).toBe('hello peer');
    expect(String(rows[1].Body)).toBe('second');
  });

  await withChannelThreadScope(USER_B, async () => {
    const rows = await Message.SearchByRecord(CHANNEL_HOST, channelId, ['Id', 'Body']);
    expect(rows.length).toBeGreaterThanOrEqual(2);
  });

  await withChannelThreadScope(USER_C, async () => {
    let postErr: unknown;
    try {
      await Message.Post({ Model: CHANNEL_HOST, ResId: channelId, Body: 'intruder' });
    } catch (e) {
      postErr = e;
    }
    expect(isMessageError(postErr)).toBe(true);
    expect((postErr as any).code).toBe(MessageErrCode.PERMISSION_DENIED);

    let searchErr: unknown;
    try {
      await Message.SearchByRecord(CHANNEL_HOST, channelId, ['Id']);
    } catch (e) {
      searchErr = e;
    }
    expect(isMessageError(searchErr)).toBe(true);
    expect((searchErr as any).code).toBe(MessageErrCode.PERMISSION_DENIED);
  });
});

test('message.Channel thread: Post fans out Notification + thread tip to peer follower', async () => {
  const published: any[] = [];
  __setMessagePublishTipForTest(event => {
    published.push(event);
  });

  try {
    resetRequestContext(USER_A);
    const chat = await Channel.GetOrCreateChat({ PeerUserId: USER_B }, ['Id'] as any);
    const channelId = String((chat as any).Id);

    // Lifecycle already Followed both members; assert Follow rows exist.
    const follows = await Follower.Search(
      {
        And: [
          ['Model', '=', CHANNEL_HOST],
          ['ResId', '=', channelId],
        ],
      },
      { fields: ['UserId'], limit: 10 }
    );
    expect(follows.map(r => String((r as Follower).UserId || '')).sort()).toEqual([USER_A, USER_B].sort());

    let messageId = '';
    await withChannelThreadScope(USER_A, async () => {
      // Re-install tip capture after withChannelThreadScope reset.
      __setMessagePublishTipForTest(event => {
        published.push(event);
      });
      const created = await Message.Post({
        Model: CHANNEL_HOST,
        ResId: channelId,
        Body: 'ping from A',
      });
      messageId = String((created as any).Id);
      expect(await Notification.SearchInbox()).toHaveLength(0);
    });

    await withChannelThreadScope(USER_B, async () => {
      const inbox = await Notification.SearchInbox({ unreadOnly: true });
      const hits = inbox.filter(
        row =>
          String(row.MessageId) === messageId &&
          String(row.Model) === CHANNEL_HOST &&
          String(row.ResId) === channelId
      );
      expect(hits).toHaveLength(1);
      expect(String(hits[0].AuthorUid)).toBe(USER_A);
      expect(hits[0].IsRead).toBe(false);
    });

    const threadTips = published.filter(
      item =>
        item.topic === TOPIC_MESSAGE_THREAD_CHANGED &&
        item.payload?.messageId === messageId &&
        item.payload?.resId === channelId
    );
    const inboxTips = published.filter(
      item => item.topic === TOPIC_MESSAGE_NOTIFICATION_USER && item.payload?.userId === USER_B
    );
    expect(threadTips).toHaveLength(1);
    expect(threadTips[0].source).toBe(MESSAGE_POST_TIP_SOURCE);
    expect(threadTips[0].payload).toEqual({
      model: CHANNEL_HOST,
      resId: channelId,
      messageId,
    });
    expect(inboxTips.length).toBeGreaterThanOrEqual(1);
  } finally {
    __setMessagePublishTipForTest(undefined);
    __setMessageTargetRecordAuthForTest(undefined);
  }
});

test('message.Channel thread: ChannelMember LastSeenMessageId after Post', async () => {
  resetRequestContext(USER_A);
  const channel = await Channel.CreateChannel({ Name: 'SeenThread', ChannelType: 'group' }, ['Id'] as any);
  const channelId = String((channel as any).Id);

  let messageId = '';
  await withChannelThreadScope(USER_A, async () => {
    const created = await Message.Post({
      Model: CHANNEL_HOST,
      ResId: channelId,
      Body: 'mark me seen',
    });
    messageId = String((created as any).Id);

    const members = await ChannelMember.Search(
      { And: [['ChannelId', '=', channelId], ['UserId', '=', USER_A]] },
      { fields: ['Id'], limit: 1 }
    );
    expect(members).toHaveLength(1);
    const memberId = String((members[0] as ChannelMember).Id);

    const updated = await ChannelMember.UpdateById(
      memberId,
      { LastSeenMessageId: messageId } as any,
      ['Id', 'LastSeenMessageId'] as any
    );
    expect(String((updated as any).LastSeenMessageId)).toBe(messageId);
  });
});

test('message.Channel Search membership scope hides non-member under recordRuleMode=apply', async () => {
  resetRequestContext(USER_A);
  const chat = await Channel.GetOrCreateChat({ PeerUserId: USER_B }, ['Id'] as any);
  const channelId = String((chat as any).Id);

  const jsCtx = ensureRequestContext();
  jsCtx.req.recordRuleMode = 'apply';
  jsCtx.identity = { userId: USER_C };
  const asStranger = await Channel.Search({ And: [['Id', '=', channelId]] } as any, {
    fields: ['Id'],
    limit: 1,
  } as any);
  expect(asStranger).toHaveLength(0);

  // Live target probe (no auth override): empty membership-scoped Search denies Post.
  __setMessageTargetRecordAuthForTest(undefined);
  let denied: unknown;
  try {
    await withUser(USER_C, () =>
      Message.Post({ Model: CHANNEL_HOST, ResId: channelId, Body: 'nope' })
    );
  } catch (e) {
    denied = e;
  }
  expect(isMessageError(denied)).toBe(true);
  expect((denied as any).code).toBe(MessageErrCode.PERMISSION_DENIED);
});
