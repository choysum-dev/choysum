// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withUser } from '@/core/service/api/context';
import { MessageErrCode, isMessageError, newMessageError, GrpcCode } from '../error';
import { __setMessageTargetRecordAuthForTest } from '../target_record';
import Channel from '../models/channel';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { dial } from '@/core/service/orm/model/model_pool';

async function mainCompanyId(): Promise<string> {
  return await withPermissionGraphBypass(async () => {
    const Company = dial('base.Company') as any;
    const rows = await Company.Search(['Code', '=', 'MAIN'], { fields: ['Id'], limit: 1 });
    const id = String(rows?.[0]?.Id || '').trim();
    if (!id) throw new Error('MAIN company missing');
    return id;
  });
}

async function ensureAuthUsers(ids: string[]): Promise<void> {
  const User = dial('auth.User') as any;
  const companyId = await mainCompanyId();
  await withPermissionGraphBypass(async () => {
    for (const id of ids) {
      const existing = await User.Search(['Id', '=', id], { fields: ['Id'], limit: 1 });
      if (Array.isArray(existing) && existing.length > 0) continue;
      await User.Create(
        {
          Id: id,
          Username: id,
          Email: `${id}@example.com`,
          PasswordHash: 'test',
          FirstName: 'Peer',
          LastName: 'User',
          CompanyId: companyId,
        },
        ['Id']
      );
    }
  });
}

/** Assigns auth.role_user so apply-mode Channel empty-And grants can fire. */
async function grantBaseUserRole(ids: string[]): Promise<void> {
  const Role = dial('auth.Role') as any;
  const UserRole = dial('auth.UserRole') as any;
  await withPermissionGraphBypass(async () => {
    const roles = await Role.Search(['Code', '=', 'auth.user'], { fields: ['Id'], limit: 1 });
    const roleId = String((roles as any)?.[0]?.Id || '').trim();
    if (!roleId) throw new Error('missing auth.role_user');
    for (const userId of ids) {
      const existing = await UserRole.Search(
        { And: [['UserId', '=', userId], ['RoleId', '=', roleId], ['GrantAllCompanies', '=', true]] },
        { fields: ['Id'], limit: 1 }
      );
      if (Array.isArray(existing) && existing.length > 0) continue;
      await UserRole.Create(
        { UserId: { Id: userId } as any, RoleId: { Id: roleId } as any, GrantAllCompanies: true } as any,
        ['Id']
      );
    }
  });
}

/** Turns on production-like record rules and switches the acting user. */
function enterApplyMode(userId: string): void {
  const jsCtx = ensureRequestContext();
  jsCtx.req.recordRuleMode = 'apply';
  jsCtx.identity = { userId };
  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
  delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
  delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
}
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
const USER_FAN_A = 'usr_thr_fa___________';
const USER_FAN_B = 'usr_thr_fb___________';
const USER_SCOPE_A = 'usr_thr_sa___________';
const USER_SCOPE_B = 'usr_thr_sb___________';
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

function clearTestHooks(): void {
  __setMessageTargetRecordAuthForTest(undefined);
  __setMessagePublishTipForTest(undefined);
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
    // Keep publish-tip hook intact for multi-scope fan-out tests; only clear auth override.
    __setMessageTargetRecordAuthForTest(undefined);
  }
}

test('message.Channel thread: member Post + SearchByRecord; non-member denied', async () => {
  try {
    resetRequestContext(USER_A);
    await ensureAuthUsers([USER_A, USER_B, USER_C]);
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
      // SearchByRecord orders by CreatedAt ascending (message contract).
      const bodies = rows.map(r => String(r.Body));
      expect(bodies.includes('hello peer')).toBe(true);
      expect(bodies.includes('second')).toBe(true);
      const helloAt = new Date(rows.find(r => String(r.Body) === 'hello peer')!.CreatedAt as any).getTime();
      const secondAt = new Date(rows.find(r => String(r.Body) === 'second')!.CreatedAt as any).getTime();
      expect(helloAt).toBeLessThanOrEqual(secondAt);
    });

    await withChannelThreadScope(USER_B, async () => {
      const rows = await Message.SearchByRecord(CHANNEL_HOST, channelId, ['Id', 'Body']);
      const bodies = rows.map(r => String(r.Body));
      expect(bodies.includes('hello peer')).toBe(true);
      expect(bodies.includes('second')).toBe(true);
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
  } finally {
    clearTestHooks();
    resetRequestContext(USER_A);
  }
});

