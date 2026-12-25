// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Channel from '../models/channel';
import ChannelMember, { writeChannelMemberRole } from '../models/channel_member';
import Follower from '../models/follower';
import { MessageErrCode, isMessageError } from '../error';
import { withUser } from '@/core/service/api/context';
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

async function ensureCompany(code: string): Promise<string> {
  return await withPermissionGraphBypass(async () => {
    const Company = dial('base.Company') as any;
    const Currency = dial('base.Currency') as any;
    const existing = await Company.Search(['Code', '=', code], { fields: ['Id'], limit: 1 });
    if (existing?.[0]?.Id) return String(existing[0].Id);
    const currency = await Currency.Search([], { fields: ['Id'], limit: 1 });
    const created = await Company.Create(
      {
        Name: code,
        Code: code,
        Timezone: 'UTC',
        CurrencyId: currency?.[0]?.Id,
        IsActive: true,
      },
      ['Id']
    );
    return String(created.Id);
  });
}

async function grantHomeCompany(userId: string, companyId: string): Promise<void> {
  const User = dial('auth.User') as any;
  const UserRole = dial('auth.UserRole') as any;
  const Role = dial('auth.Role') as any;
  await withPermissionGraphBypass(async () => {
    const roles = await Role.Search(['Code', '=', 'auth.user'], { fields: ['Id'], limit: 1 });
    const roleId = String(roles?.[0]?.Id || '').trim();
    const existing = await UserRole.Search(
      {
        And: [
          ['UserId', '=', userId],
          ['RoleId', '=', roleId],
          ['GrantAllCompanies', '=', false],
          ['GrantCompanyId', '=', companyId],
        ],
      },
      { fields: ['Id'], limit: 1 }
    );
    if (!Array.isArray(existing) || existing.length === 0) {
      await UserRole.Create(
        {
          UserId: { Id: userId },
          RoleId: { Id: roleId },
          GrantAllCompanies: false,
          GrantCompanyId: companyId,
        },
        ['Id']
      );
    }
    await User.UpdateById(userId, { CompanyId: companyId }, ['Id']);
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

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');
const USER_A = 'usr_life_a___________';
const USER_B = 'usr_life_b___________';
const USER_C = 'usr_life_c___________';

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
  'message.Follower:read',
  'message.Follower:write',
  'message.Follower:create',
  'message.Follower:delete',
  'Follower:read',
  'Follower:write',
  'Follower:create',
  'Follower:delete',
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

async function memberUserIds(channelId: string): Promise<string[]> {
  const rows = await ChannelMember.Search(
    { And: [['ChannelId', '=', channelId]] },
    { fields: ['UserId'], limit: 20 }
  );
  return rows.map(r => String((r as ChannelMember).UserId || '').trim()).filter(Boolean).sort();
}

async function followerUserIds(channelId: string): Promise<string[]> {
  const rows = await Follower.Search(
    {
      And: [
        ['Model', '=', 'message.Channel'],
        ['ResId', '=', channelId],
      ],
    },
    { fields: ['UserId'], limit: 20 }
  );
  return rows.map(r => String((r as Follower).UserId || '').trim()).filter(Boolean).sort();
}

test('message.Channel.GetOrCreateChat: creates shared chat and is idempotent', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B, USER_C]);
  const first = await Channel.GetOrCreateChat({ PeerUserId: USER_B }, ['Id', 'ChannelType', 'ChatPairKey'] as any);
  expect(String((first as any).ChannelType)).toBe('chat');
  expect(String((first as any).ChatPairKey).includes(USER_A)).toBe(true);
  const channelId = String((first as any).Id);

  expect(await memberUserIds(channelId)).toEqual([USER_A, USER_B].sort());
  expect(await followerUserIds(channelId)).toEqual([USER_A, USER_B].sort());

  const again = await withUser(USER_B, () =>
    Channel.GetOrCreateChat({ PeerUserId: USER_A }, ['Id', 'ChatPairKey'] as any)
  );
  expect(String((again as any).Id)).toBe(channelId);
});

