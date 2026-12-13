// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

export { default as Message } from './message';
export {
  assertMessageType,
  MESSAGE_TYPES,
  MESSAGE_ATTACHMENT_FIELD,
  TOPIC_MESSAGE_THREAD_CHANGED,
  TOPIC_MESSAGE_NOTIFICATION_USER,
  MESSAGE_POST_TIP_SOURCE,
  __setMessagePublishTipForTest,
  type MessageTypeLiteral,
  type PostMessageReq,
} from './message';
export {
  default as Follower,
  type FollowRecordReq,
  type UnfollowRecordReq,
  type MarkSeenReq,
  type DiscussionRow,
} from './follower';
export {
  default as Notification,
  type NotificationSource,
  type SearchInboxBefore,
  type SearchInboxOptions,
} from './notification';
export { default as MessageSubtype, MESSAGE_SUBTYPE_DISCUSSIONS } from './message_subtype';
export {
  default as Channel,
  assertChannelType,
  assertChatPairKeyFormat,
  buildChatPairKey,
  CHANNEL_TYPES,
  type ChannelLifecycleIdReq,
  type ChannelTypeLiteral,
  type CreateChannelReq,
  type GetOrCreateChatReq,
  type InviteToChannelReq,
  type KickFromChannelReq,
} from './channel';
export {
  default as ChannelMember,
  type ChannelMemberRole,
  type ListChannelMembersReq,
} from './channel_member';
