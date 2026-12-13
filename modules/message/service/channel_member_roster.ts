// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { FieldSelection } from '@/core/service/api/selection';
import { normalizeLooseOptionalText } from '@/core/service/utils/normalization';
import { getUserId } from '@/core/service/api/context';
import { MessageErrCode, newMessageError, GrpcCode } from './error';
import type ChannelMember from './models/channel_member';

/** Request envelope for ListChannelMembers (channel roster for members panel). */
export type ListChannelMembersReq = {
  ChannelId: string;
  Limit?: number;
};

export type ChannelMemberModelLike = {
  sudo: <R>(fn: () => R, opts?: { hint?: string }) => R;
  Search: (condition: unknown, opts?: unknown) => Promise<Partial<ChannelMember>[]>;
};

export type ChannelModelLike = {
  sudo: <R>(fn: () => R, opts?: { hint?: string }) => R;
  Search: (condition: unknown, opts?: unknown) => Promise<Array<{ Id?: string; CompanyId?: string | null }>>;
};

function companyIdCondition(companyId: string | null | undefined): unknown {
  const normalized = companyId == null || companyId === '' ? null : String(companyId);
  return normalized === null ? ['CompanyId', 'is', null] : ['CompanyId', '=', normalized];
}

/**
 * Lists ChannelMember rows for a channel when the caller is a member.
 * Self-only read RR cannot express co-member roster; membership is enforced under sudo.
 * Roster and membership checks are scoped to the channel's CompanyId (max 200 rows per call).
 */
export async function listChannelMembers(
  ChannelMemberModel: ChannelMemberModelLike,
  ChannelModel: ChannelModelLike,
  req: ListChannelMembersReq,
  fields?: FieldSelection<ChannelMember>
): Promise<Partial<ChannelMember>[]> {
  const userId = normalizeLooseOptionalText(getUserId());
  if (!userId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ListChannelMembers requires a user identity',
    });
  }
  const channelId = normalizeLooseOptionalText(req?.ChannelId) ?? '';
  if (!channelId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ListChannelMembers requires ChannelId',
    });
  }
  const channels = await ChannelModel.sudo(
    () =>
      ChannelModel.Search(
        { And: [['Id', '=', channelId]] },
        { fields: ['Id', 'CompanyId'], limit: 1 }
      ),
    { hint: 'message.ChannelMember.ListChannelMembers.loadChannel' }
  );
  if (!Array.isArray(channels) || channels.length === 0) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ListChannelMembers requires an existing Channel',
    });
  }
  const channelCompanyId =
    channels[0]?.CompanyId == null || channels[0]?.CompanyId === ''
      ? null
      : String(channels[0].CompanyId);
  const companyCond = companyIdCondition(channelCompanyId);

  const selfRows = await ChannelMemberModel.sudo(
    () =>
      ChannelMemberModel.Search(
        { And: [['ChannelId', '=', channelId], ['UserId', '=', userId], companyCond] },
        { fields: ['Id'], limit: 1 }
      ),
    { hint: 'message.ChannelMember.ListChannelMembers.assertMember' }
  );
  if (selfRows.length === 0) {
    throw newMessageError({
      code: MessageErrCode.PERMISSION_DENIED,
      message: 'Caller is not a member of this Channel',
    }).withGrpcCode(GrpcCode.PermissionDenied);
  }
  const limitRaw = typeof req.Limit === 'number' && Number.isFinite(req.Limit) ? Math.floor(req.Limit) : 200;
  const limit = Math.min(Math.max(limitRaw, 1), 200);
  const returnFields =
    fields ??
    (['Id', 'ChannelId', 'UserId', 'Role', 'LastSeenMessageId', 'DisplayName'] as FieldSelection<ChannelMember>);
  return (await ChannelMemberModel.sudo(
    () =>
      ChannelMemberModel.Search(
        { And: [['ChannelId', '=', channelId], companyCond] },
        { fields: returnFields, limit, orderBy: { field: 'Id', order: 'asc' } }
      ),
    { hint: 'message.ChannelMember.ListChannelMembers.search' }
  )) as Partial<ChannelMember>[];
}