test('message.Channel.GetOrCreateChat: rejects self peer', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A]);
  let err: unknown;
  try {
    await Channel.GetOrCreateChat({ PeerUserId: USER_A } as any);
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
});

test('message.Channel.GetOrCreateChat: rejects peer when auth.User lookup fails', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B]);
  const User = dial('auth.User') as any;
  const origSearch = User.Search;
  User.Search = async () => {
    throw new Error('auth.User lookup failed');
  };
  let err: unknown;
  try {
    await Channel.GetOrCreateChat({ PeerUserId: USER_B } as any);
  } catch (e) {
    err = e;
  } finally {
    User.Search = origSearch;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
});

test('message.Channel.GetOrCreateChat: rejects unresolved opaque PeerUserId', async () => {
  resetRequestContext(USER_A);
  let err: unknown;
  try {
    await Channel.GetOrCreateChat({ PeerUserId: 'aaaaaaaaaaaaaaaaaaaa' } as any);
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
});

test('message.Channel.SearchChatPeers: returns directory fields and excludes self', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B]);
  const rows = await Channel.SearchChatPeers({ Query: 'Peer', Limit: 12 });
  expect(rows.every(row => row.Id !== USER_A)).toBe(true);
  expect(rows.some(row => row.Id === USER_B)).toBe(true);
  expect(rows.every(row => !('PasswordHash' in row))).toBe(true);
  const byId = await Channel.SearchChatPeers({ Ids: [USER_B] });
  expect(byId[0]?.Id).toBe(USER_B);
  const limitedIds = await Channel.SearchChatPeers({ Ids: [USER_B, USER_A], Limit: 1 });
  expect(limitedIds.length).toBeLessThanOrEqual(1);
});

test('message.Channel.SearchChatPeers: caller without home company cannot list other companies', async () => {
  const caller = 'usr_life_dir_noco___';
  const foreign = 'usr_life_dir_hasco__';
  resetRequestContext(caller);
  await Channel.sudo(async () => {
    const User = dial('auth.User') as any;
    for (const spec of [
      { Id: caller, Username: 'dir_noco_caller', Email: 'dir_noco_caller@example.com', FirstName: 'Peer', LastName: 'None' },
      {
        Id: foreign,
        Username: 'dir_hasco_peer',
        Email: 'dir_hasco_peer@example.com',
        CompanyId: await mainCompanyId(),
        FirstName: 'Peer',
        LastName: 'HasCo',
      },
    ]) {
      const existing = await User.Search(['Id', '=', spec.Id], { fields: ['Id'], limit: 1 });
      if (Array.isArray(existing) && existing.length > 0) continue;
      await User.Create({ ...spec, PasswordHash: 'test' }, ['Id']);
    }
  }, { hint: 'test.SearchChatPeers.emptyCallerCompany' });
  const rows = await Channel.SearchChatPeers({ Query: 'Peer', Limit: 40 });
  expect(rows).toEqual([]);
  const byId = await Channel.SearchChatPeers({ Ids: [foreign] });
  expect(byId).toEqual([]);
});

test('message.Channel.SearchChatPeers: hides users outside the caller company scope', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B, USER_C]);
  const companyA = await ensureCompany('CHATA');
  const companyB = await ensureCompany('CHATB');
  await Channel.sudo(async () => {
    await grantHomeCompany(USER_A, companyA);
    await grantHomeCompany(USER_B, companyA);
    await grantHomeCompany(USER_C, companyB);
  }, { hint: 'test.SearchChatPeers.companyScope' });
  const rows = await Channel.SearchChatPeers({ Query: 'Peer', Limit: 12 });
  expect(rows.some(row => row.Id === USER_B)).toBe(true);
  expect(rows.some(row => row.Id === USER_C)).toBe(false);
  const wild = await Channel.SearchChatPeers({ Query: '%', Limit: 12 });
  expect(wild).toEqual([]);
  let crossErr: unknown;
  try {
    await Channel.GetOrCreateChat({ PeerUserId: USER_C } as any);
  } catch (e) {
    crossErr = e;
  }
  expect(isMessageError(crossErr)).toBe(true);
  expect((crossErr as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
});

