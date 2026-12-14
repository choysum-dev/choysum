// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import bootstrap from '../../data/bootstrap.json';

const BASE_USER_ROLE_REF = 'auth.role_base_user';

type ServiceRef = { serviceRef?: string };
type RoleRef = { ref?: string };
type BootstrapRecord = {
  name: string;
  model: string;
  values: {
    Mode?: string;
    Kind?: string;
    RoleId?: RoleRef;
    MetaServiceId?: ServiceRef;
    MetaModelId?: { modelRef?: string };
    MetaApplicationId?: unknown;
    LogicalModelName?: string | null;
    Condition?: { And?: unknown[] };
    PermRead?: boolean;
    PermWrite?: boolean;
    PermCreate?: boolean;
    PermDelete?: boolean;
  };
};

const records = (bootstrap as { records: BootstrapRecord[] }).records;

/** True when the bootstrap row targets auth.role_base_user. */
function isBaseUserRole(row: BootstrapRecord): boolean {
  return String(row.values.RoleId?.ref || '').trim() === BASE_USER_ROLE_REF;
}

/** Index base_user RoleMethodAccess rows by serviceRef. */
function baseUserRmaByService(): Map<string, BootstrapRecord[]> {
  const map = new Map<string, BootstrapRecord[]>();
  for (const row of records) {
    if (row.model !== 'RoleMethodAccess' || !isBaseUserRole(row)) continue;
    const service = String(row.values.MetaServiceId?.serviceRef || '').trim();
    if (!service) continue;
    const list = map.get(service) ?? [];
    list.push(row);
    map.set(service, list);
  }
  return map;
}

/**
 * True when a deny lacks an exact serviceRef (global / app / model / logical)
 * and could deny-wins over SearchByRecord/Post.
 */
function isBroaderDeny(row: BootstrapRecord): boolean {
  if (row.values.Mode !== 'deny') return false;
  return !String(row.values.MetaServiceId?.serviceRef || '').trim();
}

function assertAllowDeny(
  byService: Map<string, BootstrapRecord[]>,
  allow: readonly string[],
  deny: readonly string[]
): void {
  for (const service of allow) {
    const rows = byService.get(service) || [];
    expect(rows.some(r => r.values.Mode === 'allow')).toBe(true);
    // Deny-wins: an allow coexisting with deny would still block the client path.
    expect(rows.every(r => r.values.Mode !== 'deny')).toBe(true);
  }
  for (const service of deny) {
    const rows = byService.get(service) || [];
    expect(rows.some(r => r.values.Mode === 'deny')).toBe(true);
    expect(rows.every(r => r.values.Mode !== 'allow')).toBe(true);
  }
}

/** Bare Message data RPCs denied for base_user; clients use Post + SearchByRecord. */
const BARE_MESSAGE_DENY = [
  'message.Message/Search',
  'message.Message/Browse',
  'message.Message/BrowseMany',
  'message.Message/Count',
  'message.Message/NameSearch',
  'message.Message/NameCreate',
  'message.Message/ReadGroup',
  'message.Message/ReadGroupCount',
  'message.Message/Create',
  'message.Message/CreateMany',
  'message.Message/Copy',
  'message.Message/Update',
  'message.Message/UpdateById',
  'message.Message/Delete',
  'message.Message/DeleteById',
] as const;

const MESSAGE_CLIENT_ALLOW = ['message.Message/SearchByRecord', 'message.Message/Post'] as const;

const BARE_FOLLOWER_DENY = [
  'message.Follower/Search',
  'message.Follower/Browse',
  'message.Follower/BrowseMany',
  'message.Follower/Count',
  'message.Follower/NameSearch',
  'message.Follower/NameCreate',
  'message.Follower/ReadGroup',
  'message.Follower/ReadGroupCount',
  'message.Follower/Create',
  'message.Follower/CreateMany',
  'message.Follower/Copy',
  'message.Follower/Update',
  'message.Follower/UpdateById',
  'message.Follower/Delete',
  'message.Follower/DeleteById',
] as const;

const FOLLOWER_CLIENT_ALLOW = [
  'message.Follower/Follow',
  'message.Follower/Unfollow',
  'message.Follower/SearchByRecord',
  'message.Follower/MarkSeen',
  'message.Follower/SearchDiscussions',
  'message.Follower/MarkAllSeen',
] as const;

const BARE_NOTIFICATION_DENY = [
  'message.Notification/Search',
  'message.Notification/Browse',
  'message.Notification/BrowseMany',
  'message.Notification/Count',
  'message.Notification/NameSearch',
  'message.Notification/NameCreate',
  'message.Notification/ReadGroup',
  'message.Notification/ReadGroupCount',
  'message.Notification/Create',
  'message.Notification/CreateMany',
  'message.Notification/Copy',
  'message.Notification/Update',
  'message.Notification/UpdateById',
  'message.Notification/Delete',
  'message.Notification/DeleteById',
] as const;

const NOTIFICATION_CLIENT_ALLOW = [
  'message.Notification/SearchInbox',
  'message.Notification/MarkRead',
  'message.Notification/MarkAllRead',
] as const;

const BARE_CHANNEL_DENY = [
  'message.Channel/Search',
  'message.Channel/Count',
  'message.Channel/NameSearch',
  'message.Channel/NameCreate',
  'message.Channel/ReadGroup',
  'message.Channel/ReadGroupCount',
  'message.Channel/Create',
  'message.Channel/CreateMany',
  'message.Channel/Copy',
  'message.Channel/Update',
  'message.Channel/UpdateById',
  'message.Channel/Delete',
  'message.Channel/DeleteById',
] as const;

