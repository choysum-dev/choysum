// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, SqlCompute } from '@/core/service';
import {
  AttachmentBindingStatus,
  DownloadDisposition,
  BindReq,
  BindResp,
  UnbindReq,
  UnbindResp,
  AttachmentDescriptor,
  BatchDescribeReq,
  BatchDescribeResp,
  ResolveDownloadContentReq,
  ResolveDownloadContentResp,
} from '../contracts';
import { _lt } from '../i18n';
import type Company from '@/base/service/models/company';
import AttachmentContent from './attachment_content';
import { asRecord, normalizeOptionalString, normalizeRefId } from '@/core/service/utils/normalization';
import { createTranslate } from '@/core/service/i18n';
import { toDate } from '@/core/service/utils/datetime';
import { ChoysumError, GrpcCode, DocumentErrCode, throwDocumentError } from '../error';
import type AttachmentMutationLedger from './attachment_mutation_ledger';
import type StoredContent from './stored_content';
import { requireText, requireUserId, requireCompanyId, principalFromRuntime } from './_document_bridge';
import { assertOwnerReadAuthorization, assertOwnerWriteAuthorization } from './_owner_authorization';
import { assertBindReq, assertUnbindReq, assertBatchDescribeReq, assertResolveDownloadContentReq, normalizePrincipalCompanyIds, assertDownloadDisposition, resolveDownloadSemantics, buildDescriptor, buildPayloadReadTicket, parseBindResp, parseUnbindResp, assertCompanyMatch } from './_attachment_binding_codec';
import { validateAttachmentContentFieldLimits } from './_binding_field_limits';
import { assertTrustedDocumentWrite, withDocumentStorageWorkflow } from './_trusted_write';
import {
  ATTACHMENT_BINDING_LOAD_FIELDS,
  ATTACHMENT_CONTENT_LOAD_FIELDS,
  ATTACHMENT_MUTATION_LEDGER_LOAD_FIELDS,
  STORED_CONTENT_LOAD_FIELDS,
} from './_query_loaders';

/**
 * AttachmentBinding links finalized content to owner records and fields.
 */
@Model('AttachmentBinding', { companyField: 'CompanyId', softDelete: false })
export default class AttachmentBinding extends BaseModel {
  /**
   * Chrome title: DisplayFileName or FieldName · Status.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'document.model.AttachmentBinding.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<AttachmentBinding>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!(
      ' · ',
      this.$sql.field('DisplayFileName'),
      this.$sql.field('FieldName'),
      this.$sql.field('Status')
    );
  }

  /**
   * Owner model that holds the attachment binding.
   */
  @Field({
    type: 'varchar',
    size: 120,
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_document_binding_owner_field_status',
    string: _lt('Owner Model', { scope: 'document.model.AttachmentBinding.fields' }),
  })
  OwnerModel: string;

  /**
   * Owner record that holds the attachment binding.
   */
  @Field({
    type: 'Reference',
    modelField: 'OwnerModel',
    size: 20,
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_document_binding_owner_field_status',
    string: _lt('Owner Record', { scope: 'document.model.AttachmentBinding.fields' }),
  })
  OwnerRecordId: string;

  /**
   * Owner field that exposes the attachment binding.
   */
  @Field({
    type: 'varchar',
    size: 120,
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_document_binding_owner_field_status',
    string: _lt('Field Name', { scope: 'document.model.AttachmentBinding.fields' }),
  })
  FieldName: string;

