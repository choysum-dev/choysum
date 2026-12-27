// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, SqlCompute } from '@/core/service';
import {
  PrepareUploadReq,
  PrepareUploadResp,
  FinalizeUploadReq,
  FinalizeUploadResp,
  AuthorizeUploadPutReq,
  AuthorizeUploadPutResp,
  CommitUploadPutReq,
  CommitUploadPutResp,
  PrincipalContext,
  UploadedPayloadRef,
} from '../contracts';
import { _lt } from '../i18n';
import type Company from '@/base/service/models/company';
import StoredContent from './stored_content';
import { asRecord, normalizeOptionalString, normalizeOptionalNonNegativeInt, normalizeChecksumSha256, normalizeContentType, normalizeRefId } from '@/core/service/utils/normalization';
import { createTranslate } from '@/core/service/i18n';
import { parseISODate } from '@/core/service/utils/datetime';
import { GrpcCode, DocumentErrCode, throwDocumentError } from '../error';
import type AttachmentUploadSession from './attachment_upload_session';
import type AttachmentMutationLedger from './attachment_mutation_ledger';
import { assertOwnerWriteAuthorization } from './_owner_authorization';
import { assertTrustedDocumentWrite, withDocumentGcWorkflow, withDocumentStorageWorkflow } from './_trusted_write';
import { requireText, requireUserId, requireCompanyId, principalFromRuntime } from './_document_bridge';
import {
  ATTACHMENT_CONTENT_LOAD_FIELDS,
  ATTACHMENT_UPLOAD_SESSION_LOAD_FIELDS,
  mustLoadOne,
} from './_query_loaders';
import { garbageCollectOrphanStoredContents, garbageCollectUnboundObjects } from './_attachment_gc';
import { isMimeTypeAllowed } from '@/core/service/utils/mime';
import type { QueryCondition, SearchOptions } from '@/core/service/api/query';
import { DEFAULT_UPLOAD_SESSION_TTL_SECONDS, DEFAULT_MAX_UPLOAD_BYTES, EMPTY_SHA256, assertPrepareUploadReq, assertAuthorizeUploadPutReq, assertCommitUploadPutReq, assertUploadSessionPrincipal, assertFinalizeIdentity, assertPrepareReplayConsistency } from './_upload';
import { throwUploadSessionExpired, throwUploadSessionFinalized, normalizeAllowedMimeTypes, buildPayloadWriteTicket, buildUploadedPayloadRefFromPayloadId, parseUploadedPayloadRefFromUnknown, isSessionExpired, buildPrepareUploadResp, buildFinalizeResp } from './_attachment_upload_codec';

/**
 * AttachmentContent stores finalized payload metadata and drives the upload workflow.
 */
