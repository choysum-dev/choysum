// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/** Message entry on the Chatter timeline. */
export type ChatterMessageEntry = {
  kind: 'message';
  id: string;
  at: number;
  type: string;
  body: string;
  authorUid: string | null;
};

/** Record-event / audit entry on the Chatter timeline. */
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

/** Wire-loose message row for mergeChatterTimeline. */
export type ChatterMessageRow = {
  Id?: string | null;
  Type?: string | null;
  Body?: string | null;
  AuthorUid?: string | null;
  CreatedAt?: Date | string | number | null;
};

/** Wire-loose record-event row for mergeChatterTimeline. */
export type ChatterRecordEventRow = {
  Id?: string | null;
  FieldName?: string | null;
  Type?: string | null;
  Action?: string | null;
  OldValue?: unknown;
  NewValue?: unknown;
  ActorId?: string | null;
  CreatedAt?: Date | string | number | null;
  ChangeSetId?: string | null;
};
