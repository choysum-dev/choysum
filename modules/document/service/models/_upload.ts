// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  normalizeOptionalString,
  asRecord,
  normalizeOptionalNonNegativeInt,
  normalizeChecksumSha256,
  normalizeContentType,
} from '@/core/service/utils/normalization';
import { createTranslate } from '@/core/service/i18n';
import { GrpcCode } from '../error';
import { DocumentErrCode, throwDocumentError } from '../error';
import type { PrincipalContext, PrepareUploadReq, AuthorizeUploadPutReq, CommitUploadPutReq } from '../contracts';
import { requireText, requireUserId, requireCompanyId, rejectLegacyPrincipalField } from './_document_bridge';
import { DEFAULT_GLOBAL_MAX_UPLOAD_BYTES } from '@/core/service/orm/upload_limits';
import type AttachmentUploadSession from './attachment_upload_session';

const { _t } = createTranslate('document');

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const DEFAULT_UPLOAD_SESSION_TTL_SECONDS = 900;
/** @deprecated Use DEFAULT_GLOBAL_MAX_UPLOAD_BYTES from core ORM upload_limits. */
export const DEFAULT_MAX_UPLOAD_BYTES = DEFAULT_GLOBAL_MAX_UPLOAD_BYTES;
export { DEFAULT_GLOBAL_MAX_UPLOAD_BYTES };
export const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

// ---------------------------------------------------------------------------
// Normalized request types
// ---------------------------------------------------------------------------

type NormalizedPrepareUploadReq = {
  ownerModel: string;
  fieldName: string;
  operation: 'create' | 'update';
  ownerRecordId?: string;
  businessRequestId: string;
  proposedFileName?: string;
  proposedContentType?: string;
  proposedSizeBytes?: number;
  checksumSha256?: string;
};

type NormalizedAuthorizeUploadPutReq = {
  uploadId: string;
  requestMeta: {
    contentType?: string;
    contentLength?: number;
    checksumSha256?: string;
  };
};

type NormalizedCommitUploadPutReq = {
  uploadId: string;
  payloadReceipt: {
    payloadId: string;
    sizeBytes: number;
    checksumSha256: string;
    contentType?: string;
  };
};

// ---------------------------------------------------------------------------
// Pure normalizers
// ---------------------------------------------------------------------------

function parseRequiredNonNegativeInt(value: unknown, fieldName: string): number {
  const num = normalizeOptionalNonNegativeInt(value);
  if (num === undefined) {
    if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
      throwDocumentError(
        DocumentErrCode.INVALID_ARGUMENT,
        _t('%s is required', { scope: 'service/models/_upload' }, fieldName),
        GrpcCode.InvalidArgument,
        { field: fieldName }
      );
    }
    throwDocumentError(
      DocumentErrCode.INVALID_ARGUMENT,
      _t('%s must be a non-negative integer', { scope: 'service/models/_upload' }, fieldName),
      GrpcCode.InvalidArgument,
      { field: fieldName }
    );
  }
  return num;
}

export function isDisallowedInlinePayloadID(payloadId: string): boolean {
  return payloadId.startsWith('inline:') || payloadId.startsWith('inline_base64:') || payloadId.startsWith('data:') || payloadId.startsWith('s3:');
}

export function assertPayloadReceiptID(payloadId: unknown): string {
  const id = requireText(payloadId, 'payloadReceipt.payloadId');
  if (isDisallowedInlinePayloadID(id)) {
    throwDocumentError(
      DocumentErrCode.INVALID_ARGUMENT,
      _t('payloadReceipt.payloadId must be an opaque handle, inline byte payload is forbidden', {
        scope: 'service/models/_upload',
      }),
      GrpcCode.InvalidArgument,
      { field: 'payloadReceipt.payloadId' }
    );
  }
  return id;
}

// ---------------------------------------------------------------------------
// Request normalizers
// ---------------------------------------------------------------------------

export function assertPrepareUploadReq(req: PrepareUploadReq | undefined | null): NormalizedPrepareUploadReq {
  const ownerModel = requireText(req?.OwnerModel, 'OwnerModel');
  const fieldName = requireText(req?.FieldName, 'FieldName');
  const operation = requireText(req?.Operation, 'Operation');
  const businessRequestId = requireText(req?.BusinessRequestId, 'BusinessRequestId');

  if (operation !== 'create' && operation !== 'update') {
    throwDocumentError(
      DocumentErrCode.INVALID_ARGUMENT,
      _t('operation must be create or update', { scope: 'service/models/_upload' }),
      GrpcCode.InvalidArgument,
      { operation }
    );
  }

  const ownerRecordId = normalizeOptionalString(req?.OwnerRecordId);
  if (operation === 'update' && !ownerRecordId) {
    throwDocumentError(
      DocumentErrCode.INVALID_ARGUMENT,
      _t('OwnerRecordId is required when Operation=update', { scope: 'service/models/_upload' }),
      GrpcCode.InvalidArgument
    );
  }

  return {
    ownerModel,
    fieldName,
    operation,
    ownerRecordId,
    businessRequestId,
    proposedFileName: normalizeOptionalString(req?.ProposedFileName ?? req?.OriginalFileName),
    proposedContentType: normalizeOptionalString(req?.ProposedContentType ?? req?.ClientContentType),
    proposedSizeBytes: normalizeOptionalNonNegativeInt(req?.ProposedSizeBytes),
    checksumSha256: normalizeChecksumSha256(req?.ChecksumSha256),
  };
}

