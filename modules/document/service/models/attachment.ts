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
  DownloadDisposition,
  BindReq,
  BindResp,
  UnbindReq,
  UnbindResp,
  BatchDescribeReq,
  BatchDescribeResp,
  ResolveDownloadContentReq,
  ResolveDownloadContentResp,
} from '../contracts';
import { _lt } from '../i18n';
import type Company from '@/base/service/models/company';
import StoredContent from './stored_content';
import { asRecord, normalizeOptionalString, normalizeOptionalNonNegativeInt, normalizeChecksumSha256, normalizeContentType, normalizeRefId } from '@/core/service/utils/normalization';
import { createTranslate } from '@/core/service/i18n';
import { parseISODate, toDate } from '@/core/service/utils/datetime';
import { ChoysumError, GrpcCode, DocumentErrCode, throwDocumentError } from '../error';
import type UploadSession from './upload_session';
import { assertOwnerReadAuthorization, assertOwnerWriteAuthorization } from './_owner_authorization';
import { assertTrustedDocumentWrite, withDocumentGcWorkflow, withDocumentStorageWorkflow } from './_trusted_write';
import { requireText, requireUserId, requireCompanyId, principalFromRuntime } from './_document_bridge';
import { ATTACHMENT_LOAD_FIELDS, UPLOAD_SESSION_LOAD_FIELDS, STORED_CONTENT_LOAD_FIELDS, mustLoadOne } from './_query_loaders';
import { garbageCollectOrphanStoredContents, garbageCollectUnboundAttachments } from './_attachment_gc';
import { isMimeTypeAllowed } from '@/core/service/utils/mime';
import type { QueryCondition, SearchOptions } from '@/core/service/api/query';
import {
  DEFAULT_UPLOAD_SESSION_TTL_SECONDS,
  DEFAULT_MAX_UPLOAD_BYTES,
  EMPTY_SHA256,
  assertPrepareUploadReq,
  assertAuthorizeUploadPutReq,
  assertCommitUploadPutReq,
  assertUploadSessionPrincipal,
  assertFinalizeIdentity,
  assertPrepareReplayConsistency,
} from './_upload';
import {
  throwUploadSessionExpired,
  throwUploadSessionFinalized,
  normalizeAllowedMimeTypes,
  buildPayloadWriteTicket,
  buildUploadedPayloadRefFromPayloadId,
  parseUploadedPayloadRefFromUnknown,
  isSessionExpired,
  buildPrepareUploadResp,
  buildFinalizeResp,
} from './_attachment_upload_codec';
import {
  assertBindReq,
  assertUnbindReq,
  assertBatchDescribeReq,
  assertResolveDownloadContentReq,
  normalizePrincipalCompanyIds,
  assertDownloadDisposition,
  resolveDownloadSemantics,
  buildDescriptor,
  buildPayloadReadTicket,
  assertCompanyMatch,
} from './_attachment_codec';
import { validateAttachmentFieldLimits } from './_binding_field_limits';

/**
 * Attachment stores finalized payload metadata and owner-field binding.
 */
