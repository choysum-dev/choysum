// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { GrpcCode } from '../error';
import { DocumentErrCode, throwDocumentError } from '../error';

/** Attachment Search projection so ManyToOne StoredContentId is loaded. */
export const ATTACHMENT_LOAD_FIELDS = [
  'Id',
  'StoredContentId',
  'SizeBytes',
  'MimeType',
  'ChecksumSha256',
  'ImageWidth',
  'ImageHeight',
  'ImageFormat',
  'OwnerModel',
  'OwnerRecordId',
  'FieldName',
  'DisplayFileName',
  'DownloadDisposition',
  'UnboundAt',
  'BindMutationId',
  'UnbindMutationId',
  'MetadataJson',
  'CompanyId',
  'CreatedAt',
  'UpdatedAt',
] as const;

/** Session Search projection so ManyToOne AttachmentId is loaded. */
export const UPLOAD_SESSION_LOAD_FIELDS = [
  'Id',
  'OwnerModel',
  'OwnerRecordId',
  'FieldName',
  'Operation',
  'IssuerUserId',
  'BusinessRequestId',
  'ProposedFileName',
  'ProposedContentType',
  'ProposedSizeBytes',
  'ChecksumSha256',
  'UploadedSizeBytes',
  'UploadedChecksumSha256',
  'UploadedContentType',
  'UploadedPayloadRef',
  'MaxUploadBytes',
  'RequiredChecksumAlgorithm',
  'AllowedMimeTypes',
  'ExpiresAt',
  'Status',
  'AttachmentId',
  'CompanyId',
] as const;

/** Stored payload Search projection used by download and finalize. */
export const STORED_CONTENT_LOAD_FIELDS = ['Id', 'Provider', 'LocatorJson', 'CompanyId'] as const;

/**
 * Generic single-row loader: Search with limit=1, throw NOT_FOUND if absent.
 * `fields` must include any ManyToOne ids the caller will read.
 */
export async function mustLoadOne<T>(
  searchFn: (condition: unknown, options?: unknown) => Promise<T[]>,
  condition: unknown,
  notFoundMessage: string,
  metadata?: Record<string, unknown>,
  fields?: readonly string[]
): Promise<T> {
  const rows = await searchFn(condition, fields ? { limit: 1, fields } : { limit: 1 });
  const record = rows[0] as T | undefined;
  if (!record) {
    throw throwDocumentError(DocumentErrCode.NOT_FOUND, notFoundMessage, GrpcCode.NotFound, metadata ?? {});
  }
  return record;
}