export function assertAuthorizeUploadPutReq(req: AuthorizeUploadPutReq | undefined | null): NormalizedAuthorizeUploadPutReq {
  rejectLegacyPrincipalField(req, 'authorize_upload_put');
  const uploadId = requireText(req?.UploadId, 'UploadId');
  const requestMeta = asRecord(req?.RequestMeta);

  return {
    uploadId,
    requestMeta: {
      contentType: normalizeContentType(requestMeta?.ContentType),
      contentLength:
        requestMeta && Object.prototype.hasOwnProperty.call(requestMeta, 'ContentLength')
          ? parseRequiredNonNegativeInt(requestMeta.ContentLength, 'RequestMeta.ContentLength')
          : undefined,
      checksumSha256: normalizeChecksumSha256(requestMeta?.ChecksumSha256),
    },
  };
}

export function assertCommitUploadPutReq(req: CommitUploadPutReq | undefined | null): NormalizedCommitUploadPutReq {
  rejectLegacyPrincipalField(req, 'commit_upload_put');
  const uploadId = requireText(req?.UploadId, 'UploadId');
  const payloadReceipt = asRecord(req?.PayloadReceipt);

  return {
    uploadId,
    payloadReceipt: {
      payloadId: assertPayloadReceiptID(payloadReceipt?.PayloadId),
      sizeBytes: parseRequiredNonNegativeInt(payloadReceipt?.SizeBytes, 'PayloadReceipt.SizeBytes'),
      checksumSha256: requireText(normalizeChecksumSha256(payloadReceipt?.ChecksumSha256), 'PayloadReceipt.ChecksumSha256'),
      contentType: normalizeContentType(payloadReceipt?.ContentType),
    },
  };
}

// ---------------------------------------------------------------------------
// Assert helpers
// ---------------------------------------------------------------------------

export function assertUploadSessionPrincipal(session: AttachmentUploadSession, principal: PrincipalContext, stage: string): void {
  const sessionCompanyId = requireText(session.CompanyId, 'companyId');
  const sessionUserId = requireText(session.IssuerUserId, 'issuerUserId');
  const sessionId = requireText(session.Id, 'uploadId');

  if (principal.activeCompanyId !== sessionCompanyId) {
    throwDocumentError(
      DocumentErrCode.PERMISSION_DENIED,
      _t('activeCompanyId does not match upload session owner', { scope: 'service/models/_upload' }),
      GrpcCode.PermissionDenied,
      {
        stage,
        uploadId: sessionId,
      }
    );
  }

  if (principal.userId !== sessionUserId) {
    throwDocumentError(
      DocumentErrCode.PERMISSION_DENIED,
      _t('userId does not match upload session issuer', { scope: 'service/models/_upload' }),
      GrpcCode.PermissionDenied,
      {
        stage,
        uploadId: sessionId,
      }
    );
  }
}

export function assertFinalizeIdentity(
  session: AttachmentUploadSession,
  runtimeUserId: unknown,
  runtimeCompanyId: unknown,
  runtimeCompanyIds: string[]
): PrincipalContext {
  const principal: PrincipalContext = {
    userId: requireUserId(runtimeUserId),
    activeCompanyId: requireCompanyId(runtimeCompanyId, 'finalize'),
    enabledCompanyIds: runtimeCompanyIds,
  };
  assertUploadSessionPrincipal(session, principal, 'finalize');
  return principal;
}

export function assertPrepareReplayConsistency(
  existing: AttachmentUploadSession,
  req: NormalizedPrepareUploadReq,
  companyId: string,
  issuerUserId: string
): void {
  const mismatches: string[] = [];

  if (requireText(existing.CompanyId, 'companyId') !== companyId) mismatches.push('companyId');
  if (requireText(existing.IssuerUserId, 'issuerUserId') !== issuerUserId) mismatches.push('issuerUserId');
  if (requireText(existing.OwnerModel, 'ownerModel') !== req.ownerModel) mismatches.push('ownerModel');
  if ((normalizeOptionalString(existing.OwnerRecordId) ?? '') !== (req.ownerRecordId ?? '')) mismatches.push('ownerRecordId');
  if (requireText(existing.FieldName, 'fieldName') !== req.fieldName) mismatches.push('fieldName');
  if (requireText(existing.Operation, 'operation') !== req.operation) mismatches.push('operation');

  if (mismatches.length > 0) {
    throwDocumentError(
      DocumentErrCode.IDEMPOTENCY_KEY_REUSED,
      _t('businessRequestId was already used with a different upload context', { scope: 'service/models/_upload' }),
      GrpcCode.FailedPrecondition,
      { businessRequestId: req.businessRequestId, mismatches: mismatches.join(',') }
    );
  }
}