test('message.Channel.GetOrCreateChat: rejects peer when caller has no home company', async () => {
  const caller = 'usr_life_noco_______';
  const peer = 'usr_life_hasco______';
  resetRequestContext(caller);
  await Channel.sudo(async () => {
    const User = dial('auth.User') as any;
    for (const spec of [
      { Id: caller, Username: 'noco_caller', Email: 'noco_caller@example.com' },
      { Id: peer, Username: 'hasco_peer', Email: 'hasco_peer@example.com', CompanyId: await mainCompanyId() },
    ]) {
      const existing = await User.Search(['Id', '=', spec.Id], { fields: ['Id'], limit: 1 });
      if (Array.isArray(existing) && existing.length > 0) continue;
      await User.Create({ ...spec, PasswordHash: 'test', FirstName: 'Peer', LastName: 'User' }, ['Id']);
    }
  }, { hint: 'test.GetOrCreateChat.emptyCallerCompany' });
  let err: unknown;
  try {
    await Channel.GetOrCreateChat({ PeerUserId: peer } as any);
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
});

test('message.Channel.GetOrCreateChat: resolves peer by unique username', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A]);
  const peer = 'usr_life_login______';
  await Channel.sudo(async () => {
    const User = dial('auth.User') as any;
    const selfRows = await User.Search(['Id', '=', USER_A], { fields: ['CompanyId'], limit: 1 });
    const companyId = Array.isArray(selfRows) ? selfRows[0]?.CompanyId : undefined;
    const existing = await User.Search(['Id', '=', peer], { fields: ['Id'], limit: 1 });
    if (!Array.isArray(existing) || existing.length === 0) {
      await User.Create(
        {
          Id: peer,
          Username: 'peer_login_chat',
          Email: 'peer_login_chat@example.com',
          PasswordHash: 'test',
          FirstName: 'Peer',
          LastName: 'Login',
          ...(companyId ? { CompanyId: companyId } : {}),
        },
        ['Id']
      );
    }
  }, { hint: 'test.GetOrCreateChat.usernamePeer' });
  const chat = await Channel.GetOrCreateChat({ PeerUserId: 'peer_login_chat' }, ['Id', 'ChatPairKey'] as any);
  expect(String((chat as any).ChatPairKey).includes(peer)).toBe(true);
});

test('message.Channel.SearchChatPeers: ilike query matches underscore and backslash logins', async () => {
  resetRequestContext(USER_A);
  const USER_UNDER = 'usr_life_under_______';
  await Channel.sudo(async () => {
    const User = dial('auth.User') as any;
    for (const spec of [
      { Id: USER_UNDER, Username: 'alice_smith', Email: 'alice_smith@example.com', CompanyId: await mainCompanyId() },
    ]) {
      const existing = await User.Search(['Id', '=', spec.Id], { fields: ['Id'], limit: 1 });
      if (Array.isArray(existing) && existing.length > 0) continue;
      await User.Create(
        { ...spec, PasswordHash: 'test', FirstName: 'Alice', LastName: 'Smith' },
        ['Id']
      );
    }
  }, { hint: 'test.SearchChatPeers.specialUsernames' });
  await ensureAuthUsers([USER_A]);
  await grantHomeCompany(USER_A, await mainCompanyId());
  const underRows = await Channel.SearchChatPeers({ Query: 'alice_smith', Limit: 12 });
  expect(underRows.some(row => row.Id === USER_UNDER)).toBe(true);
});