@Model('AttachmentContent', { companyField: 'CompanyId', softDelete: false })
export default class AttachmentContent extends BaseModel {
  /**
   * Chrome title: MIME type · checksum prefix.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'document.model.AttachmentContent.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<AttachmentContent>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!(' · ', this.$sql.field('MimeType'), this.$sql.field('ChecksumSha256'));
  }

  /**
   * Stored payload row that backs the attachment content.
   */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => StoredContent, onDelete: 'RESTRICT' },
    checkCompany: true,
    notNull: true,
    index: true,
    string: _lt('Stored Content', { scope: 'document.model.AttachmentContent.fields' }),
    help: _lt('Several content rows may share one payload. Deleting the payload is blocked while a content row still points at it.', {
      scope: 'document.model.AttachmentContent.fields',
    }),
  })
  StoredContentId: StoredContent;

  /**
   * Persisted payload size in bytes.
   */
  @Field({
    type: 'bigint',
    notNull: true,
    index: 'idx_document_object_checksum_size_company',
    string: _lt('Size Bytes', { scope: 'document.model.AttachmentContent.fields' }),
  })
  SizeBytes: number;

  /**
   * Persisted MIME type for the payload.
   */
  @Field({
    type: 'varchar',
    size: 255,
    notNull: true,
    index: true,
    string: _lt('MIME Type', { scope: 'document.model.AttachmentContent.fields' }),
  })
  MimeType: string;

  /**
   * SHA-256 checksum for the payload bytes.
   */
  @Field({
    type: 'char',
    size: 64,
    notNull: true,
    index: 'idx_document_object_checksum_size_company',
    string: _lt('Checksum SHA-256', { scope: 'document.model.AttachmentContent.fields' }),
  })
  ChecksumSha256: string;

  /**
   * Persisted image width when the payload is an image.
   */
  @Field({
    type: 'int',
    index: true,
    string: _lt('Image Width', { scope: 'document.model.AttachmentContent.fields' }),
  })
  ImageWidth?: number;

  /**
   * Persisted image height when the payload is an image.
   */
  @Field({
    type: 'int',
    index: true,
    string: _lt('Image Height', { scope: 'document.model.AttachmentContent.fields' }),
  })
  ImageHeight?: number;

  /**
   * Persisted image format when the payload is an image.
   */
  @Field({
    type: 'varchar',
    size: 32,
    index: true,
    string: _lt('Image Format', { scope: 'document.model.AttachmentContent.fields' }),
  })
  ImageFormat?: string;

  /**
   * Provider-specific metadata retained alongside the payload.
   */
  @Field({
    type: 'jsonobject',
    string: _lt('Metadata', { scope: 'document.model.AttachmentContent.fields' }),
  })
  MetadataJson?: Record<string, unknown>;

  /**
   * Company that owns the attachment content.
   */
  @Field<Company>({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    size: 20,
    notNull: true,
    index: 'idx_document_object_checksum_size_company',
    string: _lt('Company', { scope: 'document.model.AttachmentContent.fields' }),
  })
  CompanyId: string;


  // -----------------------------------------------------------------------
  // Public API
  // -----------------------------------------------------------------------

  /** Prepares an upload session and returns a client upload target. */
  public static async PrepareUpload(req: PrepareUploadReq): Promise<PrepareUploadResp> {
    return withDocumentStorageWorkflow(() => prepareUpload(req));
  }

  /** Finalizes a prepared upload session into active attachment content. */
  public static async FinalizeUpload(req: FinalizeUploadReq): Promise<FinalizeUploadResp> {
    return withDocumentStorageWorkflow(() => finalizeUpload(req));
  }

  /** Issues a direct upload ticket after validating the upload session and principal. */
  public static async AuthorizeUploadPut(req: AuthorizeUploadPutReq): Promise<AuthorizeUploadPutResp> {
    return withDocumentStorageWorkflow(() => authorizeUploadPut(req));
  }

  /** Commits uploaded payload metadata back into the upload session lifecycle. */
  public static async CommitUploadPut(req: CommitUploadPutReq): Promise<CommitUploadPutResp> {
    return withDocumentStorageWorkflow(() => commitUploadPut(req));
  }

  /**
   * Worker routing target for unbound content GC.
   * Not a public interactive RPC (`public` omitted so it is not gRPC-discovered);
   * TaskWorker invokes this in-process via the FullMethod allowlist.
   */
  static async RunGarbageCollection(nowISO?: string): Promise<Record<string, unknown>> {
    return withDocumentGcWorkflow(() => runGarbageCollection(nowISO));
  }

  static async Create(value: any, returnFields?: any): Promise<any> {
    assertTrustedDocumentWrite();
    return super.Create(value, returnFields);
  }

  static async CreateMany(values: any[], returnFields?: any): Promise<any> {
    assertTrustedDocumentWrite();
    return super.CreateMany(values, returnFields);
  }

  static async Update(condition: any, values: any, returnFields?: any, options?: any): Promise<any> {
    assertTrustedDocumentWrite();
    return super.Update(condition, values, returnFields, options);
  }

  static async UpdateById(id: string, values: any, returnFields?: any, options?: any): Promise<any> {
    assertTrustedDocumentWrite();
    return super.UpdateById(id, values, returnFields, options);
  }

  static async Delete(condition: any, options?: any): Promise<any> {
    assertTrustedDocumentWrite();
    return super.Delete(condition, options);
  }

  static async DeleteById(id: string, options?: any): Promise<any> {
    assertTrustedDocumentWrite();
    return super.DeleteById(id, options);
  }

  protected static async createUploadSessionInternal(req: PrepareUploadReq): Promise<string> {
    return withDocumentStorageWorkflow(() => createUploadSessionInternal(req));
  }

  protected static async finalizeUploadInternal(uploadId: string): Promise<FinalizeUploadResp> {
    return withDocumentStorageWorkflow(() => finalizeUploadInternal(uploadId));
  }
}