  /**
   * Attachment content row currently bound to the owner field.
   */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => AttachmentContent, onDelete: 'RESTRICT' },
    checkCompany: true,
    notNull: true,
    index: true,
    string: _lt('Attachment Content', { scope: 'document.model.AttachmentBinding.fields' }),
  })
  AttachmentContentId: AttachmentContent;

  /**
   * Caller-visible file name presented in download descriptors.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display File Name', { scope: 'document.model.AttachmentBinding.fields' }),
  })
  DisplayFileName?: string;

  /**
   * Preferred disposition used when the binding is downloaded.
   */
  @Field({
    type: 'selection',
    selection: [
      { value: 'inline', label: _lt('Inline', { scope: 'document.model.AttachmentBinding.fields' }) },
      { value: 'attachment', label: _lt('Attachment', { scope: 'document.model.AttachmentBinding.fields' }) },
    ],
    size: 20,
    notNull: true,
    default: () => 'attachment',
    string: _lt('Download Disposition', { scope: 'document.model.AttachmentBinding.fields' }),
  })
  DownloadDisposition: DownloadDisposition;

  /**
   * Lifecycle state of the binding row.
   */
  @Field({
    type: 'selection',
    selection: [
      { value: 'active', label: _lt('Active', { scope: 'document.model.AttachmentBinding.fields' }) },
      { value: 'unbound', label: _lt('Unbound', { scope: 'document.model.AttachmentBinding.fields' }) },
    ],
    help: _lt('Unbound bindings stay until a later bind on the same owner field replaces them or content is collected.', {
      scope: 'document.model.AttachmentBinding.fields',
    }),
    size: 20,
    notNull: true,
    default: () => 'active',
    index: true,
    uniqueIndex: 'uidx_document_binding_owner_field_status',
    string: _lt('Status', { scope: 'document.model.AttachmentBinding.fields' }),
  })
  Status: AttachmentBindingStatus;

  /**
   * Timestamp captured when the binding becomes unbound.
   */
  @Field({
    type: 'datetime',
    index: true,
    string: _lt('Unbound At', { scope: 'document.model.AttachmentBinding.fields' }),
  })
  UnboundAt?: Date;

  /**
   * Company that owns the attachment binding.
   */
  @Field<Company>({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    size: 20,
    notNull: true,
    index: true,
    string: _lt('Company', { scope: 'document.model.AttachmentBinding.fields' }),
  })
  CompanyId: string;


  // -----------------------------------------------------------------------
  // Public API
  // -----------------------------------------------------------------------

  /** Binds active attachment content to an owner field with mutation replay support. */
  public static async Bind(req: BindReq): Promise<BindResp> {
    return withDocumentStorageWorkflow(() => bindAttachment(req));
  }

  /** Moves an attachment binding into the unbound state. */
  public static async Unbind(req: UnbindReq): Promise<UnbindResp> {
    return withDocumentStorageWorkflow(() => unbindAttachment(req));
  }

  /** Resolves descriptors for a batch of active attachment bindings. */
  public static async BatchDescribe(req: BatchDescribeReq): Promise<BatchDescribeResp> {
    return withDocumentStorageWorkflow(() => batchDescribeAttachments(req));
  }

  /** Resolves download semantics and a payload read ticket for a binding. */
  public static async ResolveDownloadContent(req: ResolveDownloadContentReq): Promise<ResolveDownloadContentResp> {
    return withDocumentStorageWorkflow(() => resolveDownloadContent(req));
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

  protected static async buildDescriptorInternal(bindingId: string): Promise<AttachmentDescriptor> {
    return withDocumentStorageWorkflow(() => buildDescriptorForBinding(bindingId));
  }
}

const { _t } = createTranslate('document');

// ---------------------------------------------------------------------------
// Lazy imports to avoid circular dependency at module-init time.
// ---------------------------------------------------------------------------