const CHANNEL_CLIENT_ALLOW = [
  'message.Channel/Browse',
  'message.Channel/BrowseMany',
  'message.Channel/GetOrCreateChat',
  'message.Channel/SearchChatPeers',
  'message.Channel/CreateChannel',
  'message.Channel/Join',
  'message.Channel/Leave',
  'message.Channel/Invite',
  'message.Channel/Kick',
] as const;

const BARE_CHANNEL_MEMBER_DENY = [
  'message.ChannelMember/Browse',
  'message.ChannelMember/BrowseMany',
  'message.ChannelMember/Count',
  'message.ChannelMember/NameSearch',
  'message.ChannelMember/NameCreate',
  'message.ChannelMember/ReadGroup',
  'message.ChannelMember/ReadGroupCount',
  'message.ChannelMember/Create',
  'message.ChannelMember/CreateMany',
  'message.ChannelMember/Copy',
  'message.ChannelMember/Update',
  'message.ChannelMember/Delete',
  'message.ChannelMember/DeleteById',
] as const;

const CHANNEL_MEMBER_CLIENT_ALLOW = [
  'message.ChannelMember/Search',
  'message.ChannelMember/UpdateById',
  'message.ChannelMember/MarkAllSeen',
  'message.ChannelMember/ListChannelMembers',
] as const;

test('message bootstrap allows SearchByRecord/Post and denies bare Message RPCs for base_user', () => {
  const byService = baseUserRmaByService();
  const baseUserRma = records.filter(r => r.model === 'RoleMethodAccess' && isBaseUserRole(r));

  assertAllowDeny(byService, MESSAGE_CLIENT_ALLOW, BARE_MESSAGE_DENY);
  expect(baseUserRma.some(isBroaderDeny)).toBe(false);
});

test('message bootstrap Message read RR stays empty And grant for base_user (probe + RMA gate clients)', () => {
  const messageRead = records.find(r => r.name === 'rrr_base_user_message_read' && isBaseUserRole(r));
  expect(messageRead).toBeTruthy();
  expect(messageRead?.model).toBe('RoleRecordRule');
  expect(messageRead?.values.Kind).toBe('grant');
  expect(messageRead?.values.MetaModelId?.modelRef).toBe('message.Message');
  expect(messageRead?.values.PermRead).toBe(true);
  expect(messageRead?.values.Condition).toEqual({ And: [] });
});

test('message bootstrap allows Follower client RPCs and denies bare Follower RPCs for base_user', () => {
  assertAllowDeny(baseUserRmaByService(), FOLLOWER_CLIENT_ALLOW, BARE_FOLLOWER_DENY);
});

test('message bootstrap Follower read RR stays empty And grant for base_user (SearchByRecord count)', () => {
  const followerRead = records.find(
    r => r.name === 'rrr_base_user_message_follower_rc' && isBaseUserRole(r)
  );
  expect(followerRead).toBeTruthy();
  expect(followerRead?.model).toBe('RoleRecordRule');
  expect(followerRead?.values.Kind).toBe('grant');
  expect(followerRead?.values.MetaModelId?.modelRef).toBe('message.Follower');
  expect(followerRead?.values.PermRead).toBe(true);
  expect(followerRead?.values.Condition).toEqual({ And: [] });
});

test('message bootstrap allows Notification inbox RPCs and denies bare Notification RPCs for base_user', () => {
  assertAllowDeny(baseUserRmaByService(), NOTIFICATION_CLIENT_ALLOW, BARE_NOTIFICATION_DENY);
});

test('message bootstrap allows Channel Browse and denies bare Channel RPCs for base_user', () => {
  assertAllowDeny(baseUserRmaByService(), CHANNEL_CLIENT_ALLOW, BARE_CHANNEL_DENY);
});

test('message bootstrap allows ChannelMember Search/UpdateById and denies bare ChannelMember RPCs for base_user', () => {
  assertAllowDeny(baseUserRmaByService(), CHANNEL_MEMBER_CLIENT_ALLOW, BARE_CHANNEL_MEMBER_DENY);
});

test('message bootstrap ChannelMember read RR is self UserId; roster uses ListChannelMembers', () => {
  const memberRead = records.find(
    r => r.name === 'rrr_base_user_message_channel_member_read' && isBaseUserRole(r)
  );
  expect(memberRead).toBeTruthy();
  expect(memberRead?.values.MetaModelId?.modelRef).toBe('message.ChannelMember');
  expect(memberRead?.values.PermRead).toBe(true);
  // Self-only RR cannot express co-member roster; ListChannelMembers enforces membership server-side.
  expect(memberRead?.values.Condition).toEqual({ And: [['UserId', '=', '$userId']] });
  const byService = baseUserRmaByService();
  expect(byService.get('message.ChannelMember/ListChannelMembers')?.some(r => r.values.Mode === 'allow')).toBe(
    true
  );
});

test('message bootstrap Channel read RR has no PermCreate; member create is self-only', () => {
  const channelRead = records.find(r => r.name === 'rrr_base_user_message_channel_read' && isBaseUserRole(r));
  expect(channelRead?.values.PermRead).toBe(true);
  expect(channelRead?.values.PermCreate).toBe(false);

  const memberCreate = records.find(
    r => r.name === 'rrr_base_user_message_channel_member_create' && isBaseUserRole(r)
  );
  expect(memberCreate?.values.PermCreate).toBe(true);
  expect(memberCreate?.values.Condition).toEqual({ And: [['UserId', '=', '$userId']] });
});
