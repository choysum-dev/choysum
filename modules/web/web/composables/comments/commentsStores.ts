// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { inject, type InjectionKey } from 'vue';
import { createModelStore as defaultCreateModelStore } from '@/web/web/stores/registry';
import type { PostMessageReq } from '@/message/service/models/message';
import type { DiscussionRow, FollowRecordReq, MarkSeenReq, UnfollowRecordReq } from '@/message/service/models/follower';
import type { SearchInboxOptions } from '@/message/service/models/notification';
import type { SearchByRecordOptions } from '@/core/service';
import type {
  CommentMessageRow,
  CommentsRecordEventRow,
  NotificationRow,
} from './commentsTypes';

type CreateModelStore = typeof defaultCreateModelStore;

export type CommentsStoreDeps = {
  createModelStore?: CreateModelStore;
};

export type CommentsSearchByRecordOptions = SearchByRecordOptions;

type MessageStoreLike = {
  Post: (req: PostMessageReq) => Promise<CommentMessageRow>;
  SearchByRecord: (
    model: string,
    resId: string,
    fields: readonly string[],
    options?: CommentsSearchByRecordOptions
  ) => Promise<CommentMessageRow[]>;
};

type RecordEventStoreLike = {
  SearchByRecord: (
    model: string,
    resId: string,
    fields: readonly string[],
    options?: CommentsSearchByRecordOptions
  ) => Promise<CommentsRecordEventRow[]>;
};

type FollowerStoreLike = {
  Follow: (req: FollowRecordReq) => Promise<{ UserId?: string | null }>;
  Unfollow: (req: UnfollowRecordReq) => Promise<number>;
  SearchByRecord: (model: string, resId: string, fields: readonly string[]) => Promise<Array<{ UserId?: string | null }>>;
  MarkSeen?: (req: MarkSeenReq) => Promise<boolean>;
  SearchDiscussions?: () => Promise<DiscussionRow[]>;
  MarkAllSeen?: () => Promise<number>;
};

type NotificationStoreLike = {
  SearchInbox: (options?: SearchInboxOptions) => Promise<NotificationRow[]>;
  MarkRead: (notificationIds: string[]) => Promise<number>;
  MarkAllRead: () => Promise<number>;
};

function createStore(modelName: string, deps?: CommentsStoreDeps) {
  const create = deps?.createModelStore ?? defaultCreateModelStore;
  return create(modelName);
}

export function getMessageStore(deps?: CommentsStoreDeps): MessageStoreLike {
  return createStore('message.Message', deps) as unknown as MessageStoreLike;
}

export function getRecordEventStore(deps?: CommentsStoreDeps): RecordEventStoreLike {
  return createStore('audit.RecordEvent', deps) as unknown as RecordEventStoreLike;
}

export function getFollowerStore(deps?: CommentsStoreDeps): FollowerStoreLike {
  return createStore('message.Follower', deps) as unknown as FollowerStoreLike;
}

export function getNotificationStore(deps?: CommentsStoreDeps): NotificationStoreLike {
  return createStore('message.Notification', deps) as unknown as NotificationStoreLike;
}

/** Optional override for `getMessageStore` (unit harness). */
export const GetMessageStoreKey: InjectionKey<typeof getMessageStore> = Symbol('GetMessageStore');

/** Optional override for `getFollowerStore` (unit harness). */
export const GetFollowerStoreKey: InjectionKey<typeof getFollowerStore> = Symbol('GetFollowerStore');

/** Resolve injected message store factory, else the product default. */
export function useInjectedMessageStore(deps?: CommentsStoreDeps): MessageStoreLike {
  const override = inject(GetMessageStoreKey, null);
  return (override ?? getMessageStore)(deps);
}

/** Resolve injected follower store factory, else the product default. */
export function useInjectedFollowerStore(deps?: CommentsStoreDeps): FollowerStoreLike {
  const override = inject(GetFollowerStoreKey, null);
  return (override ?? getFollowerStore)(deps);
}