// ---------------------------------------------------------------------------
// Upload/binding workflow implementation
// ---------------------------------------------------------------------------

const { _t } = createTranslate('document');

// ---------------------------------------------------------------------------
// Lazy imports to avoid circular dependency at module-init time
// ---------------------------------------------------------------------------

function getAttachmentUploadSessionModel(): typeof AttachmentUploadSession {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('./attachment_upload_session').default as typeof AttachmentUploadSession;
}

function getAttachmentMutationLedgerModel(): typeof AttachmentMutationLedger {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('./attachment_mutation_ledger').default as typeof AttachmentMutationLedger;
}

function getStoredContentModel(): typeof StoredContent {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('./stored_content').default as typeof StoredContent;
}

// ---------------------------------------------------------------------------
// Data-access helpers — some need model ops, others hit external models
// ---------------------------------------------------------------------------

async function findUploadSessionByBusinessRequestId(
  businessRequestId: string,
  companyId: string,
  issuerUserId: string
): Promise<AttachmentUploadSession | null> {
  const AttachmentUploadSessionModel = getAttachmentUploadSessionModel();
  const rows = await AttachmentUploadSessionModel.Search(
    {
      And: [
        ['BusinessRequestId', '=', businessRequestId],
        ['CompanyId', '=', companyId],
        ['IssuerUserId', '=', issuerUserId],
      ],
    },
    { limit: 1, fields: ATTACHMENT_UPLOAD_SESSION_LOAD_FIELDS }
  );
  return (rows[0] as AttachmentUploadSession | undefined) ?? null;
}

async function mustLoadUploadSession(uploadId: string): Promise<AttachmentUploadSession> {
  const AttachmentUploadSessionModel = getAttachmentUploadSessionModel();
  return mustLoadOne<AttachmentUploadSession>(
    (cond, opts) =>
      AttachmentUploadSessionModel.Search(
        cond as QueryCondition<AttachmentUploadSession>,
        opts as SearchOptions<AttachmentUploadSession> | undefined
      ) as Promise<AttachmentUploadSession[]>,
    ['Id', '=', uploadId],
    _t('Upload session not found', { scope: 'service/models/attachment_content' }),
    { uploadId },
    ATTACHMENT_UPLOAD_SESSION_LOAD_FIELDS
  );
}

async function assertUploadSessionOwnerWriteAuthorization(
  session: AttachmentUploadSession,
  principal: PrincipalContext,
  stage: 'authorize_upload_put' | 'commit_upload_put'
): Promise<void> {
  await assertOwnerWriteAuthorization({
    stage,
    ownerModel: requireText(session.OwnerModel, 'ownerModel'),
    ownerRecordId: normalizeOptionalString(session.OwnerRecordId),
    fieldName: requireText(session.FieldName, 'fieldName'),
    operation: requireText(session.Operation, 'operation') === 'create' ? 'create' : 'update',
    companyId: requireText(session.CompanyId, 'companyId'),
    companyIds: principal.enabledCompanyIds,
    userId: principal.userId,
  });
}

async function markUploadSessionExpired(uploadId: string, session: AttachmentUploadSession): Promise<void> {
  if (session.Status === 'expired') return;
  const AttachmentUploadSessionModel = getAttachmentUploadSessionModel();
  await AttachmentUploadSessionModel.UpdateById(uploadId, { Status: 'expired' }, ['Id'] as const);
}

async function resolveStoredContentIdForFinalize(uploadedPayloadRef: UploadedPayloadRef | undefined, uploadId: string, companyId: string): Promise<string> {
  if (!uploadedPayloadRef) {
    throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('Upload session is missing uploaded payload reference', { scope: 'service/models/attachment_content' }),
      GrpcCode.FailedPrecondition,
      {
        stage: 'finalize',
        uploadId,
      }
    );
  }

  const storedContentId = requireText(uploadedPayloadRef.storedContentId, 'storedContentId');
  const StoredContentModel = getStoredContentModel();
  const stored = await StoredContentModel.mustLoadByID(storedContentId);
  const normalizedCompanyID = requireText(stored.CompanyId, 'storedContent.companyId');
  if (normalizedCompanyID !== companyId) {
    throwDocumentError(
      DocumentErrCode.PERMISSION_DENIED,
      _t('Stored content company does not match upload session company', { scope: 'service/models/attachment_content' }),
      GrpcCode.PermissionDenied,
      {
        stage: 'finalize',
        uploadId,
        storedContentId,
      }
    );
  }

  return storedContentId;
}