test('message.Channel thread: Post fans out Notification + thread tip to peer follower', async () => {
  const published: any[] = [];
  __setMessagePublishTipForTest(event => {
    published.push(event);
  });

  try {
    // Fresh channel (not shared GetOrCreateChat pair) so inbox/follower state is isolated.
    resetRequestContext(USER_FAN_A);
    await ensureAuthUsers([USER_FAN_A, USER_FAN_B]);
    const channel = await Channel.CreateChannel(
      { Name: 'FanoutThread', ChannelType: 'group', MemberUserIds: [USER_FAN_B] },
      ['Id'] as any
    );
    const channelId = String((channel as any).Id);

    const follows = await Follower.Search(
      {
        And: [
          ['Model', '=', CHANNEL_HOST],
          ['ResId', '=', channelId],
        ],
      },
      { fields: ['UserId'], limit: 10 }
    );
    const followUsers = follows.map(r => String((r as Follower).UserId || '')).filter(Boolean);
    expect(followUsers.includes(USER_FAN_A)).toBe(true);
    expect(followUsers.includes(USER_FAN_B)).toBe(true);

    let messageId = '';
    published.length = 0;
    await withChannelThreadScope(USER_FAN_A, async () => {
      const created = await Message.Post({
        Model: CHANNEL_HOST,
        ResId: channelId,
        Body: 'ping from A',
      });
      messageId = String((created as any).Id);
      const authorInbox = await Notification.SearchInbox({ unreadOnly: true });
      const selfHits = authorInbox.filter(row => String(row.MessageId) === messageId);
      expect(selfHits).toHaveLength(0);
    });

    await withChannelThreadScope(USER_FAN_B, async () => {
      const inbox = await Notification.SearchInbox({ unreadOnly: true });
      const hits = inbox.filter(
        row =>
          String(row.MessageId) === messageId &&
          String(row.Model) === CHANNEL_HOST &&
          String(row.ResId) === channelId
      );
      expect(hits).toHaveLength(1);
      expect(String(hits[0].AuthorUid)).toBe(USER_FAN_A);
      expect(hits[0].IsRead).toBe(false);
      expect(hits[0].Source).toBe('chat');
    });

    const threadTips = published.filter(item => item.topic === TOPIC_MESSAGE_THREAD_CHANGED);
    const inboxTips = published.filter(item => item.topic === TOPIC_MESSAGE_NOTIFICATION_USER);
    const notifiedUserIds = inboxTips.map(item => String(item.payload?.userId || '')).filter(Boolean).sort();
    expect(threadTips).toHaveLength(1);
    expect(threadTips[0].source).toBe(MESSAGE_POST_TIP_SOURCE);
    expect(threadTips[0].payload).toEqual({
      model: CHANNEL_HOST,
      resId: channelId,
      messageId,
    });
    expect(notifiedUserIds).toEqual([USER_FAN_B]);
    expect(inboxTips).toHaveLength(1);
  } finally {
    clearTestHooks();
    resetRequestContext(USER_A);
  }
});