function getAttachmentContentModel(): typeof AttachmentContent {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('./attachment_content').default as typeof AttachmentContent;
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
// Data-access helpers — some need the model ops, others hit external models
// ---------------------------------------------------------------------------

function requireLoadedRef(value: unknown, notFoundMessage: string, metadata: Record<string, unknown>): string {
  const id = normalizeRefId(value as any);
  if (id) return id;
  throwDocumentError(DocumentErrCode.NOT_FOUND, notFoundMessage, GrpcCode.NotFound, metadata);
}

async function mustLoadActiveAttachmentContent(attachmentContentId: string, companyId: string): Promise<AttachmentContent> {
  const AttachmentContentModel = getAttachmentContentModel();
  const rows = await AttachmentContentModel.Search(
    {
      And: [
        ['Id', '=', attachmentContentId],
        ['CompanyId', '=', companyId],
      ],
    },
    { limit: 1, fields: ATTACHMENT_CONTENT_LOAD_FIELDS }
  );

  const record = rows[0] as AttachmentContent | undefined;
  if (!record || isCleanupDeletedContent(record)) {
    throwDocumentError(
      DocumentErrCode.NOT_FOUND,
      _t('Active attachment content not found in company scope', { scope: 'service/models/attachment_binding' }),
      GrpcCode.NotFound,
      {
        attachmentContentId,
        companyId,
      }
    );
  }

  return record;
}

function isCleanupDeletedContent(record: AttachmentContent): boolean {
  const metadata = asRecord((record as { MetadataJson?: unknown }).MetadataJson);
  const cleanup = asRecord(metadata?.cleanup);
  return normalizeOptionalString(cleanup?.state)?.toLowerCase() === 'deleted';
}

async function mustLoadActiveAttachmentContentById(attachmentContentId: string): Promise<AttachmentContent> {
  const AttachmentContentModel = getAttachmentContentModel();
  const rows = await AttachmentContentModel.Search(
    {
      And: [
        ['Id', '=', attachmentContentId],
      ],
    },
    { limit: 1, fields: ATTACHMENT_CONTENT_LOAD_FIELDS }
  );

  const record = rows[0] as AttachmentContent | undefined;
  if (!record || isCleanupDeletedContent(record)) {
    throwDocumentError(
      DocumentErrCode.NOT_FOUND,
      _t('Active attachment content not found', { scope: 'service/models/attachment_binding' }),
      GrpcCode.NotFound,
      { attachmentContentId }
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
      _t('Active stored content not found', { scope: 'service/models/attachment_binding' }),
      GrpcCode.NotFound,
      { storedContentId }
    );
  }
  return record;
}

async function findActiveBinding(ownerModel: string,
  ownerRecordId: string,
  fieldName: string,
  companyId: string
): Promise<AttachmentBinding | null> {
  const rows = await AttachmentBinding.Search(
    {
      And: [
        ['OwnerModel', '=', ownerModel],
        ['OwnerRecordId', '=', ownerRecordId],
        ['FieldName', '=', fieldName],
        ['CompanyId', '=', companyId],
        ['Status', '=', 'active'],
      ],
    },
    { limit: 1, fields: ATTACHMENT_BINDING_LOAD_FIELDS }
  );
  return (rows[0] as AttachmentBinding) ?? null;
}

async function hardDeleteBindingById(bindingId: string, companyId: string): Promise<void> {
  await AttachmentBinding.Delete(
    {
      And: [
        ['Id', '=', bindingId],
        ['CompanyId', '=', companyId],
      ],
    } as any
  );
}

async function purgeConflictingUnboundBindings(ownerModel: string,
  ownerRecordId: string,
  fieldName: string,
  companyId: string,
  keepBindingId: string
): Promise<void> {
  const rows = await AttachmentBinding.Search(
    {
      And: [
        ['OwnerModel', '=', ownerModel],
        ['OwnerRecordId', '=', ownerRecordId],
        ['FieldName', '=', fieldName],
        ['CompanyId', '=', companyId],
        ['Status', '=', 'unbound'],
      ],
    },
    { limit: 100, fields: ['Id'] }
  );

  for (const row of rows) {
    const staleBindingId = normalizeOptionalString((row as { Id?: unknown })?.Id);
    if (!staleBindingId || staleBindingId === keepBindingId) {
      continue;
    }
    await hardDeleteBindingById(staleBindingId, companyId);
  }
}

async function mustLoadBinding(bindingId: string, companyId: string): Promise<AttachmentBinding> {
  const rows = await AttachmentBinding.Search(
    {
      And: [
        ['Id', '=', bindingId],
        ['CompanyId', '=', companyId],
      ],
    },
    { limit: 1, fields: ATTACHMENT_BINDING_LOAD_FIELDS }
  );

  const record = rows[0];
  if (!record) {
    throwDocumentError(
      DocumentErrCode.NOT_FOUND,
      _t('Attachment binding not found', { scope: 'service/models/attachment_binding' }),
      GrpcCode.NotFound,
      { attachmentBindingId: bindingId, companyId }
    );
  }

  return record as AttachmentBinding;
}

async function mustLoadActiveBindingById(bindingId: string): Promise<AttachmentBinding> {
  const rows = await AttachmentBinding.Search(
    {
      And: [
        ['Id', '=', bindingId],
        ['Status', '=', 'active'],
      ],
    },
    { limit: 1, fields: ATTACHMENT_BINDING_LOAD_FIELDS }
  );

  const record = rows[0];
  if (!record) {
    throwDocumentError(
      DocumentErrCode.NOT_FOUND,
      _t('Active attachment binding not found', { scope: 'service/models/attachment_binding' }),
      GrpcCode.NotFound,
      { attachmentBindingId: bindingId }
    );
  }
  return record as AttachmentBinding;
}

async function patchBindingPresentation(binding: AttachmentBinding,
  displayFileName: string | undefined,
  downloadDisposition: DownloadDisposition
): Promise<AttachmentBinding> {
  const bindingId = requireText(binding.Id, 'attachmentBindingId');
  const currentDisplayFileName = normalizeOptionalString(binding.DisplayFileName);
  const currentDisposition = assertDownloadDisposition(binding.DownloadDisposition);

  if (currentDisplayFileName === displayFileName && currentDisposition === downloadDisposition) {
    return binding;
  }

  await AttachmentBinding.UpdateById(
    bindingId,
    {
      DisplayFileName: displayFileName,
      DownloadDisposition: downloadDisposition,
    },
    ['Id', 'DisplayFileName', 'DownloadDisposition'] as const
  );

  return mustLoadBinding(bindingId, requireText(binding.CompanyId, 'companyId'));
}

// ---------------------------------------------------------------------------
// Mutation-ledger helpers — operate on external models only
// ---------------------------------------------------------------------------

async function findLedgerRow(action: 'bind' | 'unbind', mutationId: string, companyId: string): Promise<AttachmentMutationLedger | null> {
  const AttachmentMutationLedgerModel = getAttachmentMutationLedgerModel();
  const rows = await AttachmentMutationLedgerModel.Search(
    {
      And: [
        ['Action', '=', action],
        ['MutationId', '=', mutationId],
        ['CompanyId', '=', companyId],
      ],
    },
    { limit: 1, fields: ATTACHMENT_MUTATION_LEDGER_LOAD_FIELDS }
  );
  return (rows[0] as AttachmentMutationLedger) ?? null;
}

async function tryReplayBindMutation(mutationId: string, companyId: string): Promise<BindResp | null> {
  const row = await findLedgerRow('bind', mutationId, companyId);
  if (!row) return null;

  if (row.Status !== 'succeeded') {
    throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('bind mutationId exists but previous attempt did not succeed', { scope: 'service/models/attachment_binding' }),
      GrpcCode.FailedPrecondition,
      {
        mutationId,
        action: 'bind',
        status: String(row.Status || ''),
      }
    );
  }

  const snapshot = parseBindResp(row.ResponseJson);
  if (!snapshot) {
    throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('bind replay snapshot is invalid', { scope: 'service/models/attachment_binding' }),
      GrpcCode.FailedPrecondition,
      { mutationId, action: 'bind' }
    );
  }
  return snapshot;
}