function isCleanupDeletedContent(record: AttachmentContent): boolean {
  const metadata = asRecord((record as { MetadataJson?: unknown }).MetadataJson);
  const cleanup = asRecord(metadata?.cleanup);
  return normalizeOptionalString(cleanup?.state)?.toLowerCase() === 'deleted';
}

async function mustLoadAttachmentContent(attachmentContentId: string): Promise<AttachmentContent> {
  return mustLoadOne<AttachmentContent>(
    (cond, opts) =>
      AttachmentContent.Search(
        cond as QueryCondition<AttachmentContent>,
        opts as SearchOptions<AttachmentContent> | undefined
      ) as Promise<AttachmentContent[]>,
    ['Id', '=', attachmentContentId],
    _t('Attachment content not found', { scope: 'service/models/attachment_content' }),
    { attachmentContentId },
    ATTACHMENT_CONTENT_LOAD_FIELDS
  );
}

// ---------------------------------------------------------------------------
// Exported ops — called by the AttachmentContent model class
// ---------------------------------------------------------------------------

async function prepareUpload(req: PrepareUploadReq): Promise<PrepareUploadResp> {
  const normalized = assertPrepareUploadReq(req);
  const companyId = requireCompanyId(AttachmentContent.companyId, 'prepare');
  const issuerUserId = requireUserId(AttachmentContent.userId);

  await assertOwnerWriteAuthorization({
    stage: 'prepare',
    ownerModel: normalized.ownerModel,
    ownerRecordId: normalized.ownerRecordId,
    fieldName: normalized.fieldName,
    operation: normalized.operation,
    companyId,
    companyIds: AttachmentContent.companyIds,
    userId: issuerUserId,
  });

  const existing = await findUploadSessionByBusinessRequestId(normalized.businessRequestId, companyId, issuerUserId);
  if (existing) {
    assertPrepareReplayConsistency(existing, normalized, companyId, issuerUserId);
    return buildPrepareUploadResp(existing.Id, existing);
  }

  const uploadId = await createUploadSessionInternal(req);
  const created = await mustLoadUploadSession(uploadId);
  return buildPrepareUploadResp(uploadId, created);
}

async function finalizeUpload(req: FinalizeUploadReq): Promise<FinalizeUploadResp> {
  const uploadId = requireText(req?.UploadId, 'UploadId');
  const businessRequestId = requireText(req?.BusinessRequestId, 'BusinessRequestId');

  const session = await mustLoadUploadSession(uploadId);
  assertFinalizeIdentity(session, AttachmentContent.userId, AttachmentContent.companyId, AttachmentContent.companyIds);

  if (session.BusinessRequestId !== businessRequestId) {
    throwDocumentError(
      DocumentErrCode.IDEMPOTENCY_KEY_REUSED,
      _t('FinalizeUpload businessRequestId does not match the existing upload session', {
        scope: 'service/models/attachment_content',
      }),
      GrpcCode.FailedPrecondition,
      { uploadId, businessRequestId, expectedBusinessRequestId: String(session.BusinessRequestId || '') }
    );
  }

  await assertOwnerWriteAuthorization({
    stage: 'finalize',
    ownerModel: requireText(session.OwnerModel, 'ownerModel'),
    ownerRecordId: normalizeOptionalString(session.OwnerRecordId),
    fieldName: requireText(session.FieldName, 'fieldName'),
    operation: requireText(session.Operation, 'operation') === 'create' ? 'create' : 'update',
    companyId: requireText(session.CompanyId, 'companyId'),
    companyIds: AttachmentContent.companyIds,
    userId: requireText(session.IssuerUserId, 'issuerUserId'),
  });

  return finalizeUploadInternal(uploadId);
}

