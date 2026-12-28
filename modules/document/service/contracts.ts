// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/** Stable identifier for attachment records. */
export type AttachmentId = string;

/** Stable identifier for upload sessions. */
export type UploadSessionId = string;

/** Stable identifier for bind and unbind mutations. */
export type MutationId = string;

/** Storage backend used for persisted payload content. */
export type AttachmentBackend = 'db' | 's3';

/** Canonical upload session status values accepted by the document service. */
export const UPLOAD_SESSION_STATUS_VALUES = ['prepared', 'uploaded', 'finalized', 'expired'] as const;

/** Upload session status union derived from the canonical value list. */
export type UploadSessionStatus = (typeof UPLOAD_SESSION_STATUS_VALUES)[number];

/** Legal state transitions for upload sessions. */
export const UPLOAD_SESSION_TRANSITIONS: Readonly<Record<UploadSessionStatus, readonly UploadSessionStatus[]>> = {
  prepared: ['uploaded', 'expired'],
  uploaded: ['finalized', 'expired'],
  finalized: [],
  expired: [],
};

/** Idempotency rules applied when commit requests replay or race. */
export const COMMIT_UPLOAD_IDEMPOTENCY_RULES = {
  duplicateCommit: 'return_current_state',
  concurrentCommit: 'first_writer_wins',
  expiredSession: 'reject_gone',
  finalizedSession: 'reject_conflict',
  checksumMismatch: 'reject_unprocessable_entity',
  issuerMismatch: 'reject_permission_denied',
  companyMismatch: 'reject_permission_denied',
} as const;

/** Normalized outcome labels for upload commit idempotency handling. */
export type CommitUploadIdempotencyRule = (typeof COMMIT_UPLOAD_IDEMPOTENCY_RULES)[keyof typeof COMMIT_UPLOAD_IDEMPOTENCY_RULES];

/** Reports whether an upload session may move from one status to another. */
export function isUploadSessionTransitionAllowed(from: UploadSessionStatus, to: UploadSessionStatus): boolean {
  return UPLOAD_SESSION_TRANSITIONS[from].includes(to);
}

/** Owner-side intent for an upload flow. */
export type UploadOperation = 'create' | 'update';

/** Download presentation modes exposed to clients. */
export type DownloadDisposition = 'inline' | 'attachment';

/** Reasons recorded when an attachment is unbound. */
export type UnbindReason = 'replace' | 'clear' | 'owner_deleted' | 'cleanup' | 'other';

/** Permission-check stages that can surface document access denials. */
export const DOCUMENT_PERMISSION_DENIED_STAGE_VALUES = [
  'prepare',
  'finalize',
  'bind',
  'unbind',
  'descriptor',
  'download',
  'authorize_upload_put',
  'commit_upload_put',
  'resolve_download_content',
] as const;

/** Normalized permission-check stage labels. */
export type DocumentPermissionDeniedStage = (typeof DOCUMENT_PERMISSION_DENIED_STAGE_VALUES)[number];

/** Machine-readable reasons attached to document permission denials. */
export const DOCUMENT_PERMISSION_DENIED_REASON_VALUES = [
  'attachment_company_mismatch',
  'owner_record_rule_false',
  'owner_field_read_deny',
  'owner_field_write_deny',
  'owner_record_rule_scope_miss',
  'owner_record_rule_fetch_failed',
  'owner_field_rule_fetch_failed',
  'owner_read_input_incomplete',
  'owner_write_input_incomplete',
  'owner_read_authorization_denied',
  'owner_write_authorization_denied',
  'auth_service_unavailable',
  'invalid_record_rule_envelope',
  'field_missing',
  'unknown',
] as const;

/** Normalized permission-denied reason labels. */
export type DocumentPermissionDeniedReason = (typeof DOCUMENT_PERMISSION_DENIED_REASON_VALUES)[number];

/** Caller identity and company scope used by document RPC entry points. */
export interface PrincipalContext {
  userId: string;
  activeCompanyId: string;
  enabledCompanyIds?: string[];
}

/** Reference to a payload already persisted in backing storage. */
export type UploadedPayloadRef = {
  kind: 'stored_content';
  storedContentId: string;
};

/** Image metadata persisted for image-like attachments. */
export interface ImageObjectMetadata {
  Width: number;
  Height: number;
  Format: string;
}

/** Client-facing upload target returned by prepare flows. */
export interface UploadTarget {
  Method: 'PUT';
  Url: string;
  Headers?: Record<string, string>;
  ExpiresAt?: string;
  MaxUploadBytes?: number;
  RequiredChecksumAlgorithm?: 'sha256';
  AllowedMimeTypes?: string[];
}

