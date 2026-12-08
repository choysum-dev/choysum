// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type Notification from '@/message/service/models/notification';

export type {
  ChatterMessageEntry,
  ChatterMessageRow,
  ChatterRecordEventChange,
  ChatterRecordEventEntry,
  ChatterRecordEventRow,
  ChatterTimelineEntry,
} from '@/web/web/components/chatter/chatterTypes';

export type InboxNotificationRow = Partial<
  Pick<Notification, 'MessageId' | 'Model' | 'ResId' | 'AuthorUid' | 'IsRead'>
> & {
  Id?: string | null;
  CreatedAt?: Date | string | number | null;
};
