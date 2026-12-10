// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/** Message entry on the Comments timeline. */
export type CommentMessageEntry = {
  kind: 'message';
  id: string;
  at: number;
  type: string;
  body: string;
  authorUid: string | null;
};

/** One field change inside a folded ChangeSet group. */
export type CommentsRecordEventChange = {
  fieldName: string | null;
  oldValue: string | null;
  newValue: string | null;
};

/** Record-event / audit entry on the Comments timeline. */
export type CommentsRecordEventEntry = {
  kind: 'recordEvent';
  id: string;
  at: number;
  fieldName: string | null;
  eventType: string;
  action: string | null;
  oldValue: string | null;
  newValue: string | null;
  actorId: string | null;
  /** Shared id for updates from the same business write. */
  changeSetId: string | null;
  /** When set, this entry is a folded ChangeSet group (one bubble, many fields). */
  changes: CommentsRecordEventChange[] | null;
};

export type CommentsTimelineEntry = CommentMessageEntry | CommentsRecordEventEntry;

/** Wire-loose message row for mergeCommentsTimeline. */
export type CommentMessageRow = {
  Id?: string | null;
  Type?: string | null;
  Body?: string | null;
  AuthorUid?: string | null;
  CreatedAt?: Date | string | number | null;
};

/** Wire-loose record-event row for mergeCommentsTimeline. */
export type CommentsRecordEventRow = {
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
