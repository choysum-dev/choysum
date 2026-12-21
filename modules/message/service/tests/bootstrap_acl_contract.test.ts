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
    Allow?: boolean;
    Kind?: string;
    RoleId?: RoleRef;
    MetaServiceId?: ServiceRef | null;
    MetaModelId?: { modelRef?: string } | null;
    MetaApplicationId?: unknown;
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

function baseUserRma(): BootstrapRecord[] {
  return records.filter(r => r.model === 'RoleMethodAccess' && isBaseUserRole(r));
}

function modelDeny(modelRef: string): BootstrapRecord | undefined {
  return baseUserRma().find(
    row =>
      row.values.Allow === false &&
      String(row.values.MetaModelId?.modelRef || '').trim() === modelRef &&
      !String(row.values.MetaServiceId?.serviceRef || '').trim()
  );
}

function assertClientAllows(byService: Map<string, BootstrapRecord[]>, allow: readonly string[]): void {
  for (const service of allow) {
    const rows = byService.get(service) || [];
    expect(rows.some(r => r.values.Allow === true)).toBe(true);
    expect(rows.every(r => r.values.Allow !== false)).toBe(true);
  }
}

function assertNoServiceDenies(): void {
  const hasServiceDeny = baseUserRma().some(
    row => row.values.Allow === false && String(row.values.MetaServiceId?.serviceRef || '').trim()
  );
  expect(hasServiceDeny).toBe(false);
}

const MESSAGE_CLIENT_ALLOW = ['message.Message/SearchByRecord', 'message.Message/Post'] as const;

const FOLLOWER_CLIENT_ALLOW = [
  'message.Follower/Follow',
  'message.Follower/Unfollow',
  'message.Follower/SearchByRecord',
  'message.Follower/MarkSeen',
  'message.Follower/SearchDiscussions',
  'message.Follower/MarkAllSeen',
] as const;

const NOTIFICATION_CLIENT_ALLOW = [
  'message.Notification/SearchInbox',
  'message.Notification/MarkRead',
  'message.Notification/MarkAllRead',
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

const CHANNEL_MEMBER_CLIENT_ALLOW = [
  'message.ChannelMember/Search',
  'message.ChannelMember/UpdateById',
  'message.ChannelMember/MarkAllSeen',
  'message.ChannelMember/ListChannelMembers',
] as const;

test('message bootstrap denies Message at model scope and allows SearchByRecord/Post for base_user', () => {
  const byService = baseUserRmaByService();
  assertClientAllows(byService, MESSAGE_CLIENT_ALLOW);
  expect(modelDeny('message.Message')).toBeTruthy();
  // Service allow is more specific than model deny, so SearchByRecord stays open.
  expect((byService.get('message.Message/SearchByRecord') || []).some(r => r.values.Allow === true)).toBe(true);
  assertNoServiceDenies();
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

test('message bootstrap allows Follower client RPCs and denies Follower at model scope for base_user', () => {
  assertClientAllows(baseUserRmaByService(), FOLLOWER_CLIENT_ALLOW);
  expect(modelDeny('message.Follower')).toBeTruthy();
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

test('message bootstrap allows Notification inbox RPCs and denies Notification at model scope for base_user', () => {
  assertClientAllows(baseUserRmaByService(), NOTIFICATION_CLIENT_ALLOW);
  expect(modelDeny('message.Notification')).toBeTruthy();
});

test('message bootstrap allows Channel Browse and denies Channel at model scope for base_user', () => {
  assertClientAllows(baseUserRmaByService(), CHANNEL_CLIENT_ALLOW);
  expect(modelDeny('message.Channel')).toBeTruthy();
});

test('message bootstrap allows ChannelMember Search/UpdateById and denies ChannelMember at model scope for base_user', () => {
  assertClientAllows(baseUserRmaByService(), CHANNEL_MEMBER_CLIENT_ALLOW);
  expect(modelDeny('message.ChannelMember')).toBeTruthy();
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
  expect(byService.get('message.ChannelMember/ListChannelMembers')?.some(r => r.values.Allow === true)).toBe(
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