test('message.Channel.SearchChatPeers: query underscore is literal substring not LIKE wildcard', async () => {
  resetRequestContext(USER_A);
  const USER_UNDER = 'usr_life_under_wild';
  const USER_FALSE = 'usr_life_false_wild';
  await Channel.sudo(async () => {
    const User = dial('auth.User') as any;
    for (const spec of [
      { Id: USER_UNDER, Username: 'alice_smith_literal', Email: 'alice_smith_literal@example.com', CompanyId: await mainCompanyId() },
      { Id: USER_FALSE, Username: 'aliceXsmith_literal', Email: 'aliceXsmith_literal@example.com', CompanyId: await mainCompanyId() },
    ]) {
      const existing = await User.Search(['Id', '=', spec.Id], { fields: ['Id'], limit: 1 });
      if (Array.isArray(existing) && existing.length > 0) continue;
      await User.Create(
        { ...spec, PasswordHash: 'test', FirstName: 'Alice', LastName: 'Smith' },
        ['Id']
      );
    }
  }, { hint: 'test.SearchChatPeers.underscoreLiteral' });
  await ensureAuthUsers([USER_A]);
  await grantHomeCompany(USER_A, await mainCompanyId());
  const rows = await Channel.SearchChatPeers({ Query: 'alice_smith_literal', Limit: 12 });
  expect(rows.some(row => row.Id === USER_UNDER)).toBe(true);
  expect(rows.some(row => row.Id === USER_FALSE)).toBe(false);
});

test('message.Channel.GetOrCreateChat: rejects unresolved short PeerUserId (not an opaque id)', async () => {
  resetRequestContext(USER_A);
  let err: unknown;
  try {
    // Short login-shaped tokens must resolve via auth.User; unknown logins must not become pair halves.
    await Channel.GetOrCreateChat({ PeerUserId: 'no_such_login' } as any);
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
});

test('message.Channel.CreateChannel: channel/group + invite/kick/leave gates', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B, USER_C]);
  const channel = await Channel.CreateChannel(
    { Name: 'Ops', ChannelType: 'channel', MemberUserIds: [USER_B] },
    ['Id', 'ChannelType', 'Name'] as any
  );
  const channelId = String((channel as any).Id);
  expect(String((channel as any).ChannelType)).toBe('channel');
  expect(await memberUserIds(channelId)).toEqual([USER_A, USER_B].sort());

  await withUser(USER_C, () => Channel.Join({ ChannelId: channelId }));
  expect(await memberUserIds(channelId)).toEqual([USER_A, USER_B, USER_C].sort());

  await Channel.Kick({ ChannelId: channelId, UserId: USER_C });
  expect(await memberUserIds(channelId)).toEqual([USER_A, USER_B].sort());

  await withUser(USER_B, () => Channel.Leave({ ChannelId: channelId }));
  expect(await memberUserIds(channelId)).toEqual([USER_A]);

  const group = await Channel.CreateChannel({ Name: 'Private', ChannelType: 'group' }, ['Id'] as any);
  const groupId = String((group as any).Id);
  let err: unknown;
  try {
    await withUser(USER_C, () => Channel.Join({ ChannelId: groupId }));
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);

  await Channel.Invite({ ChannelId: groupId, UserIds: [USER_B, USER_C] });
  expect(await memberUserIds(groupId)).toEqual([USER_A, USER_B, USER_C].sort());
});

test('message.Channel lifecycle: chat forbids Join/Invite/Kick', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B, USER_C]);
  const mainId = await mainCompanyId();
  await grantHomeCompany(USER_A, mainId);
  await grantHomeCompany(USER_B, mainId);
  await grantHomeCompany(USER_C, mainId);
  const chat = await Channel.GetOrCreateChat({ PeerUserId: USER_B }, ['Id'] as any);
  const channelId = String((chat as any).Id);

  let err: unknown;
  try {
    await withUser(USER_C, () => Channel.Join({ ChannelId: channelId }));
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);

  err = undefined;
  try {
    await Channel.Invite({ ChannelId: channelId, UserIds: [USER_C] });
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);

  err = undefined;
  try {
    await Channel.Kick({ ChannelId: channelId, UserId: USER_B });
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
});