test('message.Channel thread: ChannelMember.UpdateById sets LastSeenMessageId for a Post', async () => {
  // LastSeen is a client-driven cursor (chat-design §5.1), not auto-advanced by Message.Post.
  try {
    resetRequestContext(USER_A);
    const channel = await Channel.CreateChannel({ Name: 'SeenThread', ChannelType: 'group' }, ['Id'] as any);
    const channelId = String((channel as any).Id);

    await withChannelThreadScope(USER_A, async () => {
      const created = await Message.Post({
        Model: CHANNEL_HOST,
        ResId: channelId,
        Body: 'mark me seen',
      });
      const messageId = String((created as any).Id);

      const members = await ChannelMember.Search(
        { And: [['ChannelId', '=', channelId], ['UserId', '=', USER_A]] },
        { fields: ['Id', 'LastSeenMessageId'], limit: 1 }
      );
      expect(members).toHaveLength(1);
      const memberId = String((members[0] as ChannelMember).Id);
      expect(
        (members[0] as any).LastSeenMessageId == null || String((members[0] as any).LastSeenMessageId) === ''
      ).toBe(true);

      await ChannelMember.UpdateById(
        memberId,
        { LastSeenMessageId: messageId } as any,
        ['Id', 'LastSeenMessageId'] as any
      );

      const reread = await ChannelMember.Search(
        { And: [['Id', '=', memberId]] },
        { fields: ['Id', 'LastSeenMessageId'], limit: 1 }
      );
      expect(reread).toHaveLength(1);
      expect(String((reread[0] as any).LastSeenMessageId)).toBe(messageId);
      const marked = await ChannelMember.MarkAllSeen();
      expect(marked).toBeGreaterThan(0);
    });
  } finally {
    clearTestHooks();
    resetRequestContext(USER_A);
  }
});

test('message.ChannelMember: LastSeenMessageId is forward-only and does not clear later unread', async () => {
  __setMessagePublishTipForTest(() => undefined);
  try {
    const userReader = 'usr_thr_fwd_r_______';
    const userAuthor = 'usr_thr_fwd_a_______';
    resetRequestContext(userAuthor);
    await ensureAuthUsers([userAuthor, userReader]);
    const channel = await Channel.CreateChannel(
      { Name: 'ForwardOnlySeen', ChannelType: 'group', MemberUserIds: [userReader] },
      ['Id'] as any
    );
    const channelId = String((channel as any).Id);

    let firstId = '';
    let secondId = '';
    await withChannelThreadScope(userAuthor, async () => {
      firstId = String((await Message.Post({ Model: CHANNEL_HOST, ResId: channelId, Body: 'first' }) as any).Id);
      secondId = String((await Message.Post({ Model: CHANNEL_HOST, ResId: channelId, Body: 'second' }) as any).Id);
    });

    await withChannelThreadScope(userReader, async () => {
      const members = await ChannelMember.Search(
        { And: [['ChannelId', '=', channelId], ['UserId', '=', userReader]] },
        { fields: ['Id', 'LastSeenMessageId'], limit: 1 }
      );
      expect(members).toHaveLength(1);
      const memberId = String((members[0] as ChannelMember).Id);

      await ChannelMember.UpdateById(
        memberId,
        { LastSeenMessageId: secondId } as any,
        ['Id', 'LastSeenMessageId'] as any
      );
      let row = await ChannelMember.Search(
        { And: [['Id', '=', memberId]] },
        { fields: ['LastSeenMessageId'], limit: 1 }
      );
      expect(String((row[0] as any).LastSeenMessageId)).toBe(secondId);
      expect(
        (await Notification.SearchInbox({ unreadOnly: true })).filter(
          item => String(item.Model) === CHANNEL_HOST && String(item.ResId) === channelId
        )
      ).toHaveLength(0);

      // Stale client tries to rewind to an older message — cursor must stay put.
      await ChannelMember.UpdateById(
        memberId,
        { LastSeenMessageId: firstId } as any,
        ['Id', 'LastSeenMessageId'] as any
      );
      row = await ChannelMember.Search(
        { And: [['Id', '=', memberId]] },
        { fields: ['LastSeenMessageId'], limit: 1 }
      );
      expect(String((row[0] as any).LastSeenMessageId)).toBe(secondId);
    });

    // A newer post after the cursor: replaying an older LastSeen must not clear its unread.
    await withChannelThreadScope(userAuthor, async () => {
      await Message.Post({ Model: CHANNEL_HOST, ResId: channelId, Body: 'third' });
    });
    await withChannelThreadScope(userReader, async () => {
      const members = await ChannelMember.Search(
        { And: [['ChannelId', '=', channelId], ['UserId', '=', userReader]] },
        { fields: ['Id', 'LastSeenMessageId'], limit: 1 }
      );
      const memberId = String((members[0] as ChannelMember).Id);
      expect(String((members[0] as any).LastSeenMessageId)).toBe(secondId);

      const unreadBefore = (await Notification.SearchInbox({ unreadOnly: true })).filter(
        item => String(item.Model) === CHANNEL_HOST && String(item.ResId) === channelId
      );
      expect(unreadBefore.length).toBeGreaterThan(0);

      await ChannelMember.UpdateById(
        memberId,
        { LastSeenMessageId: firstId } as any,
        ['Id', 'LastSeenMessageId'] as any
      );
      const after = await ChannelMember.Search(
        { And: [['Id', '=', memberId]] },
        { fields: ['LastSeenMessageId'], limit: 1 }
      );
      expect(String((after[0] as any).LastSeenMessageId)).toBe(secondId);
      const unreadAfter = (await Notification.SearchInbox({ unreadOnly: true })).filter(
        item => String(item.Model) === CHANNEL_HOST && String(item.ResId) === channelId
      );
      expect(unreadAfter.length).toBe(unreadBefore.length);
    });
  } finally {
    clearTestHooks();
    resetRequestContext(USER_A);
  }
});

