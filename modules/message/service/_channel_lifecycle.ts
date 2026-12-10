// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getActiveCompanyId, getUserId, withUser } from '@/core/service/api/context';
import type { FieldSelection } from '@/core/service/api/selection';
import type { QueryCondition } from '@/core/service/api/query';
import { normalizeLooseOptionalText, normalizeRefId } from '@/core/service/utils/normalization';
import { GrpcCode, MessageErrCode, newMessageError } from './error';
import Channel, { assertChannelType, buildChatPairKey, type ChannelTypeLiteral } from './models/channel';
import ChannelMember from './models/channel_member';
import Follower from './models/follower';

export const CHANNEL_HOST_MODEL = 'message.Channel';

export const DEFAULT_CHANNEL_LIFECYCLE_FIELDS = [
  'Id',
  'Name',
  'ChannelType',
  'Description',
  'Active',
  'ChatPairKey',
  'CompanyId',
  'DisplayName',
] as const satisfies FieldSelection<Channel>;

export type GetOrCreateChatReq = {
  PeerUserId: string;
};

export type CreateChannelReq = {
  Name: string;
  ChannelType: 'channel' | 'group';
  Description?: string | null;
  MemberUserIds?: string[] | null;
};

export type ChannelLifecycleIdReq = {
  ChannelId: string;
};

export type InviteToChannelReq = {
  ChannelId: string;
  UserIds: string[];
};

export type KickFromChannelReq = {
  ChannelId: string;
  UserId: string;
};

function requireSessionUserId(verb: string): string {
  const userId = normalizeLooseOptionalText(getUserId());
  if (!userId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: `${verb} requires a user identity`,
    });
  }
  return userId;
}

function sessionCompanyId(): string | null {
  return normalizeLooseOptionalText(getActiveCompanyId()) ?? null;
}

function isDeletedRow(row: { DeletedAt?: Date | string | number | null }): boolean {
  const deletedAt = row.DeletedAt;
  if (deletedAt == null || deletedAt === '') return false;
  if (deletedAt instanceof Date) return !Number.isNaN(deletedAt.getTime());
  return true;
}

function chatPairCondition(pairKey: string, companyId: string | null): QueryCondition<Channel> {
  if (companyId == null || companyId === '') {
    return { And: [['ChatPairKey', '=', pairKey], ['CompanyId', 'is', null]] } as QueryCondition<Channel>;
  }
  return { And: [['ChatPairKey', '=', pairKey], ['CompanyId', '=', companyId]] } as QueryCondition<Channel>;
}

async function loadChannelRow(channelId: string): Promise<Channel> {
  const rows = await Channel.sudo(
    () =>
      Channel.Search({ And: [['Id', '=', channelId]] }, {
        fields: ['Id', 'Name', 'ChannelType', 'CompanyId', 'ChatPairKey', 'Active', 'DeletedAt'],
        limit: 1,
        withDeleted: true,
      }),
    { hint: 'message.Channel.lifecycle.load' }
  );
  if (rows.length === 0 || isDeletedRow(rows[0] as Channel & { DeletedAt?: unknown })) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Channel not found',
    });
  }
  return rows[0] as Channel;
}

async function assertCallerIsMember(channelId: string, userId: string): Promise<void> {
  const rows = await ChannelMember.sudo(
    () =>
      ChannelMember.Search(
        { And: [['ChannelId', '=', channelId], ['UserId', '=', userId]] },
        { fields: ['Id'], limit: 1 }
      ),
    { hint: 'message.Channel.lifecycle.assertMember' }
  );
  if (rows.length === 0) {
    throw newMessageError({
      code: MessageErrCode.PERMISSION_DENIED,
      message: 'Caller is not a member of this Channel',
    }).withGrpcCode(GrpcCode.PermissionDenied);
  }
}

async function followAsUser(userId: string, channelId: string): Promise<void> {
  await Follower.sudo(
    () => withUser(userId, () => Follower.Follow({ Model: CHANNEL_HOST_MODEL, ResId: channelId })),
    { hint: 'message.Channel.lifecycle.follow' }
  );
}

async function unfollowAsUser(userId: string, channelId: string): Promise<void> {
  await Follower.sudo(
    () => withUser(userId, () => Follower.Unfollow({ Model: CHANNEL_HOST_MODEL, ResId: channelId })),
    { hint: 'message.Channel.lifecycle.unfollow' }
  );
}

/**
 * Ensures a ChannelMember row exists for (channel, user), restoring soft-deleted rows.
 * Then Follows as that user (notification subscription).
 */