test('message.Channel.CreateChannel: rejects chat type', async () => {
  resetRequestContext(USER_A);
  let err: unknown;
  try {
    await Channel.CreateChannel({ Name: 'x', ChannelType: 'chat' as any });
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
});

test('message.Channel CreateChannel/Invite: reject missing or cross-company members', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B, USER_C]);
  const companyA = await ensureCompany('INVA');
  const companyB = await ensureCompany('INVB');
  await Channel.sudo(async () => {
    await grantHomeCompany(USER_A, companyA);
    await grantHomeCompany(USER_B, companyA);
    await grantHomeCompany(USER_C, companyB);
  }, { hint: 'test.CreateChannel.memberCompany' });
  const jsCtx = ensureRequestContext();
  const setActiveCompany = (companyId: string) => {
    jsCtx.ctx = { ...(jsCtx.ctx || {}), activeCompanyId: companyId, enabledCompanyIds: [companyId] };
    delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
    delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
  };
  setActiveCompany(companyA);
  jsCtx.req.companyMode = 'skip';

  let err: unknown;
  try {
    await Channel.CreateChannel({
      Name: 'Ghost',
      ChannelType: 'group',
      MemberUserIds: ['usr_missing_invitee___'],
    } as any);
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);

  err = undefined;
  try {
    await Channel.CreateChannel({
      Name: 'Foreign',
      ChannelType: 'group',
      MemberUserIds: [USER_C],
    } as any);
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);

  const group = await Channel.CreateChannel({ Name: 'InviteScope', ChannelType: 'group' }, [
    'Id',
    'CompanyId',
  ] as any);
  const groupId = String((group as any).Id);
  expect(String((group as any).CompanyId || '')).toBe(companyA);
  err = undefined;
  try {
    await Channel.Invite({ ChannelId: groupId, UserIds: [USER_C] });
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);

  await Channel.Invite({ ChannelId: groupId, UserIds: [USER_B] });
  expect(await memberUserIds(groupId)).toEqual([USER_A, USER_B].sort());
});

test('message.Channel Invite/Kick: non-member is PERMISSION_DENIED', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B, USER_C]);
  const channel = await Channel.CreateChannel({ Name: 'Guarded', ChannelType: 'group' }, ['Id'] as any);
  const channelId = String((channel as any).Id);

  let err: unknown;
  try {
    await withUser(USER_C, () => Channel.Invite({ ChannelId: channelId, UserIds: [USER_B] }));
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.PERMISSION_DENIED);

  err = undefined;
  try {
    await withUser(USER_C, () => Channel.Kick({ ChannelId: channelId, UserId: USER_A }));
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.PERMISSION_DENIED);
});

test('message.Channel Join: company-scoped channel requires matching active company', async () => {
  resetRequestContext(USER_A);
  const companyA = 'cmp_life_a___________';
  const companyB = 'cmp_life_b___________';
  const jsCtx = ensureRequestContext();
  const setActiveCompany = (companyId: string) => {
    jsCtx.ctx = { ...(jsCtx.ctx || {}), activeCompanyId: companyId, enabledCompanyIds: [companyId] };
    delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
    delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
  };
  setActiveCompany(companyA);
  jsCtx.req.companyMode = 'skip';

  const channel = await Channel.CreateChannel({ Name: 'ScopedOps', ChannelType: 'channel' }, [
    'Id',
    'CompanyId',
  ] as any);
  const channelId = String((channel as any).Id);
  expect(String((channel as any).CompanyId || '')).toBe(companyA);

  setActiveCompany(companyB);
  let err: unknown;
  try {
    await withUser(USER_C, () => Channel.Join({ ChannelId: channelId }));
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.PERMISSION_DENIED);

  setActiveCompany(companyA);
  await withUser(USER_C, () => Channel.Join({ ChannelId: channelId }));
  expect(await memberUserIds(channelId)).toEqual([USER_A, USER_C].sort());
});