test('message.Channel Search membership scope hides non-member under recordRuleMode=apply', async () => {
  try {
    resetRequestContext(USER_SCOPE_A);
    await ensureAuthUsers([USER_SCOPE_A, USER_SCOPE_B, USER_C]);
    await grantBaseUserRole([USER_SCOPE_A, USER_SCOPE_B, USER_C]);
    const companyId = await mainCompanyId();
    const jsCtx = ensureRequestContext();
    jsCtx.ctx = { activeCompanyId: companyId, enabledCompanyIds: [companyId] };
    delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
    delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
    const channel = await Channel.CreateChannel(
      { Name: 'ScopeThread', ChannelType: 'group', MemberUserIds: [USER_SCOPE_B] },
      ['Id'] as any
    );
    const channelId = String((channel as any).Id);

    enterApplyMode(USER_SCOPE_B);
    const asMember = await Channel.Search({ And: [['Id', '=', channelId]] } as any, {
      fields: ['Id'],
      limit: 1,
    } as any);
    expect(asMember).toHaveLength(1);

    enterApplyMode(USER_C);
    const asStranger = await Channel.Search({ And: [['Id', '=', channelId]] } as any, {
      fields: ['Id'],
      limit: 1,
    } as any);
    expect(asStranger).toHaveLength(0);

    // Live target probe: keep apply mode and run Post as stranger.
    __setMessageTargetRecordAuthForTest(undefined);
    let denied: unknown;
    try {
      await withUser(USER_C, async () => {
        // withUser only overrides userId; reaffirm apply mode inside the callback.
        enterApplyMode(USER_C);
        await Message.Post({ Model: CHANNEL_HOST, ResId: channelId, Body: 'nope' });
      });
    } catch (e) {
      denied = e;
    }
    expect(isMessageError(denied)).toBe(true);
    expect((denied as any).code).toBe(MessageErrCode.PERMISSION_DENIED);
  } finally {
    clearTestHooks();
    resetRequestContext(USER_A);
  }
});