async function authorizeUploadPut(req: AuthorizeUploadPutReq): Promise<AuthorizeUploadPutResp> {
  const normalized = assertAuthorizeUploadPutReq(req);
  const principal = principalFromRuntime(
    {
      userId: AttachmentContent.userId,
      companyId: AttachmentContent.companyId,
      companyIds: AttachmentContent.companyIds,
    },
    'authorize_upload_put'
  );
  const session = await mustLoadUploadSession(normalized.uploadId);

  assertUploadSessionPrincipal(session, principal, 'authorize_upload_put');
  await assertUploadSessionOwnerWriteAuthorization(session, principal, 'authorize_upload_put');

  if (session.Status === 'finalized') {
    throwUploadSessionFinalized(normalized.uploadId);
  }

  if (session.Status === 'expired' || isSessionExpired(session)) {
    await markUploadSessionExpired(normalized.uploadId, session);
    throwUploadSessionExpired(normalized.uploadId);
  }

  const maxUploadBytes = normalizeOptionalNonNegativeInt(session.MaxUploadBytes) ?? DEFAULT_MAX_UPLOAD_BYTES;
  if ((normalized.requestMeta.contentLength ?? 0) > maxUploadBytes) {
    throwDocumentError(
      DocumentErrCode.UPLOAD_TOO_LARGE,
      _t('upload body exceeds maxUploadBytes', { scope: 'service/models/attachment_content' }),
      GrpcCode.InvalidArgument,
      {
        uploadId: normalized.uploadId,
        maxUploadBytes: String(maxUploadBytes),
      }
    );
  }

  const allowedMimeTypes = normalizeAllowedMimeTypes(session.AllowedMimeTypes);
  const contentType = normalized.requestMeta.contentType ?? normalizeContentType(session.ProposedContentType);
  if (!isMimeTypeAllowed(contentType, allowedMimeTypes)) {
    throwDocumentError(
      DocumentErrCode.MIME_TYPE_NOT_ALLOWED,
      _t('content type is not allowed', { scope: 'service/models/attachment_content' }),
      GrpcCode.InvalidArgument,
      {
        uploadId: normalized.uploadId,
        contentType: String(contentType || ''),
      }
    );
  }

  const expectedChecksumSha256 = normalizeChecksumSha256(session.ChecksumSha256);
  if (expectedChecksumSha256 && normalized.requestMeta.checksumSha256 && normalized.requestMeta.checksumSha256 !== expectedChecksumSha256) {
    throwDocumentError(
      DocumentErrCode.CHECKSUM_MISMATCH,
      _t('checksum mismatch', { scope: 'service/models/attachment_content' }),
      GrpcCode.FailedPrecondition,
      { uploadId: normalized.uploadId }
    );
  }

  return {
    UploadId: normalized.uploadId,
    MaxUploadBytes: maxUploadBytes,
    RequiredChecksumAlgorithm: 'sha256',
    ExpectedChecksumSha256: expectedChecksumSha256,
    AllowedMimeTypes: allowedMimeTypes.length > 0 ? allowedMimeTypes : undefined,
    PayloadWriteTicket: buildPayloadWriteTicket(session, principal),
  };
}