async function tryReplayUnbindMutation(mutationId: string, companyId: string): Promise<UnbindResp | null> {
  const replay = await loadSucceededUnbindReplay(mutationId, companyId);
  return replay?.snapshot ?? null;
}

async function loadSucceededUnbindReplay(
  mutationId: string,
  companyId: string
): Promise<{ snapshot: UnbindResp; requestJson: unknown } | null> {
  const row = await findLedgerRow('unbind', mutationId, companyId);
  if (!row) return null;

  if (row.Status !== 'succeeded') {
    throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('unbind mutationId exists but previous attempt did not succeed', { scope: 'service/models/attachment_binding' }),
      GrpcCode.FailedPrecondition,
      {
        mutationId,
        action: 'unbind',
        status: String(row.Status || ''),
      }
    );
  }

  const snapshot = parseUnbindResp(row.ResponseJson);
  if (!snapshot) {
    throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('unbind replay snapshot is invalid', { scope: 'service/models/attachment_binding' }),
      GrpcCode.FailedPrecondition,
      {
        mutationId,
        action: 'unbind',
      }
    );
  }
  return { snapshot, requestJson: row.RequestJson };
}

function readUnbindReplayOwner(requestJson: unknown): { ownerModel: string; ownerRecordId: string; fieldName: string } | null {
  const record = asRecord(requestJson);
  if (!record) return null;
  const ownerModel = normalizeOptionalString(record.OwnerModel ?? record.ownerModel);
  const ownerRecordId = normalizeOptionalString(record.OwnerRecordId ?? record.ownerRecordId);
  const fieldName = normalizeOptionalString(record.FieldName ?? record.fieldName);
  if (!ownerModel || !ownerRecordId || !fieldName) return null;
  return { ownerModel, ownerRecordId, fieldName };
}

async function recordMutationSuccess(
  action: 'bind' | 'unbind',
  mutationId: string,
  companyId: string,
  requestJson: Record<string, unknown>,
  responseJson: Record<string, unknown>
): Promise<void> {
  const AttachmentMutationLedgerModel = getAttachmentMutationLedgerModel();
  try {
    await AttachmentMutationLedgerModel.Create(
      {
        Action: action,
        MutationId: mutationId,
        RequestJson: requestJson,
        ResponseJson: responseJson,
        Status: 'succeeded',
        CompanyId: companyId,
      },
      ['Id'] as const
    );
  } catch (_err) {
    const replayed = action === 'bind' ? await tryReplayBindMutation(mutationId, companyId) : await tryReplayUnbindMutation(mutationId, companyId);
    if (replayed) return;
    throw _err;
  }
}