test('message.Channel Browse/BrowseMany hide non-member channels under recordRuleMode=apply', async () => {
  try {
    resetRequestContext(USER_SCOPE_A);
    await ensureAuthUsers([USER_SCOPE_A, USER_SCOPE_B, USER_C]);
    await grantBaseUserRole([USER_SCOPE_A, USER_SCOPE_B, USER_C]);
    const companyId = await mainCompanyId();
    const jsCtx = ensureRequestContext();
    jsCtx.ctx = { activeCompanyId: companyId, enabledCompanyIds: [companyId] };
    delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
    delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
    const channel = await Channel.CreateChannel(
      { Name: 'BrowseScope', ChannelType: 'group', MemberUserIds: [USER_SCOPE_B] },
      ['Id'] as any
    );
    const channelId = String((channel as any).Id);

    enterApplyMode(USER_SCOPE_B);
    const asMember = await Channel.Browse(channelId, ['Id'] as any);
    expect(String((asMember as any).Id)).toBe(channelId);
    const manyMember = await Channel.BrowseMany([channelId], ['Id'] as any);
    expect(manyMember.map(row => String((row as any).Id))).toEqual([channelId]);

    enterApplyMode(USER_C);
    let denied: unknown;
    try {
      await Channel.Browse(channelId, ['Id'] as any);
    } catch (e) {
      denied = e;
    }
    expect(denied).toBeTruthy();
    expect(String((denied as any)?.code || '')).toBe('NotFound');
    const manyStranger = await Channel.BrowseMany([channelId], ['Id'] as any);
    expect(manyStranger).toHaveLength(0);
  } finally {
    clearTestHooks();
    resetRequestContext(USER_A);
  }
});

test('message.ChannelMember ListChannelMembers returns co-members and denies strangers', async () => {
  try {
    resetRequestContext(USER_SCOPE_A);
    await ensureAuthUsers([USER_SCOPE_A, USER_SCOPE_B, USER_C]);
    const channel = await Channel.CreateChannel(
      { Name: 'MemberRoster', ChannelType: 'group', MemberUserIds: [USER_SCOPE_B] },
      ['Id'] as any
    );
    const channelId = String((channel as any).Id);

    await withUser(USER_SCOPE_B, async () => {
      const asMember = await ChannelMember.ListChannelMembers(
        { ChannelId: channelId },
        ['Id', 'UserId', 'Role'] as any
      );
      const memberUserIds = asMember
        .map(row => String((row as ChannelMember).UserId || '').trim())
        .filter(Boolean)
        .sort();
      expect(memberUserIds).toEqual([USER_SCOPE_A, USER_SCOPE_B].sort());
      expect(asMember.some(row => String((row as ChannelMember).Role || '') === 'owner')).toBe(true);
    });

    let denied: unknown;
    try {
      await withUser(USER_C, async () => {
        await ChannelMember.ListChannelMembers({ ChannelId: channelId });
      });
    } catch (e) {
      denied = e;
    }
    expect(isMessageError(denied)).toBe(true);
    expect((denied as any).code).toBe(MessageErrCode.PERMISSION_DENIED);
  } finally {
    clearTestHooks();
    resetRequestContext(USER_A);
  }
});

test('message.ChannelMember: MarkAllSeen pages memberships and clears empty channels', async () => {
  const userId = 'usr_thr_page_________';
  try {
    await ensureAuthUsers([userId]);
    resetRequestContext(userId);
    await withChannelThreadScope(userId, async () => {
      for (let i = 0; i < 201; i++) {
        await Channel.CreateChannel({ Name: `Page ${i}`, ChannelType: 'group' }, ['Id'] as any);
      }
      const marked = await ChannelMember.MarkAllSeen();
      expect(marked).toBeGreaterThanOrEqual(0);
      const members = await ChannelMember.Search(
        { And: [['UserId', '=', userId]] },
        { fields: ['Id'], limit: 250 }
      );
      expect(members.length).toBeGreaterThan(200);
    });
  } finally {
    clearTestHooks();
    resetRequestContext(USER_A);
  }
});