export async function ensureMemberAndFollow(channelId: string, userId: string): Promise<void> {
  const existing = await ChannelMember.sudo(
    () =>
      ChannelMember.Search(
        { And: [['ChannelId', '=', channelId], ['UserId', '=', userId]] },
        { fields: ['Id', 'DeletedAt'], limit: 1, withDeleted: true }
      ),
    { hint: 'message.Channel.lifecycle.findMember' }
  );
  if (existing.length > 0) {
    const row = existing[0] as ChannelMember & { DeletedAt?: unknown };
    const id = String(row.Id || '').trim();
    if (id && isDeletedRow(row)) {
      await ChannelMember.sudo(
        () =>
          ChannelMember.UpdateById(
            id,
            { DeletedAt: null } as never,
            ['Id'] as never,
            { withDeleted: true }
          ),
        { hint: 'message.Channel.lifecycle.restoreMember' }
      );
    }
  } else {
    await ChannelMember.sudo(
      () => ChannelMember.Create({ ChannelId: channelId, UserId: userId } as never, ['Id'] as never),
      { hint: 'message.Channel.lifecycle.createMember' }
    );
  }
  await followAsUser(userId, channelId);
}

async function removeMemberAndUnfollow(channelId: string, userId: string): Promise<void> {
  const rows = await ChannelMember.sudo(
    () =>
      ChannelMember.Search(
        { And: [['ChannelId', '=', channelId], ['UserId', '=', userId]] },
        { fields: ['Id'], limit: 10 }
      ),
    { hint: 'message.Channel.lifecycle.findMemberForRemove' }
  );
  for (const row of rows) {
    const id = String((row as ChannelMember).Id || '').trim();
    if (!id) continue;
    await ChannelMember.sudo(() => ChannelMember.DeleteById(id), {
      hint: 'message.Channel.lifecycle.deleteMember',
    });
  }
  await unfollowAsUser(userId, channelId);
}

async function returnChannel<F extends FieldSelection<Channel>>(
  channelId: string,
  fields?: F
): Promise<Channel> {
  const selection = (fields ?? [...DEFAULT_CHANNEL_LIFECYCLE_FIELDS]) as FieldSelection<Channel>;
  const rows = await Channel.sudo(
    () => Channel.Search({ And: [['Id', '=', channelId]] }, { fields: selection, limit: 1 }),
    { hint: 'message.Channel.lifecycle.return' }
  );
  if (rows.length === 0) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Channel not found after lifecycle write',
    });
  }
  return rows[0] as Channel;
}

function normalizeUserIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const id = normalizeLooseOptionalText(item) ?? '';
    if (id) out.push(id);
  }
  return [...new Set(out)];
}

/**
 * Get or create a private chat for the session user and PeerUserId.
 */
export async function getOrCreateChat(
  req: GetOrCreateChatReq,
  fields?: FieldSelection<Channel>
): Promise<Channel> {
  if (!req || typeof req !== 'object') {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'GetOrCreateChat requires a payload' });
  }
  const selfId = requireSessionUserId('GetOrCreateChat');
  const peerId = normalizeLooseOptionalText(req.PeerUserId) ?? '';
  if (!peerId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'GetOrCreateChat requires PeerUserId',
    });
  }
  if (peerId === selfId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'GetOrCreateChat PeerUserId must be a different user',
    });
  }

  const pairKey = buildChatPairKey(selfId, peerId);
  const companyId = sessionCompanyId();
  const existing = await Channel.sudo(
    () =>
      Channel.Search(chatPairCondition(pairKey, companyId), {
        fields: ['Id', 'ChannelType', 'DeletedAt', 'Active'],
        limit: 1,
        withDeleted: true,
      }),
    { hint: 'message.Channel.GetOrCreateChat.find' }
  );

  let channelId = '';
  if (existing.length > 0) {
    const row = existing[0] as Channel & { DeletedAt?: unknown };
    channelId = String(row.Id || '').trim();
    if (channelId && isDeletedRow(row)) {
      await Channel.sudo(
        () =>
          Channel.UpdateById(
            channelId,
            { DeletedAt: null, Active: true } as never,
            ['Id'] as never,
            { withDeleted: true }
          ),
        { hint: 'message.Channel.GetOrCreateChat.restore' }
      );
    }
  } else {
    try {
      const created = await Channel.sudo(
        () =>
          Channel.Create(
            {
              Name: `chat:${pairKey}`,
              ChannelType: 'chat',
              ChatPairKey: pairKey,
              CompanyId: companyId,
              Active: true,
            } as never,
            ['Id'] as never
          ),
        { hint: 'message.Channel.GetOrCreateChat.create' }
      );
      channelId = String((created as Channel).Id || '').trim();
    } catch (err) {
      // Unique race: another request created the same pair; re-load.
      const raced = await Channel.sudo(
        () =>
          Channel.Search(chatPairCondition(pairKey, companyId), {
            fields: ['Id', 'DeletedAt'],
            limit: 1,
            withDeleted: true,
          }),
        { hint: 'message.Channel.GetOrCreateChat.race' }
      );
      if (raced.length === 0) throw err;
      const row = raced[0] as Channel & { DeletedAt?: unknown };
      channelId = String(row.Id || '').trim();
      if (channelId && isDeletedRow(row)) {
        await Channel.sudo(
          () =>
            Channel.UpdateById(
              channelId,
              { DeletedAt: null, Active: true } as never,
              ['Id'] as never,
              { withDeleted: true }
            ),
          { hint: 'message.Channel.GetOrCreateChat.raceRestore' }
        );
      }
    }
  }
  if (!channelId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'GetOrCreateChat failed to resolve Channel id',
    });
  }

  await ensureMemberAndFollow(channelId, selfId);
  await ensureMemberAndFollow(channelId, peerId);
  return await returnChannel(channelId, fields);
}

