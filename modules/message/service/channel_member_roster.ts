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

type ChannelMemberModelLike = {
  sudo: <T>(fn: () => Promise<T>, opts: { hint: string }) => Promise<T>;
  Search: (
    condition: { And: Array<[string, string, string | string[]]> },
    opts?: { fields?: FieldSelection<ChannelMember>; limit?: number; orderBy?: { field: string; order: string } }
  ) => Promise<Partial<ChannelMember>[]>;
};

/**
 * Lists ChannelMember rows for a channel when the caller is a member.
 * Self-only read RR cannot express co-member roster; membership is enforced under sudo.
 */
export async function listChannelMembers(
  ChannelMemberModel: ChannelMemberModelLike,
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
  const selfRows = await ChannelMemberModel.sudo(
    () =>
      ChannelMemberModel.Search(
        { And: [['ChannelId', '=', channelId], ['UserId', '=', userId]] },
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
        { And: [['ChannelId', '=', channelId]] },
        { fields: returnFields, limit, orderBy: { field: 'Id', order: 'asc' } }
      ),
    { hint: 'message.ChannelMember.ListChannelMembers.search' }
  )) as Partial<ChannelMember>[];
}