/** Request payload for creating or replaying an upload session. */
export interface PrepareUploadReq {
  OwnerModel: string;
  FieldName: string;
  Operation: UploadOperation;
  OwnerRecordId?: string;
  BusinessRequestId: string;
  ProposedFileName?: string;
  ProposedContentType?: string;
  ProposedSizeBytes?: number;
  ChecksumSha256?: string;
  OriginalFileName?: string;
  ClientContentType?: string;
}

/** Response returned after an upload session is prepared. */
export interface PrepareUploadResp {
  UploadId: UploadSessionId;
  UploadTarget: UploadTarget;
}

/** Request payload for finalizing a prepared upload session. */
export interface FinalizeUploadReq {
  UploadId: UploadSessionId;
  BusinessRequestId: string;
}

/** Finalized attachment metadata returned to callers. */
export interface FinalizeUploadResp {
  AttachmentId: AttachmentId;
  MimeType: string;
  SizeBytes: number;
  ChecksumSha256: string;
  ImageMetadata?: ImageObjectMetadata;
}

/** Authorization request for issuing a direct upload PUT ticket. */
export interface AuthorizeUploadPutReq {
  UploadId: UploadSessionId;
  RequestMeta?: {
    ContentType?: string;
    ContentLength?: number;
    ChecksumSha256?: string;
  };
}

/** Ticket material and constraints for a direct upload PUT. */
export interface AuthorizeUploadPutResp {
  UploadId: UploadSessionId;
  MaxUploadBytes: number;
  RequiredChecksumAlgorithm: 'sha256';
  ExpectedChecksumSha256?: string;
  AllowedMimeTypes?: string[];
  PayloadWriteTicket: string;
}

/** Commit request for a previously uploaded payload. */
export interface CommitUploadPutReq {
  UploadId: UploadSessionId;
  PayloadReceipt: {
    PayloadId: string;
    SizeBytes: number;
    ChecksumSha256: string;
    ContentType?: string;
  };
}

/** Upload session states observable after commit processing. */
export type CommitUploadSessionStatus = 'uploaded' | 'finalized';

/** Commit result describing the persisted payload state. */
export interface CommitUploadPutResp {
  UploadId: UploadSessionId;
  UploadSessionStatus: CommitUploadSessionStatus;
  AttachmentId?: AttachmentId;
}

/** Request payload for resolving a download ticket from an attachment. */
export interface ResolveDownloadContentReq {
  AttachmentId: AttachmentId;
}

/** Download ticket and content metadata resolved from an attachment. */
export interface ResolveDownloadContentResp {
  AttachmentId: AttachmentId;
  PayloadReadTicket: string;
  MimeType: string;
  SizeBytes: number;
  ChecksumSha256?: string;
  FileName: string;
  DownloadDisposition: DownloadDisposition;
  Etag?: string;
}

/** Attachment metadata exposed to owner-facing document UIs. */
export interface AttachmentDescriptor {
  Id: AttachmentId;
  FileName: string;
  MimeType: string;
  SizeBytes: number;
  ChecksumSha256: string;
  DownloadUrl?: string;
  DownloadUrlExpiresAt?: string;
}

/** Request payload for binding an attachment to an owner field. */
export interface BindReq {
  AttachmentId: AttachmentId;
  OwnerModel: string;
  OwnerRecordId: string;
  FieldName: string;
  DisplayFileName?: string;
  DownloadDisposition?: DownloadDisposition;
  MutationId: MutationId;
}

/** Result returned after an attachment is bound to an owner field. */
export interface BindResp {
  AttachmentId: AttachmentId;
  Descriptor: AttachmentDescriptor;
}

/** Request payload for unbinding an attachment from an owner field. */
export interface UnbindReq {
  AttachmentId: AttachmentId;
  MutationId: MutationId;
  Reason?: UnbindReason;
}

/** Result returned after an attachment is unbound. */
export interface UnbindResp {
  AttachmentId: AttachmentId;
  GcEligibleAfter?: string;
}

/** Batch request for resolving multiple attachment descriptors. */
export interface BatchDescribeReq {
  AttachmentIds: AttachmentId[];
}

/** Descriptor entry returned for a single attachment. */
export interface BatchDescribeItem {
  AttachmentId: AttachmentId;
  Descriptor: AttachmentDescriptor;
  DisplayName?: string;
  PreviewUrl?: string;
  OwnerModel?: string;
  OwnerRecordId?: string;
  FieldName?: string;
}

/** Batch descriptor response for owner-facing attachment listings. */
export interface BatchDescribeResp {
  Items: BatchDescribeItem[];
}