// ---------------------------------------------------------------------------
// Public ops — called by the AttachmentBinding model class
// ---------------------------------------------------------------------------

async function bindAttachment(req: BindReq): Promise<BindResp> {
  const normalized = assertBindReq(req);
  const companyId = requireCompanyId(AttachmentBinding.companyId, 'bind');
  const userId = requireUserId(AttachmentBinding.userId);

  await assertOwnerWriteAuthorization({
    stage: 'bind',
    ownerModel: normalized.ownerModel,
    ownerRecordId: normalized.ownerRecordId,
    fieldName: normalized.fieldName,
    operation: 'update',
    companyId,
    companyIds: AttachmentBinding.companyIds,
    userId,
  });

  const replay = await tryReplayBindMutation(normalized.mutationId, companyId);
  if (replay) {
    return replay;
  }

  const attachmentContent = await mustLoadActiveAttachmentContent(normalized.attachmentContentId, companyId);
  validateAttachmentContentFieldLimits(normalized.ownerModel, normalized.fieldName, attachmentContent);
  const existing = await findActiveBinding(normalized.ownerModel, normalized.ownerRecordId, normalized.fieldName, companyId);

  let bindingRecord: AttachmentBinding;
  if (existing && requireText(normalizeRefId(existing.AttachmentContentId as any), 'attachmentContentId') === normalized.attachmentContentId) {
    bindingRecord = await patchBindingPresentation(existing, normalized.displayFileName, normalized.downloadDisposition);
  } else {
    if (existing) {
      await purgeConflictingUnboundBindings(
        normalized.ownerModel,
        normalized.ownerRecordId,
        normalized.fieldName,
        companyId,
        requireText(existing.Id, 'attachmentBindingId')
      );
      await AttachmentBinding.UpdateById(
        requireText(existing.Id, 'attachmentBindingId'),
        {
          Status: 'unbound',
          UnboundAt: new Date(),
        },
        ['Id', 'Status', 'UnboundAt'] as const
      );
    }

    bindingRecord = (await AttachmentBinding.Create(
      {
        OwnerModel: normalized.ownerModel,
        OwnerRecordId: normalized.ownerRecordId,
        FieldName: normalized.fieldName,
        AttachmentContentId: normalized.attachmentContentId,
        DisplayFileName: normalized.displayFileName,
        DownloadDisposition: normalized.downloadDisposition,
        Status: 'active',
        CompanyId: companyId,
      },
      ['Id', 'AttachmentContentId', 'DisplayFileName', 'DownloadDisposition', 'Status'] as const
    )) as AttachmentBinding;
  }

  const descriptor = buildDescriptor(bindingRecord, attachmentContent);
  const response: BindResp = {
    AttachmentBindingId: requireText(bindingRecord.Id, 'AttachmentBindingId'),
    Status: 'active',
    Descriptor: descriptor,
  };

  await recordMutationSuccess(
    'bind',
    normalized.mutationId,
    companyId,
    req as unknown as Record<string, unknown>,
    response as unknown as Record<string, unknown>
  );
  return response;
}

function isDocumentNotFound(err: unknown): boolean {
  return err instanceof ChoysumError && err.code === DocumentErrCode.NOT_FOUND;
}

async function tryLoadBinding(bindingId: string, companyId: string): Promise<AttachmentBinding | null> {
  try {
    return await mustLoadBinding(bindingId, companyId);
  } catch (err) {
    if (isDocumentNotFound(err)) return null;
    throw err;
  }
}