async function commitUploadPut(req: CommitUploadPutReq): Promise<CommitUploadPutResp> {
  const normalized = assertCommitUploadPutReq(req);
  const principal = principalFromRuntime(
    {
      userId: AttachmentContent.userId,
      companyId: AttachmentContent.companyId,
      companyIds: AttachmentContent.companyIds,
    },
    'commit_upload_put'
  );
  const session = await mustLoadUploadSession(normalized.uploadId);

  assertUploadSessionPrincipal(session, principal, 'commit_upload_put');
  await assertUploadSessionOwnerWriteAuthorization(session, principal, 'commit_upload_put');

  if (session.Status === 'finalized') {
    throwUploadSessionFinalized(normalized.uploadId);
  }

  if (session.Status === 'expired' || isSessionExpired(session)) {
    await markUploadSessionExpired(normalized.uploadId, session);
    throwUploadSessionExpired(normalized.uploadId);
  }

  if (session.Status === 'uploaded') {
    return {
      UploadId: normalized.uploadId,
      AttachmentUploadSessionStatus: 'uploaded',
    };
  }

  if (session.Status !== 'prepared') {
    throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('Upload session must be prepared before commit', { scope: 'service/models/attachment_content' }),
      GrpcCode.FailedPrecondition,
      {
        uploadId: normalized.uploadId,
        status: String(session.Status || ''),
      }
    );
  }

  const maxUploadBytes = normalizeOptionalNonNegativeInt(session.MaxUploadBytes) ?? DEFAULT_MAX_UPLOAD_BYTES;
  if (normalized.payloadReceipt.sizeBytes > maxUploadBytes) {
    throwDocumentError(
      DocumentErrCode.UPLOAD_TOO_LARGE,
      _t('upload body exceeds maxUploadBytes', { scope: 'service/models/attachment_content' }),
      GrpcCode.InvalidArgument,
      {
        uploadId: normalized.uploadId,
        maxUploadBytes: String(maxUploadBytes),
      }
    );
  }

  const allowedMimeTypes = normalizeAllowedMimeTypes(session.AllowedMimeTypes);
  const contentType = normalized.payloadReceipt.contentType ?? normalizeContentType(session.ProposedContentType);
  if (!isMimeTypeAllowed(contentType, allowedMimeTypes)) {
    throwDocumentError(
      DocumentErrCode.MIME_TYPE_NOT_ALLOWED,
      _t('content type is not allowed', { scope: 'service/models/attachment_content' }),
      GrpcCode.InvalidArgument,
      {
        uploadId: normalized.uploadId,
        contentType: String(contentType || ''),
      }
    );
  }

  const expectedChecksumSha256 = normalizeChecksumSha256(session.ChecksumSha256);
  if (expectedChecksumSha256 && normalized.payloadReceipt.checksumSha256 !== expectedChecksumSha256) {
    throwDocumentError(
      DocumentErrCode.CHECKSUM_MISMATCH,
      _t('checksum mismatch', { scope: 'service/models/attachment_content' }),
      GrpcCode.FailedPrecondition,
      { uploadId: normalized.uploadId }
    );
  }

  const AttachmentUploadSessionModel = getAttachmentUploadSessionModel();
  await AttachmentUploadSessionModel.UpdateById(
    normalized.uploadId,
    {
      Status: 'uploaded',
      UploadedSizeBytes: normalized.payloadReceipt.sizeBytes,
      UploadedChecksumSha256: normalized.payloadReceipt.checksumSha256,
      UploadedContentType: contentType,
      UploadedPayloadRef: buildUploadedPayloadRefFromPayloadId(normalized.payloadReceipt.payloadId),
    },
    ['Id', 'Status', 'UploadedSizeBytes', 'UploadedChecksumSha256', 'UploadedContentType', 'UploadedPayloadRef'] as const
  );

  return {
    UploadId: normalized.uploadId,
    AttachmentUploadSessionStatus: 'uploaded',
  };
}

async function runGarbageCollection(nowISO?: string): Promise<Record<string, unknown>> {
  const now = parseISODate(nowISO);
  const nowAt = now.toISOString();

  const AttachmentUploadSessionModel = getAttachmentUploadSessionModel();
  const AttachmentMutationLedgerModel = getAttachmentMutationLedgerModel();
  const uploadSession = await AttachmentUploadSessionModel.garbageCollectExpired(nowAt);
  const mutationLedger = await AttachmentMutationLedgerModel.garbageCollectRetention(nowAt);
  const objects = await garbageCollectUnboundObjects(AttachmentContent, nowAt);
  const storedContents = await garbageCollectOrphanStoredContents(nowAt);

  return {
    now: nowAt,
    uploadSession,
    mutationLedger,
    objects,
    storedContents,
  };
}

async function createUploadSessionInternal(req: PrepareUploadReq): Promise<string> {
  const normalized = assertPrepareUploadReq(req);
  const companyId = requireCompanyId(AttachmentContent.companyId, 'prepare');
  const issuerUserId = requireUserId(AttachmentContent.userId);

  const now = Date.now();
  const expiresAt = new Date(now + DEFAULT_UPLOAD_SESSION_TTL_SECONDS * 1000);

  const AttachmentUploadSessionModel = getAttachmentUploadSessionModel();
  const created = await AttachmentUploadSessionModel.Create(
    {
      OwnerModel: normalized.ownerModel,
      OwnerRecordId: normalized.ownerRecordId,
      FieldName: normalized.fieldName,
      Operation: normalized.operation,
      IssuerUserId: issuerUserId,
      BusinessRequestId: normalized.businessRequestId,
      ProposedFileName: normalized.proposedFileName,
      ProposedContentType: normalized.proposedContentType,
      ProposedSizeBytes: normalized.proposedSizeBytes,
      ChecksumSha256: normalized.checksumSha256,
      MaxUploadBytes: DEFAULT_MAX_UPLOAD_BYTES,
      RequiredChecksumAlgorithm: 'sha256',
      ExpiresAt: expiresAt,
      Status: 'prepared',
      CompanyId: companyId,
    },
    ['Id'] as const
  );

  return requireText((created as { Id?: unknown } | null | undefined)?.Id, 'uploadId');
}