@Model('Attachment', { companyField: 'CompanyId', softDelete: false })
export default class Attachment extends BaseModel {
  /**
   * Chrome title: DisplayFileName or MIME type · checksum prefix.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'document.model.Attachment.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<Attachment>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!(
      ' · ',
      this.$sql.field('DisplayFileName'),
      this.$sql.field('MimeType'),
      this.$sql.field('ChecksumSha256')
    );
  }

  /**
   * Stored payload row that backs the attachment.
   */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => StoredContent, onDelete: 'RESTRICT' },
    checkCompany: true,
    notNull: true,
    index: true,
    string: _lt('Stored Content', { scope: 'document.model.Attachment.fields' }),
    help: _lt('Several attachments may share one payload. Deleting the payload is blocked while an attachment still points at it.', {
      scope: 'document.model.Attachment.fields',
    }),
  })
  StoredContentId: StoredContent;

  /**
   * Persisted payload size in bytes.
   */
  @Field({
    type: 'bigint',
    notNull: true,
    index: 'idx_document_attachment_checksum_size_company',
    string: _lt('Size Bytes', { scope: 'document.model.Attachment.fields' }),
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
    string: _lt('MIME Type', { scope: 'document.model.Attachment.fields' }),
  })
  MimeType: string;

  /**
   * SHA-256 checksum for the payload bytes.
   */
  @Field({
    type: 'char',
    size: 64,
    notNull: true,
    index: 'idx_document_attachment_checksum_size_company',
    string: _lt('Checksum SHA-256', { scope: 'document.model.Attachment.fields' }),
  })
  ChecksumSha256: string;

  /**
   * Persisted image width when the payload is an image.
   */
  @Field({
    type: 'int',
    index: true,
    string: _lt('Image Width', { scope: 'document.model.Attachment.fields' }),
  })
  ImageWidth?: number;

  /**
   * Persisted image height when the payload is an image.
   */
  @Field({
    type: 'int',
    index: true,
    string: _lt('Image Height', { scope: 'document.model.Attachment.fields' }),
  })
  ImageHeight?: number;

  /**
   * Persisted image format when the payload is an image.
   */
  @Field({
    type: 'varchar',
    size: 32,
    index: true,
    string: _lt('Image Format', { scope: 'document.model.Attachment.fields' }),
  })
  ImageFormat?: string;

  /**
   * Owner model that currently holds the attachment. Empty after Finalize until Bind.
   */
  @Field({
    type: 'varchar',
    size: 120,
    index: true,
    uniqueIndex: 'uidx_document_attachment_owner_field',
    string: _lt('Owner Model', { scope: 'document.model.Attachment.fields' }),
  })
  OwnerModel?: string;

  /**
   * Owner record that currently holds the attachment. Empty after Finalize until Bind.
   */
  @Field({
    type: 'Reference',
    modelField: 'OwnerModel',
    size: 20,
    index: true,
    uniqueIndex: 'uidx_document_attachment_owner_field',
    string: _lt('Owner Record', { scope: 'document.model.Attachment.fields' }),
  })
  OwnerRecordId?: string;

  /**
   * Owner field that currently exposes the attachment. Empty after Finalize until Bind.
   */
  @Field({
    type: 'varchar',
    size: 120,
    index: true,
    uniqueIndex: 'uidx_document_attachment_owner_field',
    string: _lt('Field Name', { scope: 'document.model.Attachment.fields' }),
  })
  FieldName?: string;

  /**
   * Caller-visible file name presented in download descriptors.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display File Name', { scope: 'document.model.Attachment.fields' }),
  })
  DisplayFileName?: string;

  /**
   * Preferred disposition used when the attachment is downloaded.
   */
  @Field({
    type: 'selection',
    selection: [
      { value: 'inline', label: _lt('Inline', { scope: 'document.model.Attachment.fields' }) },
      { value: 'attachment', label: _lt('Attachment', { scope: 'document.model.Attachment.fields' }) },
    ],
    size: 20,
    notNull: true,
    default: () => 'attachment',
    string: _lt('Download Disposition', { scope: 'document.model.Attachment.fields' }),
  })
  DownloadDisposition: DownloadDisposition;

  /**
   * Timestamp captured when the attachment is unbound from an owner field.
   */
  @Field({
    type: 'datetime',
    index: true,
    string: _lt('Unbound At', { scope: 'document.model.Attachment.fields' }),
  })
  UnboundAt?: Date;

  /**
   * Last successful bind mutation id for replay.
   */
  @Field({
    type: 'varchar',
    size: 64,
    uniqueIndex: 'uidx_document_attachment_bind_mutation',
    string: _lt('Bind Mutation Id', { scope: 'document.model.Attachment.fields' }),
  })
  BindMutationId?: string;

  /**
   * Last successful unbind mutation id for replay.
   */
  @Field({
    type: 'varchar',
    size: 64,
    uniqueIndex: 'uidx_document_attachment_unbind_mutation',
    string: _lt('Unbind Mutation Id', { scope: 'document.model.Attachment.fields' }),
  })
  UnbindMutationId?: string;

  /**
   * Provider-specific metadata retained alongside the payload, including cleanup retry state.
   */
  @Field({
    type: 'jsonobject',
    string: _lt('Metadata', { scope: 'document.model.Attachment.fields' }),
  })
  MetadataJson?: Record<string, unknown>;

  /**
   * Company that owns the attachment.
   */
  @Field<Company>({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    size: 20,
    notNull: true,
    index: 'idx_document_attachment_checksum_size_company',
    uniqueIndex: 'uidx_document_attachment_owner_field',
    string: _lt('Company', { scope: 'document.model.Attachment.fields' }),
  })
  CompanyId: string;

  // -----------------------------------------------------------------------
  // Public API
  // -----------------------------------------------------------------------

  /** Prepares an upload session and returns a client upload target. */
  public static async PrepareUpload(req: PrepareUploadReq): Promise<PrepareUploadResp> {
    return withDocumentStorageWorkflow(() => prepareUpload(req));
  }

  /** Finalizes a prepared upload session into an unattached attachment. */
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

  /** Binds an unattached or cloned attachment to an owner field with mutation replay. */
  public static async Bind(req: BindReq): Promise<BindResp> {
    return withDocumentStorageWorkflow(() => bindAttachment(req));
  }

  /** Clears owner fields and marks the attachment unbound. */
  public static async Unbind(req: UnbindReq): Promise<UnbindResp> {
    return withDocumentStorageWorkflow(() => unbindAttachment(req));
  }

  /**
   * Unbinds attachments after the owner row delete is already authorized.
   * Not a public interactive RPC.
   */
  static async UnbindAllForOwnerDelete(req: {
    OwnerModel: string;
    OwnerRecordIds: string[];
    FieldNames: string[];
  }): Promise<void> {
    return withDocumentStorageWorkflow(() => unbindAllForOwnerDelete(req));
  }

  /** Resolves descriptors for a batch of attached attachments. */
  public static async BatchDescribe(req: BatchDescribeReq): Promise<BatchDescribeResp> {
    return withDocumentStorageWorkflow(() => batchDescribeAttachments(req));
  }

  /** Resolves download semantics and a payload read ticket for an attached attachment. */
  public static async ResolveDownloadContent(req: ResolveDownloadContentReq): Promise<ResolveDownloadContentResp> {
    return withDocumentStorageWorkflow(() => resolveDownloadContent(req));
  }

  /**
   * Worker routing target for unbound attachment GC.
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

const { _t } = createTranslate('document');

function getUploadSessionModel(): typeof UploadSession {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('./upload_session').default as typeof UploadSession;
}

function getStoredContentModel(): typeof StoredContent {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('./stored_content').default as typeof StoredContent;
}

function requireLoadedRef(value: unknown, notFoundMessage: string, metadata: Record<string, unknown>): string {
  const id = normalizeRefId(value as any);
  if (id) return id;
  throwDocumentError(DocumentErrCode.NOT_FOUND, notFoundMessage, GrpcCode.NotFound, metadata);
}

function isCleanupDeleted(record: Attachment): boolean {
  const metadata = asRecord((record as { MetadataJson?: unknown }).MetadataJson);
  const cleanup = asRecord(metadata?.cleanup);
  return normalizeOptionalString(cleanup?.state)?.toLowerCase() === 'deleted';
}

function attachedOwnerRecordId(record: Attachment): string | undefined {
  return normalizeOptionalString(record.OwnerRecordId);
}

const MUTATION_REPLAY_LIMIT = 32;

type MutationReplayAction = 'bind' | 'unbind';

type MutationReplayEntry = {
  mutationId: string;
  action: MutationReplayAction;
  attachmentId: string;
  ownerModel?: string;
  ownerRecordId?: string;
  fieldName?: string;
  unboundAt?: string;
};

function readMutationReplay(metadata: unknown): MutationReplayEntry[] {
  const record = asRecord(metadata);
  const raw = record?.mutationReplay;
  if (!Array.isArray(raw)) return [];
  const entries: MutationReplayEntry[] = [];
  for (const item of raw) {
    const row = asRecord(item);
    const mutationId = normalizeOptionalString(row?.mutationId);
    const action = normalizeOptionalString(row?.action);
    const attachmentId = normalizeOptionalString(row?.attachmentId);
    if (!mutationId || (action !== 'bind' && action !== 'unbind') || !attachmentId) continue;
    entries.push({
      mutationId,
      action,
      attachmentId,
      ownerModel: normalizeOptionalString(row?.ownerModel),
      ownerRecordId: normalizeOptionalString(row?.ownerRecordId),
      fieldName: normalizeOptionalString(row?.fieldName),
      unboundAt: normalizeOptionalString(row?.unboundAt),
    });
  }
  return entries;
}

function findMutationReplay(metadata: unknown, action: MutationReplayAction, mutationId: string): MutationReplayEntry | undefined {
  return readMutationReplay(metadata).find(entry => entry.action === action && entry.mutationId === mutationId);
}

function writeMutationReplay(metadata: unknown, entry: MutationReplayEntry): Record<string, unknown> {
  const current = asRecord(metadata) ?? {};
  const next = readMutationReplay(current).filter(item => !(item.action === entry.action && item.mutationId === entry.mutationId));
  next.push(entry);
  return {
    ...current,
    mutationReplay: next.slice(-MUTATION_REPLAY_LIMIT),
  };
}

async function persistMutationReplay(attachment: Attachment, entry: MutationReplayEntry): Promise<Attachment> {
  const attachmentId = requireText(attachment.Id, 'attachmentId');
  await Attachment.UpdateById(
    attachmentId,
    { MetadataJson: writeMutationReplay(attachment.MetadataJson, entry) },
    ['Id', 'MetadataJson'] as const
  );
  return mustLoadAttachment(attachmentId);
}

async function findUploadSessionByBusinessRequestId(
  businessRequestId: string,
  companyId: string,
  issuerUserId: string
): Promise<UploadSession | null> {
  const UploadSessionModel = getUploadSessionModel();
  const rows = await UploadSessionModel.Search(
    {
      And: [
        ['BusinessRequestId', '=', businessRequestId],
        ['CompanyId', '=', companyId],
        ['IssuerUserId', '=', issuerUserId],
      ],
    },
    { limit: 1, fields: UPLOAD_SESSION_LOAD_FIELDS }
  );
  return (rows[0] as UploadSession | undefined) ?? null;
}

async function mustLoadUploadSession(uploadId: string): Promise<UploadSession> {
  const UploadSessionModel = getUploadSessionModel();
  return mustLoadOne<UploadSession>(
    (cond, opts) =>
      UploadSessionModel.Search(
        cond as QueryCondition<UploadSession>,
        opts as SearchOptions<UploadSession> | undefined
      ) as Promise<UploadSession[]>,
    ['Id', '=', uploadId],
    _t('Upload session not found', { scope: 'service/models/attachment' }),
    { uploadId },
    UPLOAD_SESSION_LOAD_FIELDS
  );
}

async function assertUploadSessionOwnerWriteAuthorization(
  session: UploadSession,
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

async function markUploadSessionExpired(uploadId: string, session: UploadSession): Promise<void> {
  if (session.Status === 'expired') return;
  const UploadSessionModel = getUploadSessionModel();
  await UploadSessionModel.UpdateById(uploadId, { Status: 'expired' }, ['Id'] as const);
}

async function resolveStoredContentIdForFinalize(uploadedPayloadRef: UploadedPayloadRef | undefined, uploadId: string, companyId: string): Promise<string> {
  if (!uploadedPayloadRef) {
    throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('Upload session is missing uploaded payload reference', { scope: 'service/models/attachment' }),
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
      _t('Stored content company does not match upload session company', { scope: 'service/models/attachment' }),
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

async function mustLoadAttachment(attachmentId: string): Promise<Attachment> {
  return mustLoadOne<Attachment>(
    (cond, opts) =>
      Attachment.Search(
        cond as QueryCondition<Attachment>,
        opts as SearchOptions<Attachment> | undefined
      ) as Promise<Attachment[]>,
    ['Id', '=', attachmentId],
    _t('Attachment not found', { scope: 'service/models/attachment' }),
    { attachmentId },
    ATTACHMENT_LOAD_FIELDS
  );
}

async function mustLoadActiveAttachment(attachmentId: string, companyId: string): Promise<Attachment> {
  const rows = await Attachment.Search(
    {
      And: [
        ['Id', '=', attachmentId],
        ['CompanyId', '=', companyId],
      ],
    },
    { limit: 1, fields: ATTACHMENT_LOAD_FIELDS }
  );

  const record = rows[0] as Attachment | undefined;
  if (!record || isCleanupDeleted(record)) {
    throwDocumentError(
      DocumentErrCode.NOT_FOUND,
      _t('Active attachment not found in company scope', { scope: 'service/models/attachment' }),
      GrpcCode.NotFound,
      {
        attachmentId,
        companyId,
      }
    );
  }

  return record;
}

async function mustLoadActiveStoredContentById(storedContentId: string): Promise<StoredContent> {
  const StoredContentModel = getStoredContentModel();
  const rows = await StoredContentModel.Search(
    {
      And: [['Id', '=', storedContentId]],
    },
    { limit: 1, fields: STORED_CONTENT_LOAD_FIELDS }
  );

  const record = rows[0] as StoredContent | undefined;
  if (!record) {
    throwDocumentError(
      DocumentErrCode.NOT_FOUND,
      _t('Active stored content not found', { scope: 'service/models/attachment' }),
      GrpcCode.NotFound,
      { storedContentId }
    );
  }
  return record;
}

async function findAttachedOnOwnerField(
  ownerModel: string,
  ownerRecordId: string,
  fieldName: string,
  companyId: string
): Promise<Attachment | null> {
  const rows = await Attachment.Search(
    {
      And: [
        ['OwnerModel', '=', ownerModel],
        ['OwnerRecordId', '=', ownerRecordId],
        ['FieldName', '=', fieldName],
        ['CompanyId', '=', companyId],
      ],
    },
    { limit: 1, fields: ATTACHMENT_LOAD_FIELDS }
  );
  return (rows[0] as Attachment) ?? null;
}

async function findByBindMutationId(mutationId: string): Promise<Attachment | null> {
  const rows = await Attachment.Search(
    { And: [['BindMutationId', '=', mutationId]] },
    { limit: 1, fields: ATTACHMENT_LOAD_FIELDS }
  );
  return (rows[0] as Attachment | undefined) ?? null;
}

async function findByUnbindMutationId(mutationId: string): Promise<Attachment | null> {
  const rows = await Attachment.Search(
    { And: [['UnbindMutationId', '=', mutationId]] },
    { limit: 1, fields: ATTACHMENT_LOAD_FIELDS }
  );
  return (rows[0] as Attachment | undefined) ?? null;
}

async function patchAttachmentPresentation(
  attachment: Attachment,
  displayFileName: string | undefined,
  downloadDisposition: DownloadDisposition
): Promise<Attachment> {
  const attachmentId = requireText(attachment.Id, 'attachmentId');
  const currentDisplayFileName = normalizeOptionalString(attachment.DisplayFileName);
  const currentDisposition = assertDownloadDisposition(attachment.DownloadDisposition);

  if (currentDisplayFileName === displayFileName && currentDisposition === downloadDisposition) {
    return attachment;
  }

  await Attachment.UpdateById(
    attachmentId,
    {
      DisplayFileName: displayFileName,
      DownloadDisposition: downloadDisposition,
    },
    ['Id', 'DisplayFileName', 'DownloadDisposition'] as const
  );

  return mustLoadAttachment(attachmentId);
}

async function cloneAttachmentForBind(source: Attachment): Promise<Attachment> {
  const storedContentId = requireLoadedRef(
    source.StoredContentId,
    _t('Active stored content not found', { scope: 'service/models/attachment' }),
    { attachmentId: source.Id }
  );
  const created = (await Attachment.Create(
    {
      StoredContentId: storedContentId,
      SizeBytes: source.SizeBytes,
      MimeType: source.MimeType,
      ChecksumSha256: source.ChecksumSha256,
      ImageWidth: source.ImageWidth,
      ImageHeight: source.ImageHeight,
      ImageFormat: source.ImageFormat,
      DownloadDisposition: source.DownloadDisposition ?? 'attachment',
      DisplayFileName: source.DisplayFileName,
      CompanyId: requireText(source.CompanyId, 'companyId'),
    },
    ['Id', 'StoredContentId', 'SizeBytes', 'MimeType', 'ChecksumSha256'] as const
  )) as Attachment;
  return mustLoadAttachment(requireText(created.Id, 'attachmentId'));
}

function bindRespFromAttachment(attachment: Attachment): BindResp {
  return {
    AttachmentId: requireText(attachment.Id, 'AttachmentId'),
    Descriptor: buildDescriptor(attachment),
  };
}

function unbindRespFromAttachment(attachment: Attachment, unboundAtISO?: string): UnbindResp {
  const unboundAt = toDate(unboundAtISO) ?? toDate(attachment.UnboundAt) ?? new Date();
  return {
    AttachmentId: requireText(attachment.Id, 'AttachmentId'),
    GcEligibleAfter: unboundAt.toISOString(),
  };
}

async function prepareUpload(req: PrepareUploadReq): Promise<PrepareUploadResp> {
  const normalized = assertPrepareUploadReq(req);
  const companyId = requireCompanyId(Attachment.companyId, 'prepare');
  const issuerUserId = requireUserId(Attachment.userId);

  await assertOwnerWriteAuthorization({
    stage: 'prepare',
    ownerModel: normalized.ownerModel,
    ownerRecordId: normalized.ownerRecordId,
    fieldName: normalized.fieldName,
    operation: normalized.operation,
    companyId,
    companyIds: Attachment.companyIds,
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
  assertFinalizeIdentity(session, Attachment.userId, Attachment.companyId, Attachment.companyIds);

  if (session.BusinessRequestId !== businessRequestId) {
    throwDocumentError(
      DocumentErrCode.IDEMPOTENCY_KEY_REUSED,
      _t('FinalizeUpload businessRequestId does not match the existing upload session', {
        scope: 'service/models/attachment',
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
    companyIds: Attachment.companyIds,
    userId: requireText(session.IssuerUserId, 'issuerUserId'),
  });

  return finalizeUploadInternal(uploadId);
}

async function authorizeUploadPut(req: AuthorizeUploadPutReq): Promise<AuthorizeUploadPutResp> {
  const normalized = assertAuthorizeUploadPutReq(req);
  const principal = principalFromRuntime(
    {
      userId: Attachment.userId,
      companyId: Attachment.companyId,
      companyIds: Attachment.companyIds,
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
      _t('upload body exceeds maxUploadBytes', { scope: 'service/models/attachment' }),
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
      _t('content type is not allowed', { scope: 'service/models/attachment' }),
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
      _t('checksum mismatch', { scope: 'service/models/attachment' }),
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
      userId: Attachment.userId,
      companyId: Attachment.companyId,
      companyIds: Attachment.companyIds,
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
      UploadSessionStatus: 'uploaded',
    };
  }

  if (session.Status !== 'prepared') {
    throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('Upload session must be prepared before commit', { scope: 'service/models/attachment' }),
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
      _t('upload body exceeds maxUploadBytes', { scope: 'service/models/attachment' }),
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
      _t('content type is not allowed', { scope: 'service/models/attachment' }),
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
      _t('checksum mismatch', { scope: 'service/models/attachment' }),
      GrpcCode.FailedPrecondition,
      { uploadId: normalized.uploadId }
    );
  }

  const UploadSessionModel = getUploadSessionModel();
  await UploadSessionModel.UpdateById(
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
    UploadSessionStatus: 'uploaded',
  };
}

async function runGarbageCollection(nowISO?: string): Promise<Record<string, unknown>> {
  const now = parseISODate(nowISO);
  const nowAt = now.toISOString();

  const UploadSessionModel = getUploadSessionModel();
  const uploadSession = await UploadSessionModel.garbageCollectExpired(nowAt);
  const attachments = await garbageCollectUnboundAttachments(Attachment, nowAt);
  const storedContents = await garbageCollectOrphanStoredContents(nowAt);

  return {
    now: nowAt,
    uploadSession,
    attachments,
    storedContents,
  };
}

async function createUploadSessionInternal(req: PrepareUploadReq): Promise<string> {
  const normalized = assertPrepareUploadReq(req);
  const companyId = requireCompanyId(Attachment.companyId, 'prepare');
  const issuerUserId = requireUserId(Attachment.userId);

  const now = Date.now();
  const expiresAt = new Date(now + DEFAULT_UPLOAD_SESSION_TTL_SECONDS * 1000);

  const UploadSessionModel = getUploadSessionModel();
  const created = await UploadSessionModel.Create(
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
  assertFinalizeIdentity(session, Attachment.userId, Attachment.companyId, Attachment.companyIds);

  if (session.Status === 'finalized') {
    const finalizedAttachmentId = requireText(normalizeRefId(session.AttachmentId as any), 'attachmentId');
    const finalizedAttachment = await mustLoadAttachment(finalizedAttachmentId);
    return buildFinalizeResp(finalizedAttachment);
  }

  if (session.Status === 'expired' || isSessionExpired(session)) {
    await markUploadSessionExpired(normalizedUploadId, session);
    throwUploadSessionExpired(normalizedUploadId);
  }

  if (session.Status !== 'uploaded') {
    throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('Upload session must be uploaded before finalize', { scope: 'service/models/attachment' }),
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

  const UploadSessionModel = getUploadSessionModel();
  const claimed = await UploadSessionModel.Update(
    { And: [['Id', '=', normalizedUploadId], ['Status', '=', 'uploaded']] },
    { Status: 'finalized' },
    ['Id', 'Status', 'AttachmentId'] as const
  );
  if (!Array.isArray(claimed) || claimed.length === 0) {
    const current = await mustLoadUploadSession(normalizedUploadId);
    if (current.Status === 'finalized') {
      const finalizedAttachmentId = normalizeOptionalString(normalizeRefId(current.AttachmentId as any));
      if (finalizedAttachmentId) {
        return buildFinalizeResp(await mustLoadAttachment(finalizedAttachmentId));
      }
      throwDocumentError(
        DocumentErrCode.FAILED_PRECONDITION,
        _t('Upload session finalize is still in progress', { scope: 'service/models/attachment' }),
        GrpcCode.FailedPrecondition,
        { uploadId: normalizedUploadId, status: String(current.Status || '') }
      );
    }
    throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('Upload session must be uploaded before finalize', { scope: 'service/models/attachment' }),
      GrpcCode.FailedPrecondition,
      { uploadId: normalizedUploadId, status: String(current.Status || '') }
    );
  }

  try {
    const created = (await Attachment.Create(
      {
        StoredContentId: storedContentId,
        SizeBytes: sizeBytes,
        MimeType: mimeType,
        ChecksumSha256: checksumSha256,
        DownloadDisposition: 'attachment',
        DisplayFileName: normalizeOptionalString(session.ProposedFileName),
        CompanyId: companyId,
      },
      ['Id', 'StoredContentId', 'SizeBytes', 'MimeType', 'ChecksumSha256', 'ImageWidth', 'ImageHeight', 'ImageFormat'] as const
    )) as Attachment;

    const attachmentId = requireText((created as { Id?: unknown } | null | undefined)?.Id, 'attachmentId');
    await UploadSessionModel.UpdateById(
      normalizedUploadId,
      { AttachmentId: attachmentId },
      ['Id', 'AttachmentId'] as const
    );

    return buildFinalizeResp(created as Attachment);
  } catch (err) {
    await UploadSessionModel.UpdateById(
      normalizedUploadId,
      { Status: 'uploaded', AttachmentId: null },
      ['Id', 'Status', 'AttachmentId'] as const
    );
    throw err;
  }
}

async function bindAttachment(req: BindReq): Promise<BindResp> {
  const normalized = assertBindReq(req);
  const companyId = requireCompanyId(Attachment.companyId, 'bind');
  const userId = requireUserId(Attachment.userId);

  await assertOwnerWriteAuthorization({
    stage: 'bind',
    ownerModel: normalized.ownerModel,
    ownerRecordId: normalized.ownerRecordId,
    fieldName: normalized.fieldName,
    operation: 'update',
    companyId,
    companyIds: Attachment.companyIds,
    userId,
  });

  const replay = await findBindReplay(normalized.mutationId, normalized.attachmentId, companyId);
  if (replay) {
    assertBindReplayOwner(replay, normalized);
    return bindRespFromAttachment(replay.attachment);
  }

  let attachment = await mustLoadActiveAttachment(normalized.attachmentId, companyId);
  validateAttachmentFieldLimits(normalized.ownerModel, normalized.fieldName, attachment);
  const sourceAttachmentId = requireText(attachment.Id, 'attachmentId');

  const currentOwnerRecordId = attachedOwnerRecordId(attachment);
  if (
    currentOwnerRecordId &&
    (currentOwnerRecordId !== normalized.ownerRecordId ||
      requireText(attachment.OwnerModel, 'ownerModel') !== normalized.ownerModel ||
      requireText(attachment.FieldName, 'fieldName') !== normalized.fieldName)
  ) {
    attachment = await cloneAttachmentForBind(attachment);
  }

  const existing = await findAttachedOnOwnerField(normalized.ownerModel, normalized.ownerRecordId, normalized.fieldName, companyId);
  if (existing && requireText(existing.Id, 'attachmentId') === requireText(attachment.Id, 'attachmentId')) {
    const patched = await patchAttachmentPresentation(existing, normalized.displayFileName, normalized.downloadDisposition);
    const bound = await persistMutationReplay(
      await mustLoadAttachment(requireText(patched.Id, 'attachmentId')),
      {
        mutationId: normalized.mutationId,
        action: 'bind',
        attachmentId: requireText(patched.Id, 'attachmentId'),
        ownerModel: normalized.ownerModel,
        ownerRecordId: normalized.ownerRecordId,
        fieldName: normalized.fieldName,
      }
    );
    await Attachment.UpdateById(
      requireText(bound.Id, 'attachmentId'),
      { BindMutationId: normalized.mutationId },
      ['Id', 'BindMutationId'] as const
    );
    if (sourceAttachmentId !== requireText(bound.Id, 'attachmentId')) {
      await persistMutationReplay(await mustLoadAttachment(sourceAttachmentId), {
        mutationId: normalized.mutationId,
        action: 'bind',
        attachmentId: requireText(bound.Id, 'attachmentId'),
        ownerModel: normalized.ownerModel,
        ownerRecordId: normalized.ownerRecordId,
        fieldName: normalized.fieldName,
      });
    }
    return bindRespFromAttachment(await mustLoadAttachment(requireText(bound.Id, 'attachmentId')));
  }

  const previous = existing
    ? {
        id: requireText(existing.Id, 'attachmentId'),
        ownerModel: normalizeOptionalString(existing.OwnerModel),
        ownerRecordId: attachedOwnerRecordId(existing),
        fieldName: normalizeOptionalString(existing.FieldName),
        displayFileName: existing.DisplayFileName,
        downloadDisposition: existing.DownloadDisposition,
      }
    : null;

  if (existing) {
    await Attachment.UpdateById(
      requireText(existing.Id, 'attachmentId'),
      {
        OwnerModel: null,
        OwnerRecordId: null,
        FieldName: null,
        UnboundAt: new Date(),
      },
      ['Id', 'OwnerModel', 'OwnerRecordId', 'FieldName', 'UnboundAt'] as const
    );
  }

  try {
    await Attachment.UpdateById(
      requireText(attachment.Id, 'attachmentId'),
      {
        OwnerModel: normalized.ownerModel,
        OwnerRecordId: normalized.ownerRecordId,
        FieldName: normalized.fieldName,
        DisplayFileName: normalized.displayFileName ?? attachment.DisplayFileName,
        DownloadDisposition: normalized.downloadDisposition,
        UnboundAt: null,
        BindMutationId: normalized.mutationId,
      },
      ['Id', 'OwnerModel', 'OwnerRecordId', 'FieldName', 'DisplayFileName', 'DownloadDisposition', 'UnboundAt', 'BindMutationId'] as const
    );
  } catch (err) {
    if (previous?.ownerModel && previous.ownerRecordId && previous.fieldName) {
      await Attachment.UpdateById(
        previous.id,
        {
          OwnerModel: previous.ownerModel,
          OwnerRecordId: previous.ownerRecordId,
          FieldName: previous.fieldName,
          DisplayFileName: previous.displayFileName,
          DownloadDisposition: previous.downloadDisposition,
          UnboundAt: null,
        },
        ['Id', 'OwnerModel', 'OwnerRecordId', 'FieldName', 'DisplayFileName', 'DownloadDisposition', 'UnboundAt'] as const
      );
    }
    throw err;
  }

  const boundId = requireText(attachment.Id, 'attachmentId');
  await persistMutationReplay(await mustLoadAttachment(boundId), {
    mutationId: normalized.mutationId,
    action: 'bind',
    attachmentId: boundId,
    ownerModel: normalized.ownerModel,
    ownerRecordId: normalized.ownerRecordId,
    fieldName: normalized.fieldName,
  });
  if (sourceAttachmentId !== boundId) {
    await persistMutationReplay(await mustLoadAttachment(sourceAttachmentId), {
      mutationId: normalized.mutationId,
      action: 'bind',
      attachmentId: boundId,
      ownerModel: normalized.ownerModel,
      ownerRecordId: normalized.ownerRecordId,
      fieldName: normalized.fieldName,
    });
  }

  return bindRespFromAttachment(await mustLoadAttachment(boundId));
}

async function findBindReplay(
  mutationId: string,
  requestAttachmentId: string,
  companyId: string
): Promise<{ attachment: Attachment } | null> {
  const replay = await findByBindMutationId(mutationId);
  if (replay) {
    if (requireText(replay.CompanyId, 'companyId') !== companyId) {
      throwDocumentError(
        DocumentErrCode.FAILED_PRECONDITION,
        _t('bind mutationId belongs to a different company', { scope: 'service/models/attachment' }),
        GrpcCode.FailedPrecondition,
        { mutationId }
      );
    }
    return { attachment: replay };
  }

  const requested = await tryLoadAttachment(requestAttachmentId, companyId);
  const history = requested ? findMutationReplay(requested.MetadataJson, 'bind', mutationId) : undefined;
  if (!history) return null;
  return { attachment: await mustLoadAttachment(history.attachmentId) };
}

function assertBindReplayOwner(
  replay: { attachment: Attachment },
  normalized: { ownerModel: string; ownerRecordId: string; fieldName: string; mutationId: string }
): void {
  const history = findMutationReplay(replay.attachment.MetadataJson, 'bind', normalized.mutationId);
  const ownerModel = history?.ownerModel ?? normalizeOptionalString(replay.attachment.OwnerModel);
  const ownerRecordId = history?.ownerRecordId ?? attachedOwnerRecordId(replay.attachment);
  const fieldName = history?.fieldName ?? normalizeOptionalString(replay.attachment.FieldName);
  if (ownerModel !== normalized.ownerModel || ownerRecordId !== normalized.ownerRecordId || fieldName !== normalized.fieldName) {
    throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('bind mutationId belongs to a different owner field', { scope: 'service/models/attachment' }),
      GrpcCode.FailedPrecondition,
      { mutationId: normalized.mutationId }
    );
  }
}

function isDocumentNotFound(err: unknown): boolean {
  return err instanceof ChoysumError && err.code === DocumentErrCode.NOT_FOUND;
}

async function tryLoadAttachment(attachmentId: string, companyId: string): Promise<Attachment | null> {
  try {
    return await mustLoadActiveAttachment(attachmentId, companyId);
  } catch (err) {
    if (isDocumentNotFound(err)) return null;
    throw err;
  }
}

async function unbindAttachment(req: UnbindReq, options?: { skipOwnerWrite?: boolean }): Promise<UnbindResp> {
  const normalized = assertUnbindReq(req);
  const companyId = requireCompanyId(Attachment.companyId, 'unbind');
  const userId = requireUserId(Attachment.userId);
  const skipOwnerWrite = Boolean(options?.skipOwnerWrite);

  const replay = await findUnbindReplay(normalized.mutationId, normalized.attachmentId, companyId);
  if (replay) {
    if (requireText(replay.attachment.Id, 'attachmentId') !== normalized.attachmentId) {
      throwDocumentError(
        DocumentErrCode.FAILED_PRECONDITION,
        _t('unbind mutationId belongs to a different attachment', { scope: 'service/models/attachment' }),
        GrpcCode.FailedPrecondition,
        {
          mutationId: normalized.mutationId,
          attachmentId: normalized.attachmentId,
          replayAttachmentId: replay.attachment.Id,
        }
      );
    }
    if (!skipOwnerWrite) {
      const ownerModel = replay.ownerModel;
      const ownerRecordId = replay.ownerRecordId;
      const fieldName = replay.fieldName;
      if (!ownerModel || !ownerRecordId || !fieldName) {
        throwDocumentError(
          DocumentErrCode.FAILED_PRECONDITION,
          _t('unbind replay is missing original owner fields', { scope: 'service/models/attachment' }),
          GrpcCode.FailedPrecondition,
          { mutationId: normalized.mutationId, attachmentId: normalized.attachmentId }
        );
      }
      await assertOwnerWriteAuthorization({
        stage: 'unbind',
        ownerModel,
        ownerRecordId,
        fieldName,
        operation: 'update',
        companyId,
        companyIds: Attachment.companyIds,
        userId,
      });
    }
    return unbindRespFromAttachment(replay.attachment, replay.unboundAt);
  }

  const attachment = await tryLoadAttachment(normalized.attachmentId, companyId);
  if (!attachment) {
    throwDocumentError(
      DocumentErrCode.NOT_FOUND,
      _t('Attachment not found', { scope: 'service/models/attachment' }),
      GrpcCode.NotFound,
      { attachmentId: normalized.attachmentId, companyId }
    );
  }

  const ownerModel = normalizeOptionalString(attachment.OwnerModel);
  const ownerRecordId = attachedOwnerRecordId(attachment);
  const fieldName = normalizeOptionalString(attachment.FieldName);
  if (!skipOwnerWrite && ownerModel && ownerRecordId && fieldName) {
    await assertOwnerWriteAuthorization({
      stage: 'unbind',
      ownerModel,
      ownerRecordId,
      fieldName,
      operation: 'update',
      companyId,
      companyIds: Attachment.companyIds,
      userId,
    });
  }

  const unboundAt = ownerRecordId ? new Date() : (toDate(attachment.UnboundAt) ?? new Date());
  await Attachment.UpdateById(
    normalized.attachmentId,
    {
      OwnerModel: null,
      OwnerRecordId: null,
      FieldName: null,
      UnboundAt: unboundAt,
      UnbindMutationId: normalized.mutationId,
    },
    ['Id', 'OwnerModel', 'OwnerRecordId', 'FieldName', 'UnboundAt', 'UnbindMutationId'] as const
  );
  await persistMutationReplay(await mustLoadAttachment(normalized.attachmentId), {
    mutationId: normalized.mutationId,
    action: 'unbind',
    attachmentId: normalized.attachmentId,
    ownerModel,
    ownerRecordId,
    fieldName,
    unboundAt: unboundAt.toISOString(),
  });

  return unbindRespFromAttachment(await mustLoadAttachment(normalized.attachmentId));
}

async function findUnbindReplay(
  mutationId: string,
  requestAttachmentId: string,
  companyId: string
): Promise<{
  attachment: Attachment;
  ownerModel?: string;
  ownerRecordId?: string;
  fieldName?: string;
  unboundAt?: string;
} | null> {
  const replay = await findByUnbindMutationId(mutationId);
  const attachment = replay ?? (await tryLoadAttachment(requestAttachmentId, companyId));
  if (!attachment) return null;
  if (requireText(attachment.CompanyId, 'companyId') !== companyId) return null;

  const history = findMutationReplay(attachment.MetadataJson, 'unbind', mutationId);
  if (!replay && !history) return null;
  if (replay && requireText(replay.Id, 'attachmentId') !== requestAttachmentId && !history) {
    return {
      attachment: replay,
      ownerModel: normalizeOptionalString(replay.OwnerModel),
      ownerRecordId: attachedOwnerRecordId(replay),
      fieldName: normalizeOptionalString(replay.FieldName),
      unboundAt: toDate(replay.UnboundAt)?.toISOString(),
    };
  }
  return {
    attachment: replay ?? attachment,
    ownerModel: history?.ownerModel,
    ownerRecordId: history?.ownerRecordId,
    fieldName: history?.fieldName,
    unboundAt: history?.unboundAt ?? toDate((replay ?? attachment).UnboundAt)?.toISOString(),
  };
}

async function unbindAllForOwnerDelete(req: {
  OwnerModel: string;
  OwnerRecordIds: string[];
  FieldNames: string[];
}): Promise<void> {
  const ownerModel = requireText(req?.OwnerModel, 'OwnerModel');
  const ownerRecordIds = (req?.OwnerRecordIds || []).map(id => String(id || '').trim()).filter(Boolean);
  const fieldNames = (req?.FieldNames || []).map(name => String(name || '').trim()).filter(Boolean);
  if (!ownerRecordIds.length || !fieldNames.length) return;

  const companyId = requireCompanyId(Attachment.companyId, 'unbind');
  const rows = await Attachment.Search(
    {
      And: [
        ['OwnerModel', '=', ownerModel],
        ['OwnerRecordId', 'in', ownerRecordIds],
        ['FieldName', 'in', fieldNames],
        ['CompanyId', '=', companyId],
      ],
    },
    { fields: ['Id'], limit: Math.max(1, ownerRecordIds.length * fieldNames.length) }
  );

  for (const row of rows) {
    const attachmentId = normalizeOptionalString((row as { Id?: unknown })?.Id);
    if (!attachmentId) continue;
    await unbindAttachment(
      {
        AttachmentId: attachmentId,
        MutationId: String(
          (globalThis as any).$choysum?.xid?.New?.() || `owner-deleted.${attachmentId}.${Date.now()}.${Math.random().toString(16).slice(2)}`
        ),
        Reason: 'owner_deleted',
      },
      { skipOwnerWrite: true }
    );
  }
}

function collectAttachmentsForDescribe(rows: unknown[]): Map<string, Attachment> {
  const byId = new Map<string, Attachment>();
  for (const row of rows) {
    const attachmentId = normalizeOptionalString((row as { Id?: unknown })?.Id);
    if (!attachmentId) continue;
    byId.set(attachmentId, row as Attachment);
  }
  return byId;
}

async function batchDescribeAttachments(req: BatchDescribeReq): Promise<BatchDescribeResp> {
  const normalized = assertBatchDescribeReq(req);
  if (normalized.attachmentIds.length === 0) {
    return { Items: [] };
  }

  const userId = requireUserId(Attachment.userId);
  const companyId = requireCompanyId(Attachment.companyId, 'descriptor');

  const rows = await Attachment.Search(
    {
      And: [
        ['Id', 'in', normalized.attachmentIds],
        ['CompanyId', '=', companyId],
      ],
    },
    { limit: normalized.attachmentIds.length, fields: ATTACHMENT_LOAD_FIELDS }
  );

  const byId = collectAttachmentsForDescribe(rows);
  const itemPromises = normalized.attachmentIds.map(async attachmentId => {
    const attachment = byId.get(attachmentId);
    if (!attachment || isCleanupDeleted(attachment)) return null;
    const ownerModel = normalizeOptionalString(attachment.OwnerModel);
    const ownerRecordId = attachedOwnerRecordId(attachment);
    const fieldName = normalizeOptionalString(attachment.FieldName);
    if (!ownerModel || !ownerRecordId || !fieldName) return null;

    await assertOwnerReadAuthorization({
      stage: 'descriptor',
      ownerModel,
      ownerRecordId,
      fieldName,
      companyId,
      companyIds: Attachment.companyIds,
      userId,
    });

    const descriptor = buildDescriptor(attachment);
    const displayName = normalizeOptionalString(attachment.DisplayFileName) ?? descriptor.FileName;
    const isImage = descriptor.MimeType.toLowerCase().startsWith('image/');

    return {
      AttachmentId: attachmentId,
      Descriptor: descriptor,
      DisplayName: displayName,
      PreviewUrl: isImage ? descriptor.DownloadUrl : undefined,
      OwnerModel: ownerModel,
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
    };
  });

  const resolvedItems = await Promise.all(itemPromises);
  const items: BatchDescribeResp['Items'] = resolvedItems.filter((item): item is NonNullable<typeof item> => item !== null);
  return { Items: items };
}

async function resolveDownloadContent(req: ResolveDownloadContentReq): Promise<ResolveDownloadContentResp> {
  const normalized = assertResolveDownloadContentReq(req);
  const principal = principalFromRuntime(
    {
      userId: Attachment.userId,
      companyId: Attachment.companyId,
      companyIds: Attachment.companyIds,
    },
    'resolve_download_content'
  );

  const attachment = await mustLoadActiveAttachment(normalized.attachmentId, principal.activeCompanyId);
  const attachmentCompanyId = requireText(attachment.CompanyId, 'companyId');
  assertCompanyMatch(attachmentCompanyId, principal.activeCompanyId, 'resolve_download_content', {
    resource: 'attachment',
    attachmentId: normalized.attachmentId,
  });

  const ownerModel = normalizeOptionalString(attachment.OwnerModel);
  const ownerRecordId = attachedOwnerRecordId(attachment);
  const fieldName = normalizeOptionalString(attachment.FieldName);
  if (!ownerModel || !ownerRecordId || !fieldName) {
    throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('Unbound attachments cannot be downloaded', { scope: 'service/models/attachment' }),
      GrpcCode.FailedPrecondition,
      { attachmentId: normalized.attachmentId }
    );
  }

  await assertOwnerReadAuthorization({
    stage: 'resolve_download_content',
    ownerModel,
    ownerRecordId,
    fieldName,
    companyId: attachmentCompanyId,
    companyIds: normalizePrincipalCompanyIds(principal, attachmentCompanyId),
    userId: principal.userId,
  });

  const storedContentId = requireLoadedRef(
    attachment.StoredContentId,
    _t('Active stored content not found', { scope: 'service/models/attachment' }),
    { attachmentId: normalized.attachmentId }
  );
  const storedContent = await mustLoadActiveStoredContentById(storedContentId);
  assertCompanyMatch(requireText(storedContent.CompanyId, 'companyId'), principal.activeCompanyId, 'resolve_download_content', {
    resource: 'storedContent',
    storedContentId,
  });

  const semantics = resolveDownloadSemantics(attachment);

  return {
    AttachmentId: normalized.attachmentId,
    PayloadReadTicket: buildPayloadReadTicket(normalized.attachmentId, storedContentId),
    MimeType: semantics.mimeType,
    SizeBytes: semantics.sizeBytes,
    ChecksumSha256: semantics.checksumSha256,
    FileName: semantics.fileName,
    DownloadDisposition: semantics.downloadDisposition,
    Etag: semantics.etag,
  };
}

/** Test seam for BatchDescribe indexing when rows lack Id. */
export function documentIndexAttachmentsByIdForTest(rows: unknown[]): Map<string, unknown> {
  return collectAttachmentsForDescribe(rows);
}