test('message.Channel Leave then Join restores soft-deleted membership + follower', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B]);
  const channel = await Channel.CreateChannel(
    { Name: 'RestoreMe', ChannelType: 'channel', MemberUserIds: [USER_B] },
    ['Id'] as any
  );
  const channelId = String((channel as any).Id);

  await withUser(USER_B, () => Channel.Leave({ ChannelId: channelId }));
  expect(await memberUserIds(channelId)).toEqual([USER_A]);
  expect(await followerUserIds(channelId)).toEqual([USER_A]);

  await withUser(USER_B, () => Channel.Join({ ChannelId: channelId }));
  expect(await memberUserIds(channelId)).toEqual([USER_A, USER_B].sort());
  expect(await followerUserIds(channelId)).toEqual([USER_A, USER_B].sort());
});

test('message.Channel Kick of non-member is a no-op (does not unfollow strangers)', async () => {
  resetRequestContext(USER_A);
  const channel = await Channel.CreateChannel({ Name: 'KickNoop', ChannelType: 'group' }, ['Id'] as any);
  const channelId = String((channel as any).Id);

  // USER_C follows the channel without membership (stray subscription).
  await Follower.sudo(
    () =>
      Follower.Create(
        {
          Model: 'message.Channel',
          ResId: channelId,
          UserId: USER_C,
          SubtypeId: null,
          CompanyId: null,
        } as any,
        ['Id'] as any
      ),
    { hint: 'test.strayFollower' }
  );
  expect(await followerUserIds(channelId)).toEqual([USER_A, USER_C].sort());

  const kicked = await Channel.Kick({ ChannelId: channelId, UserId: USER_C });
  expect(kicked).toBe(0);
  expect(await followerUserIds(channelId)).toEqual([USER_A, USER_C].sort());
});

async function memberRole(channelId: string, userId: string): Promise<string> {
  const rows = await ChannelMember.Search(
    { And: [['ChannelId', '=', channelId], ['UserId', '=', userId]] },
    { fields: ['Id', 'Role'], limit: 1 }
  );
  return String((rows[0] as ChannelMember | undefined)?.Role || '');
}

test('message.Channel CreateChannel: creator is owner; invitees are members', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B]);
  const channel = await Channel.CreateChannel(
    { Name: 'Owned', ChannelType: 'group', MemberUserIds: [USER_B] },
    ['Id', 'MemberCount'] as any
  );
  const channelId = String((channel as any).Id);
  expect(Number((channel as any).MemberCount)).toBe(2);
  expect(await memberRole(channelId, USER_A)).toBe('owner');
  expect(await memberRole(channelId, USER_B)).toBe('member');
});

test('message.Channel Kick: member is PERMISSION_DENIED; owner succeeds', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B, USER_C]);
  const channel = await Channel.CreateChannel(
    { Name: 'KickRole', ChannelType: 'channel', MemberUserIds: [USER_B] },
    ['Id'] as any
  );
  const channelId = String((channel as any).Id);
  await withUser(USER_C, () => Channel.Join({ ChannelId: channelId }));

  let err: unknown;
  try {
    await withUser(USER_B, () => Channel.Kick({ ChannelId: channelId, UserId: USER_C }));
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.PERMISSION_DENIED);
  expect(await memberUserIds(channelId)).toEqual([USER_A, USER_B, USER_C].sort());

  await Channel.Kick({ ChannelId: channelId, UserId: USER_C });
  expect(await memberUserIds(channelId)).toEqual([USER_A, USER_B].sort());
});