async function finalizeUploadInternal(uploadId: string): Promise<FinalizeUploadResp> {
  const normalizedUploadId = requireText(uploadId, 'uploadId');
  const session = await mustLoadUploadSession(normalizedUploadId);
  assertFinalizeIdentity(session, AttachmentContent.userId, AttachmentContent.companyId, AttachmentContent.companyIds);

  if (session.Status === 'finalized') {
    const finalizedContentId = requireText(normalizeRefId(session.AttachmentContentId as any), 'attachmentContentId');
    const finalizedContent = await mustLoadAttachmentContent(finalizedContentId);
    return buildFinalizeResp(finalizedContent);
  }

  if (session.Status === 'expired' || isSessionExpired(session)) {
    await markUploadSessionExpired(normalizedUploadId, session);
    throwUploadSessionExpired(normalizedUploadId);
  }

  if (session.Status !== 'uploaded') {
    throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('Upload session must be uploaded before finalize', { scope: 'service/models/attachment_content' }),
      GrpcCode.FailedPrecondition,
      {
        uploadId: normalizedUploadId,
        status: String(session.Status || ''),
      }
    );
  }

  const sizeBytes = normalizeOptionalNonNegativeInt(session.UploadedSizeBytes) ?? 0;
  const checksumSha256 = normalizeChecksumSha256(session.UploadedChecksumSha256) ?? normalizeChecksumSha256(session.ChecksumSha256) ?? EMPTY_SHA256;
  const mimeType = normalizeOptionalString(session.UploadedContentType) ?? normalizeOptionalString(session.ProposedContentType) ?? 'application/octet-stream';

  const uploadedPayloadRef = parseUploadedPayloadRefFromUnknown(session.UploadedPayloadRef);
  const companyId = requireText(session.CompanyId, 'companyId');
  const storedContentId = await resolveStoredContentIdForFinalize(uploadedPayloadRef, normalizedUploadId, companyId);

  const existingContentRows = await AttachmentContent.Search(
    {
      And: [
        ['StoredContentId', '=', storedContentId],
        ['CompanyId', '=', companyId],
        ['MimeType', '=', mimeType],
        ['SizeBytes', '=', sizeBytes],
        ['ChecksumSha256', '=', checksumSha256],
      ],
    },
    { limit: 20, fields: ATTACHMENT_CONTENT_LOAD_FIELDS }
  );
  const reusableContent =
    (existingContentRows as AttachmentContent[]).find(row => !isCleanupDeletedContent(row)) ?? null;
  if (reusableContent) {
    const StoredContentModel = getStoredContentModel();
    await StoredContentModel.mustLoadByID(storedContentId);
  }

  const created =
    reusableContent ??
    ((await AttachmentContent.Create(
      {
        StoredContentId: storedContentId,
        SizeBytes: sizeBytes,
        MimeType: mimeType,
        ChecksumSha256: checksumSha256,
        CompanyId: companyId,
      },
      ['Id', 'StoredContentId', 'SizeBytes', 'MimeType', 'ChecksumSha256', 'ImageWidth', 'ImageHeight', 'ImageFormat'] as const
    )) as AttachmentContent);

  const attachmentContentId = requireText((created as { Id?: unknown } | null | undefined)?.Id, 'attachmentContentId');
  const AttachmentUploadSessionModel = getAttachmentUploadSessionModel();
  await AttachmentUploadSessionModel.UpdateById(
    normalizedUploadId,
    {
      Status: 'finalized',
      AttachmentContentId: attachmentContentId,
    },
    ['Id', 'Status', 'AttachmentContentId'] as const
  );

  return buildFinalizeResp(created as AttachmentContent);
}