async function unbindAttachment(req: UnbindReq): Promise<UnbindResp> {
  const normalized = assertUnbindReq(req);
  const companyId = requireCompanyId(AttachmentBinding.companyId, 'unbind');
  const userId = requireUserId(AttachmentBinding.userId);

  const binding = await tryLoadBinding(normalized.attachmentBindingId, companyId);
  if (binding) {
    await assertOwnerWriteAuthorization({
      stage: 'unbind',
      ownerModel: requireText(binding.OwnerModel, 'ownerModel'),
      ownerRecordId: requireText(binding.OwnerRecordId, 'ownerRecordId'),
      fieldName: requireText(binding.FieldName, 'fieldName'),
      operation: 'update',
      companyId,
      companyIds: AttachmentBinding.companyIds,
      userId,
    });
  }

  const replay = await loadSucceededUnbindReplay(normalized.mutationId, companyId);
  if (replay) {
    if (replay.snapshot.AttachmentBindingId !== normalized.attachmentBindingId) {
      throwDocumentError(
        DocumentErrCode.FAILED_PRECONDITION,
        _t('unbind mutationId belongs to a different attachment binding', { scope: 'service/models/attachment_binding' }),
        GrpcCode.FailedPrecondition,
        {
          mutationId: normalized.mutationId,
          attachmentBindingId: normalized.attachmentBindingId,
          replayAttachmentBindingId: replay.snapshot.AttachmentBindingId,
        }
      );
    }
    if (!binding) {
      const owner = readUnbindReplayOwner(replay.requestJson);
      if (!owner) {
        throwDocumentError(
          DocumentErrCode.FAILED_PRECONDITION,
          _t('unbind replay is missing owner authorization fields', { scope: 'service/models/attachment_binding' }),
          GrpcCode.FailedPrecondition,
          { mutationId: normalized.mutationId, attachmentBindingId: normalized.attachmentBindingId }
        );
      }
      await assertOwnerWriteAuthorization({
        stage: 'unbind',
        ownerModel: owner.ownerModel,
        ownerRecordId: owner.ownerRecordId,
        fieldName: owner.fieldName,
        operation: 'update',
        companyId,
        companyIds: AttachmentBinding.companyIds,
        userId,
      });
    }
    return replay.snapshot;
  }

  if (!binding) {
    throwDocumentError(
      DocumentErrCode.NOT_FOUND,
      _t('Attachment binding not found', { scope: 'service/models/attachment_binding' }),
      GrpcCode.NotFound,
      { attachmentBindingId: normalized.attachmentBindingId, companyId }
    );
  }

  const unboundAt = binding.Status === 'unbound' ? (toDate(binding.UnboundAt) ?? new Date()) : new Date();

  if (binding.Status !== 'unbound') {
    await purgeConflictingUnboundBindings(
      requireText(binding.OwnerModel, 'ownerModel'),
      requireText(binding.OwnerRecordId, 'ownerRecordId'),
      requireText(binding.FieldName, 'fieldName'),
      companyId,
      normalized.attachmentBindingId
    );
    await AttachmentBinding.UpdateById(
      normalized.attachmentBindingId,
      {
        Status: 'unbound',
        UnboundAt: unboundAt,
      },
      ['Id', 'UnboundAt', 'Status'] as const
    );
  }

  const response: UnbindResp = {
    AttachmentBindingId: normalized.attachmentBindingId,
    Status: 'unbound',
    GcEligibleAfter: unboundAt.toISOString(),
  };

  await recordMutationSuccess(
    'unbind',
    normalized.mutationId,
    companyId,
    {
      ...(req as unknown as Record<string, unknown>),
      OwnerModel: requireText(binding.OwnerModel, 'ownerModel'),
      OwnerRecordId: requireText(binding.OwnerRecordId, 'ownerRecordId'),
      FieldName: requireText(binding.FieldName, 'fieldName'),
    },
    response as unknown as Record<string, unknown>
  );
  return response;
}

function indexAttachmentContentsById(attachmentContents: unknown[]): Map<string, AttachmentContent> {
  const attachmentContentById = new Map<string, AttachmentContent>();
  for (const attachmentContent of attachmentContents) {
    const attachmentContentId = normalizeOptionalString((attachmentContent as { Id?: unknown })?.Id);
    if (!attachmentContentId) {
      continue;
    }
    attachmentContentById.set(attachmentContentId, attachmentContent as AttachmentContent);
  }
  return attachmentContentById;
}

function collectBindingsForDescribe(bindings: unknown[]): {
  bindingById: Map<string, AttachmentBinding>;
  attachmentContentIds: string[];
} {
  const bindingById = new Map<string, AttachmentBinding>();
  const attachmentContentIds: string[] = [];
  for (const binding of bindings) {
    const bindingId = normalizeOptionalString((binding as { Id?: unknown })?.Id);
    const attachmentContentId = normalizeRefId((binding as { AttachmentContentId?: unknown })?.AttachmentContentId as any);
    if (!bindingId || !attachmentContentId) {
      continue;
    }
    bindingById.set(bindingId, binding as AttachmentBinding);
    attachmentContentIds.push(attachmentContentId);
  }
  return { bindingById, attachmentContentIds };
}