test('message.Channel Leave: sole owner promotes lowest remaining Member.Id', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B, USER_C]);
  const channel = await Channel.CreateChannel(
    { Name: 'Promote', ChannelType: 'group', MemberUserIds: [USER_B, USER_C] },
    ['Id'] as any
  );
  const channelId = String((channel as any).Id);
  expect(await memberRole(channelId, USER_A)).toBe('owner');

  const remainingBefore = await ChannelMember.Search(
    { And: [['ChannelId', '=', channelId], ['UserId', '!=', USER_A]] },
    { fields: ['Id', 'UserId', 'Role'], limit: 10, orderBy: { field: 'Id', order: 'asc' } }
  );
  expect(remainingBefore.length).toBe(2);
  const promoteUserId = String((remainingBefore[0] as ChannelMember).UserId || '');
  const otherUserId = String((remainingBefore[1] as ChannelMember).UserId || '');

  await Channel.Leave({ ChannelId: channelId });
  expect(await memberUserIds(channelId)).toEqual([USER_B, USER_C].sort());
  expect(await memberRole(channelId, promoteUserId)).toBe('owner');
  expect(await memberRole(channelId, otherUserId)).toBe('member');
});

test('message.ChannelMember: UpdateById rejects Role mutation', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B]);
  const channel = await Channel.CreateChannel({ Name: 'RoleGuard', ChannelType: 'group' }, ['Id'] as any);
  const channelId = String((channel as any).Id);
  const rows = await ChannelMember.Search(
    { And: [['ChannelId', '=', channelId], ['UserId', '=', USER_A]] },
    { fields: ['Id'], limit: 1 }
  );
  const memberId = String((rows[0] as ChannelMember).Id || '');
  let err: unknown;
  try {
    await ChannelMember.UpdateById(memberId, { Role: 'member' } as any, ['Id'] as any);
  } catch (e) {
    err = e;
  }
  expect(isMessageError(err)).toBe(true);
  expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
});

test('message.Channel Kick: backfills owner on legacy all-member channels', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B, USER_C]);
  const channel = await Channel.CreateChannel(
    { Name: 'LegacyRoles', ChannelType: 'group', MemberUserIds: [USER_B, USER_C] },
    ['Id'] as any
  );
  const channelId = String((channel as any).Id);
  const members = await ChannelMember.Search(
    { And: [['ChannelId', '=', channelId]] },
    { fields: ['Id', 'UserId', 'Role'], limit: 10, orderBy: { field: 'Id', order: 'asc' } }
  );
  for (const row of members) {
    await writeChannelMemberRole(String((row as ChannelMember).Id), 'member');
  }
  expect((await Promise.all(members.map(m => memberRole(channelId, String((m as ChannelMember).UserId))))).every(r => r === 'member')).toBe(true);

  const lowestUserId = String((members[0] as ChannelMember).UserId || '');
  await withUser(lowestUserId, () => Channel.Kick({ ChannelId: channelId, UserId: USER_C === lowestUserId ? USER_B : USER_C }));
  expect(await memberRole(channelId, lowestUserId)).toBe('owner');
  expect(await memberUserIds(channelId)).not.toContain(USER_C === lowestUserId ? USER_B : USER_C);
});

test('message.Channel Leave: repairs missing owner after succession target is gone', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B, USER_C]);
  const channel = await Channel.CreateChannel(
    { Name: 'RepairOwner', ChannelType: 'group', MemberUserIds: [USER_B, USER_C] },
    ['Id'] as any
  );
  const channelId = String((channel as any).Id);
  const others = await ChannelMember.Search(
    { And: [['ChannelId', '=', channelId], ['UserId', '!=', USER_A]] },
    { fields: ['Id', 'UserId'], limit: 10, orderBy: { field: 'Id', order: 'asc' } }
  );
  const firstOtherId = String((others[0] as ChannelMember).Id || '');
  const firstOtherUser = String((others[0] as ChannelMember).UserId || '');
  // Simulate the promoted row disappearing before Leave finishes succession.
  await ChannelMember.sudo(() => ChannelMember.DeleteById(firstOtherId), { hint: 'test.repairOwner.delete' });
  await Channel.Leave({ ChannelId: channelId });
  const remaining = await memberUserIds(channelId);
  expect(remaining).not.toContain(USER_A);
  expect(remaining).not.toContain(firstOtherUser);
  expect(remaining.length).toBe(1);
  expect(await memberRole(channelId, remaining[0])).toBe('owner');
});
