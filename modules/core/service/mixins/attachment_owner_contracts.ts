// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Dial-facing DTO shapes for {@link AttachmentOwnerMixin}.
 * Owning implementation remains `document.Attachment`; these types live in
 * core so business apps can extend the facade without value-importing document.
 */

export type AttachmentOwnerDownloadDisposition = 'inline' | 'attachment';

export type AttachmentOwnerUnbindReason = 'replace' | 'clear' | 'owner_deleted' | 'cleanup' | 'other';

export type AttachmentOwnerBindReq = {
  AttachmentId: string;
  OwnerModel: string;
  OwnerRecordId: string;
  FieldName: string;
  DisplayFileName?: string;
  DownloadDisposition?: AttachmentOwnerDownloadDisposition;
  MutationId: string;
};

export type AttachmentOwnerBindResp = {
  AttachmentId: string;
  Descriptor?: unknown;
};

export type AttachmentOwnerUnbindReq = {
  AttachmentId: string;
  MutationId: string;
  Reason?: AttachmentOwnerUnbindReason;
};

export type AttachmentOwnerUnbindResp = {
  AttachmentId: string;
  GcEligibleAfter?: string;
};