async function batchDescribeAttachments(req: BatchDescribeReq): Promise<BatchDescribeResp> {
  const AttachmentContentModel = getAttachmentContentModel();

  const normalized = assertBatchDescribeReq(req);
  if (normalized.attachmentBindingIds.length === 0) {
    return { Items: [] };
  }

  const userId = requireUserId(AttachmentBinding.userId);
  const companyId = requireCompanyId(AttachmentBinding.companyId, 'descriptor');

  const bindings = await AttachmentBinding.Search(
    {
      And: [
        ['Id', 'in', normalized.attachmentBindingIds],
        ['CompanyId', '=', companyId],
        ['Status', '=', 'active'],
      ],
    },
    { limit: normalized.attachmentBindingIds.length, fields: ATTACHMENT_BINDING_LOAD_FIELDS }
  );

  const { bindingById, attachmentContentIds } = collectBindingsForDescribe(bindings);

  if (attachmentContentIds.length === 0) {
    return { Items: [] };
  }

  const dedupedAttachmentContentIds = Array.from(new Set(attachmentContentIds));
  const attachmentContents = await AttachmentContentModel.Search(
    {
      And: [
        ['Id', 'in', dedupedAttachmentContentIds],
        ['CompanyId', '=', companyId],
      ],
    },
    { limit: dedupedAttachmentContentIds.length, fields: ATTACHMENT_CONTENT_LOAD_FIELDS }
  );

  const attachmentContentById = indexAttachmentContentsById(attachmentContents);

  const itemPromises = normalized.attachmentBindingIds.map(async bindingId => {
    const binding = bindingById.get(bindingId);
    if (!binding) return null;

    const attachmentContentId = normalizeRefId(binding.AttachmentContentId as any);
    if (!attachmentContentId) return null;
    const attachmentContent = attachmentContentById.get(attachmentContentId);
    if (!attachmentContent) return null;

    await assertOwnerReadAuthorization({
      stage: 'descriptor',
      ownerModel: requireText(binding.OwnerModel, 'ownerModel'),
      ownerRecordId: requireText(binding.OwnerRecordId, 'ownerRecordId'),
      fieldName: requireText(binding.FieldName, 'fieldName'),
      companyId,
      companyIds: AttachmentBinding.companyIds,
      userId,
    });

    const descriptor = buildDescriptor(binding, attachmentContent);
    const displayName = normalizeOptionalString(binding.DisplayFileName) ?? descriptor.FileName;
    const isImage = descriptor.MimeType.toLowerCase().startsWith('image/');

    return {
      AttachmentBindingId: bindingId,
      Descriptor: descriptor,
      DisplayName: displayName,
      PreviewUrl: isImage ? descriptor.DownloadUrl : undefined,
      OwnerModel: requireText(binding.OwnerModel, 'OwnerModel'),
      OwnerRecordId: requireText(binding.OwnerRecordId, 'OwnerRecordId'),
      FieldName: requireText(binding.FieldName, 'FieldName'),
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
      userId: AttachmentBinding.userId,
      companyId: AttachmentBinding.companyId,
      companyIds: AttachmentBinding.companyIds,
    },
    'resolve_download_content'
  );

  const binding = await mustLoadActiveBindingById(normalized.attachmentBindingId);
  const bindingCompanyId = requireText(binding.CompanyId, 'companyId');
  assertCompanyMatch(bindingCompanyId, principal.activeCompanyId, 'resolve_download_content', {
    resource: 'attachmentBinding',
    attachmentBindingId: normalized.attachmentBindingId,
  });

  const attachmentContentId = requireLoadedRef(
    binding.AttachmentContentId,
    _t('Active attachment content not found', { scope: 'service/models/attachment_binding' }),
    { attachmentBindingId: normalized.attachmentBindingId }
  );
  const attachmentContent = await mustLoadActiveAttachmentContentById(attachmentContentId);
  assertCompanyMatch(requireText(attachmentContent.CompanyId, 'companyId'), principal.activeCompanyId, 'resolve_download_content', {
    resource: 'attachmentContent',
    attachmentContentId,
  });

  await assertOwnerReadAuthorization({
    stage: 'resolve_download_content',
    ownerModel: requireText(binding.OwnerModel, 'ownerModel'),
    ownerRecordId: requireText(binding.OwnerRecordId, 'ownerRecordId'),
    fieldName: requireText(binding.FieldName, 'fieldName'),
    companyId: bindingCompanyId,
    companyIds: normalizePrincipalCompanyIds(principal, bindingCompanyId),
    userId: principal.userId,
  });

  const storedContentId = requireLoadedRef(
    attachmentContent.StoredContentId,
    _t('Active stored content not found', { scope: 'service/models/attachment_binding' }),
    { attachmentContentId }
  );
  const storedContent = await mustLoadActiveStoredContentById(storedContentId);
  assertCompanyMatch(requireText(storedContent.CompanyId, 'companyId'), principal.activeCompanyId, 'resolve_download_content', {
    resource: 'storedContent',
    storedContentId,
  });

  const semantics = resolveDownloadSemantics(binding, attachmentContent);

  return {
    AttachmentBindingId: normalized.attachmentBindingId,
    PayloadReadTicket: buildPayloadReadTicket(normalized.attachmentBindingId, attachmentContentId, storedContentId),
    MimeType: semantics.mimeType,
    SizeBytes: semantics.sizeBytes,
    ChecksumSha256: semantics.checksumSha256,
    FileName: semantics.fileName,
    DownloadDisposition: semantics.downloadDisposition,
    Etag: semantics.etag,
  };
}

async function buildDescriptorForBinding(bindingId: string): Promise<AttachmentDescriptor> {
  const userId = requireUserId(AttachmentBinding.userId);
  const companyId = requireCompanyId(AttachmentBinding.companyId, 'descriptor');

  const normalizedBindingId = requireText(bindingId, 'attachmentBindingId');
  const binding = await mustLoadActiveBindingById(normalizedBindingId);
  assertCompanyMatch(requireText(binding.CompanyId, 'companyId'), companyId, 'descriptor', {
    resource: 'attachmentBinding',
    attachmentBindingId: normalizedBindingId,
  });

  const attachmentContentId = requireLoadedRef(
    binding.AttachmentContentId,
    _t('Active attachment content not found', { scope: 'service/models/attachment_binding' }),
    { attachmentBindingId: normalizedBindingId }
  );
  const attachmentContent = await mustLoadActiveAttachmentContentById(attachmentContentId);
  assertCompanyMatch(requireText(attachmentContent.CompanyId, 'companyId'), companyId, 'descriptor', {
    resource: 'attachmentContent',
    attachmentContentId,
  });

  await assertOwnerReadAuthorization({
    stage: 'descriptor',
    ownerModel: requireText(binding.OwnerModel, 'ownerModel'),
    ownerRecordId: requireText(binding.OwnerRecordId, 'ownerRecordId'),
    fieldName: requireText(binding.FieldName, 'fieldName'),
    companyId,
    companyIds: AttachmentBinding.companyIds,
    userId,
  });

  return buildDescriptor(binding, attachmentContent);
}

/** Test seam for company-scoped binding hard-delete cleanup. */
export async function documentHardDeleteBindingForTest(bindingId: string, companyId: string): Promise<void> {
  return hardDeleteBindingById(bindingId, companyId);
}

/** Test seam for purge keep-id skip and hard-delete paths during conflict cleanup. */
export async function documentPurgeConflictingUnboundBindingsForTest(
  ownerModel: string,
  ownerRecordId: string,
  fieldName: string,
  companyId: string,
  keepBindingId: string
): Promise<void> {
  return purgeConflictingUnboundBindings(ownerModel, ownerRecordId, fieldName, companyId, keepBindingId);
}

/** Test seam for mutation-ledger Create failure with successful replay. */
export async function documentRecordMutationSuccessForTest(
  action: 'bind' | 'unbind',
  mutationId: string,
  companyId: string,
  requestJson: Record<string, unknown>,
  responseJson: Record<string, unknown>
): Promise<void> {
  return recordMutationSuccess(action, mutationId, companyId, requestJson, responseJson);
}

/** Test seam for BatchDescribe content indexing when rows lack Id. */
export function documentIndexAttachmentContentsByIdForTest(rows: unknown[]): Map<string, unknown> {
  return indexAttachmentContentsById(rows);
}

/** Test seam for BatchDescribe binding collection when rows lack Id/content Id. */
export function documentCollectBindingsForDescribeForTest(rows: unknown[]): {
  bindingIds: string[];
  attachmentContentIds: string[];
} {
  const collected = collectBindingsForDescribe(rows);
  return {
    bindingIds: Array.from(collected.bindingById.keys()),
    attachmentContentIds: collected.attachmentContentIds,
  };
}
