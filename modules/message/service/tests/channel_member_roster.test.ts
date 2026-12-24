// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withUser } from '@/core/service/api/context';
import Channel from '../models/channel';
import ChannelMember from '../models/channel_member';
import { ChannelMember as ChannelMemberFromIndex } from '../models/index';
import {
  listChannelMembers,
  type ChannelMemberModelLike,
  type ChannelModelLike,
} from '../channel_member_roster';
import { MessageErrCode, isMessageError } from '../error';

const USER_A = 'usr_roster_a_________';
const USER_B = 'usr_roster_b_________';
const USER_C = 'usr_roster_c_________';

async function ensureAuthUsers(ids: string[]): Promise<void> {
  const { withPermissionGraphBypass } = await import('@/core/service/api/authz_bypass');
  const dial = (await import('@/core/service/orm/model/model_pool')).dial;
  const User = dial('auth.User') as any;
  const Company = dial('base.Company') as any;
  await withPermissionGraphBypass(async () => {
    const companies = await Company.Search(['Code', '=', 'MAIN'], { fields: ['Id'], limit: 1 });
    const companyId = String(companies?.[0]?.Id || '').trim();
    if (!companyId) throw new Error('MAIN company missing');
    for (const id of ids) {
      const existing = await User.Search(['Id', '=', id], { fields: ['Id'], limit: 1 });
      if (Array.isArray(existing) && existing.length > 0) continue;
      await User.Create(
        {
          Id: id,
          Username: id,
          Email: `${id}@example.com`,
          PasswordHash: 'test',
          FirstName: 'Roster',
          LastName: 'User',
          CompanyId: companyId,
        },
        ['Id']
      );
    }
  });
}

function resetRequestContext(userId: string): void {
  const root: any = (globalThis as any).$choysum ?? {};
  if (!root.request) root.request = {};
  if (!root.request.context) root.request.context = {};
  const jsCtx = root.request.context;
  jsCtx.ctx = {};
  jsCtx.req = { depth: 0, companyMode: 'skip', fieldRuleMode: 'skip', recordRuleMode: 'allowlist' };
  jsCtx.identity = { userId };
  (globalThis as any).$choysum = root;
}

test('models index exports ChannelMember with ListChannelMembers RPC', () => {
  expect(ChannelMemberFromIndex).toBe(ChannelMember);
  expect(typeof ChannelMemberFromIndex.ListChannelMembers).toBe('function');
});

test('listChannelMembers validates identity and channel id', async () => {
  resetRequestContext('');
  let noUser: unknown;
  try {
    await ChannelMember.ListChannelMembers({ ChannelId: 'ch_test_____________' });
  } catch (e) {
    noUser = e;
  }
  expect(isMessageError(noUser)).toBe(true);
  expect((noUser as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);

  resetRequestContext(USER_A);
  let noChannel: unknown;
  try {
    await ChannelMember.ListChannelMembers({ ChannelId: '   ' });
  } catch (e) {
    noChannel = e;
  }
  expect(isMessageError(noChannel)).toBe(true);
  expect((noChannel as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
});

test('listChannelMembers lists co-members and denies strangers', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B, USER_C]);
  const channel = await Channel.CreateChannel(
    { Name: 'RosterChannel', ChannelType: 'group', MemberUserIds: [USER_B] },
    ['Id'] as any
  );
  const channelId = String((channel as any).Id);

  await withUser(USER_B, async () => {
    const asMember = await ChannelMember.ListChannelMembers({ ChannelId: channelId }, ['Id', 'UserId', 'Role'] as any);
    const ids = asMember
      .map(row => String((row as any).UserId || '').trim())
      .filter(Boolean)
      .sort();
    expect(ids).toEqual([USER_A, USER_B].sort());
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
});

test('listChannelMembers helper is callable directly for coverage path', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A]);
  const channel = await Channel.CreateChannel({ Name: 'DirectRoster', ChannelType: 'group' }, ['Id'] as any);
  const channelId = String((channel as any).Id);
  const rows = await listChannelMembers(
    ChannelMember as ChannelMemberModelLike,
    Channel as ChannelModelLike,
    { ChannelId: channelId }
  );
  expect(rows.length).toBeGreaterThan(0);
});

test('listChannelMembers clamps Limit to 200', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B]);
  const channel = await Channel.CreateChannel(
    { Name: 'RosterCap', ChannelType: 'group', MemberUserIds: [USER_B] },
    ['Id'] as any
  );
  const channelId = String((channel as any).Id);
  let searchLimit: number | undefined;
  const memberModel: ChannelMemberModelLike = {
    sudo: (fn, opts) => ChannelMember.sudo(fn, opts),
    Search: async (condition, opts) => {
      const limit = (opts as { limit?: number } | undefined)?.limit;
      if (typeof limit === 'number') searchLimit = limit;
      return ChannelMember.Search(condition as never, opts as never);
    },
  };
  const channelModel: ChannelModelLike = {
    sudo: (fn, opts) => Channel.sudo(fn, opts),
    Search: async (condition, opts) => Channel.Search(condition as never, opts as never),
  };
  await listChannelMembers(memberModel, channelModel, { ChannelId: channelId, Limit: 999 });
  expect(searchLimit).toBe(200);
});

test('listChannelMembers applies default fields and limit clamping', async () => {
  resetRequestContext(USER_A);
  await ensureAuthUsers([USER_A, USER_B]);
  const channel = await Channel.CreateChannel({ Name: 'RosterLimit', ChannelType: 'group' }, ['Id'] as any);
  const channelId = String((channel as any).Id);

  const rows = await ChannelMember.ListChannelMembers({ ChannelId: channelId, Limit: 1 });
  expect(rows.length).toBe(1);
  const row = rows[0] as Record<string, unknown>;
  expect(row.Id).toBeTruthy();
  expect(row.ChannelId).toBe(channelId);
  expect(row.UserId).toBeTruthy();
  expect(row.Role).toBeTruthy();

  const projected = await ChannelMember.ListChannelMembers({ ChannelId: channelId }, ['UserId', 'Role'] as any);
  expect(projected.length).toBeGreaterThan(0);
  const narrow = projected[0] as Record<string, unknown>;
  expect(narrow.UserId).toBeTruthy();
  expect(narrow.Role).toBeTruthy();
});