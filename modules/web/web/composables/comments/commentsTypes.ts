// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type Notification from '@/message/service/models/notification';

export type {
  CommentMessageEntry,
  CommentMessageRow,
  CommentsRecordEventChange,
  CommentsRecordEventEntry,
  CommentsRecordEventRow,
  CommentsTimelineEntry,
} from '@/web/web/components/comments/commentsTypes';

export type NotificationRow = Partial<
  Pick<Notification, 'MessageId' | 'Model' | 'ResId' | 'AuthorUid' | 'BodyPreview' | 'IsRead' | 'Source'>
> & {
  Id?: string | null;
  CreatedAt?: Date | string | number | null;
};