/**
 * Create a channel or group with the caller as first member.
 */
export async function createChannel(
  req: CreateChannelReq,
  fields?: FieldSelection<Channel>
): Promise<Channel> {
  if (!req || typeof req !== 'object') {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'CreateChannel requires a payload' });
  }
  const selfId = requireSessionUserId('CreateChannel');
  const channelType = assertChannelType(req.ChannelType);
  if (channelType === 'chat') {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'CreateChannel ChannelType must be channel|group; use GetOrCreateChat for chat',
    });
  }
  const name = String(req.Name ?? '').trim();
  if (!name) {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'CreateChannel requires Name' });
  }

  const companyId = sessionCompanyId();
  const created = await Channel.sudo(
    () =>
      Channel.Create(
        {
          Name: name,
          ChannelType: channelType,
          Description: req.Description == null || req.Description === '' ? null : String(req.Description),
          CompanyId: companyId,
          Active: true,
        } as never,
        ['Id'] as never
      ),
    { hint: 'message.Channel.CreateChannel.create' }
  );
  const channelId = String((created as Channel).Id || '').trim();
  if (!channelId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'CreateChannel failed to create Channel',
    });
  }

  await ensureMemberAndFollow(channelId, selfId);
  for (const uid of normalizeUserIds(req.MemberUserIds)) {
    if (uid === selfId) continue;
    await ensureMemberAndFollow(channelId, uid);
  }
  return await returnChannel(channelId, fields);
}

/**
 * Self-join a public channel (ChannelType=channel only).
 */
export async function joinChannel(req: ChannelLifecycleIdReq, fields?: FieldSelection<Channel>): Promise<Channel> {
  if (!req || typeof req !== 'object') {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Join requires a payload' });
  }
  const selfId = requireSessionUserId('Join');
  const channelId = normalizeLooseOptionalText(req.ChannelId) ?? '';
  if (!channelId) {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Join requires ChannelId' });
  }
  const channel = await loadChannelRow(channelId);
  const channelType = String(channel.ChannelType || '').trim() as ChannelTypeLiteral;
  if (channelType !== 'channel') {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Join is only allowed for ChannelType=channel',
    });
  }
  await ensureMemberAndFollow(channelId, selfId);
  return await returnChannel(channelId, fields);
}

/**
 * Leave a channel (all types that allow leave; chat included).
 */
export async function leaveChannel(req: ChannelLifecycleIdReq): Promise<number> {
  if (!req || typeof req !== 'object') {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Leave requires a payload' });
  }
  const selfId = requireSessionUserId('Leave');
  const channelId = normalizeLooseOptionalText(req.ChannelId) ?? '';
  if (!channelId) {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Leave requires ChannelId' });
  }
  await loadChannelRow(channelId);
  await removeMemberAndUnfollow(channelId, selfId);
  return 1;
}

/**
 * Invite users into a channel or group (caller must already be a member).
 */
export async function inviteToChannel(req: InviteToChannelReq, fields?: FieldSelection<Channel>): Promise<Channel> {
  if (!req || typeof req !== 'object') {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Invite requires a payload' });
  }
  const selfId = requireSessionUserId('Invite');
  const channelId = normalizeLooseOptionalText(req.ChannelId) ?? '';
  if (!channelId) {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Invite requires ChannelId' });
  }
  const userIds = normalizeUserIds(req.UserIds);
  if (userIds.length === 0) {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Invite requires UserIds' });
  }
  const channel = await loadChannelRow(channelId);
  const channelType = String(channel.ChannelType || '').trim();
  if (channelType === 'chat') {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Invite is not allowed for ChannelType=chat',
    });
  }
  await assertCallerIsMember(channelId, selfId);
  for (const uid of userIds) {
    await ensureMemberAndFollow(channelId, uid);
  }
  return await returnChannel(channelId, fields);
}

/**
 * Kick a user from a channel or group (caller must already be a member).
 */
export async function kickFromChannel(req: KickFromChannelReq): Promise<number> {
  if (!req || typeof req !== 'object') {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Kick requires a payload' });
  }
  const selfId = requireSessionUserId('Kick');
  const channelId = normalizeLooseOptionalText(req.ChannelId) ?? '';
  const targetId = normalizeLooseOptionalText(req.UserId) ?? '';
  if (!channelId || !targetId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Kick requires ChannelId and UserId',
    });
  }
  if (targetId === selfId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Kick cannot target the caller; use Leave',
    });
  }
  const channel = await loadChannelRow(channelId);
  const channelType = String(channel.ChannelType || '').trim();
  if (channelType === 'chat') {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Kick is not allowed for ChannelType=chat',
    });
  }
  await assertCallerIsMember(channelId, selfId);
  await removeMemberAndUnfollow(channelId, targetId);
  return 1;
}
