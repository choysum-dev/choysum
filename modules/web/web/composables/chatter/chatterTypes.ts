// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type RecordEvent from '@/audit/service/models/record_event';
import type Message from '@/message/service/models/message';
import type Notification from '@/message/service/models/notification';

export type ChatterMessageEntry = {
  kind: 'message';
  id: string;
  at: number;
  type: string;
  body: string;
  authorUid: string | null;
};

export type ChatterRecordEventEntry = {
  kind: 'recordEvent';
  id: string;
  at: number;
  fieldName: string | null;
  eventType: string;
  action: string | null;
  oldValue: string | null;
  newValue: string | null;
  actorId: string | null;
};

export type ChatterTimelineEntry = ChatterMessageEntry | ChatterRecordEventEntry;

/**
 * Message / RecordEvent / Notification Search projections for chatter FE.
 * Timestamp fields stay wire-loose (ISO string / epoch / Date).
 */
export type ChatterMessageRow = Partial<Pick<Message, 'Type' | 'AuthorUid'>> & {
  Id?: string | null;
  Body?: string | null;
  CreatedAt?: Date | string | number | null;
};

export type ChatterRecordEventRow = Partial<
  Pick<RecordEvent, 'FieldName' | 'Type' | 'Action' | 'OldValue' | 'NewValue' | 'ActorId' | 'ChangeSetId'>
> & {
  Id?: string | null;
  CreatedAt?: Date | string | number | null;
};

export type InboxNotificationRow = Partial<Pick<Notification, 'MessageId' | 'Model' | 'ResId' | 'AuthorUid' | 'IsRead'>> & {
  Id?: string | null;
  CreatedAt?: Date | string | number | null;
};
