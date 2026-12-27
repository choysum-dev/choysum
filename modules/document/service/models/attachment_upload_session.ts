// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, SqlCompute } from '@/core/service';
import { parseISODate } from '@/core/service/utils/datetime';
import { getBackendEnvPositiveInt } from '@/core/service/runtime/env/backend_env';
import { UploadOperation, UploadSessionStatus, UploadedPayloadRef } from '../contracts';
import { _lt } from '../i18n';
import { resolveGcBatchSize } from './_gc_config';
import { paginateBatch } from '@/core/service/utils/pagination';
import type { QueryCondition, SearchOptions } from '@/core/service/api/query';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { DEFAULT_UPLOAD_SESSION_TTL_SECONDS } from './_upload';
import { assertTrustedDocumentWrite, withDocumentGcWorkflow } from './_trusted_write';
import type Company from '@/base/service/models/company';
import AttachmentContent from './attachment_content';

/**
 * AttachmentUploadSession tracks staged uploads before payloads become active content.
 */
@Model('AttachmentUploadSession', { companyField: 'CompanyId', softDelete: false })
export default class AttachmentUploadSession extends BaseModel {
  /**
   * Chrome title: BusinessRequestId · Status.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<AttachmentUploadSession>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!(' · ', this.$sql.field('BusinessRequestId'), this.$sql.field('Status'));
  }

  /**
   * Owner model that will receive the uploaded attachment.
   */
  @Field({
    type: 'varchar',
    size: 120,
    notNull: true,
    index: true,
    string: _lt('Owner Model', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  OwnerModel: string;

  /**
   * Optional owner record targeted by the upload.
   */
  @Field({
    type: 'Reference',
    modelField: 'OwnerModel',
    size: 20,
    index: true,
    string: _lt('Owner Record', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  OwnerRecordId?: string;

  /**
   * Owner field that will bind the uploaded content.
   */
  @Field({
    type: 'varchar',
    size: 120,
    notNull: true,
    index: true,
    string: _lt('Field Name', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  FieldName: string;

  /**
   * Owner-side mutation intent for the upload session.
   */
  @Field({
    type: 'selection',
    selection: [
      { value: 'create', label: _lt('Create', { scope: 'document.model.AttachmentUploadSession.fields' }) },
      { value: 'update', label: _lt('Update', { scope: 'document.model.AttachmentUploadSession.fields' }) },
    ],
    size: 16,
    notNull: true,
    index: true,
    string: _lt('Operation', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  Operation: UploadOperation;

  /**
   * User who prepared the upload session.
   */
  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'auth.User' },
    size: 20,
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_document_upload_business_request',
    string: _lt('Issuer User', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  IssuerUserId: string;

  /**
   * Idempotency key supplied by the caller.
   */
  @Field({
    type: 'varchar',
    size: 100,
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_document_upload_business_request',
    copy: false,
    string: _lt('Business Request', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  BusinessRequestId: string;

  /**
   * Suggested file name captured during prepare.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Proposed File Name', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  ProposedFileName?: string;

  /**
   * Suggested content type captured during prepare.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Proposed Content Type', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  ProposedContentType?: string;

  /**
   * Suggested payload size captured during prepare.
   */
  @Field({
    type: 'bigint',
    string: _lt('Proposed Size Bytes', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  ProposedSizeBytes?: number;

  /**
   * Expected payload checksum supplied during prepare.
   */
  @Field({
    type: 'char',
    size: 64,
    index: true,
    string: _lt('Checksum SHA-256', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  ChecksumSha256?: string;

  /**
   * Uploaded payload size captured after PUT authorization completes.
   */
  @Field({
    type: 'bigint',
    string: _lt('Uploaded Size Bytes', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  UploadedSizeBytes?: number;

  /**
   * Uploaded payload checksum captured after PUT authorization completes.
   */
  @Field({
    type: 'char',
    size: 64,
    index: true,
    string: _lt('Uploaded Checksum SHA-256', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  UploadedChecksumSha256?: string;

  /**
   * Uploaded payload content type captured after PUT authorization completes.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Uploaded Content Type', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  UploadedContentType?: string;

  /**
   * Reference to the staged payload stored by the backing content provider.
   */
  @Field({
    type: 'jsonobject',
    notNull: false,
    copy: false,
    string: _lt('Uploaded Payload Ref', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  UploadedPayloadRef?: UploadedPayloadRef;

  /**
   * Maximum payload size allowed for the session.
   */
  @Field({
    type: 'bigint',
    notNull: true,
    string: _lt('Max Upload Bytes', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  MaxUploadBytes: number;

  /**
   * Checksum algorithm required for authorized upload requests.
   */
  @Field({
    type: 'selection',
    selection: [{ value: 'sha256', label: _lt('SHA-256', { scope: 'document.model.AttachmentUploadSession.fields' }) }],
    size: 16,
    notNull: true,
    default: () => 'sha256',
    string: _lt('Required Checksum Algorithm', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  RequiredChecksumAlgorithm: 'sha256';

  /**
   * Optional MIME allowlist enforced during upload authorization.
   */
  @Field({
    type: 'jsonobject',
    string: _lt('Allowed MIME Types', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  AllowedMimeTypes?: string[];

  /**
   * Expiration timestamp for the session.
   */
  @Field({
    type: 'datetime',
    notNull: true,
    index: true,
    copy: false,
    string: _lt('Expires At', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  ExpiresAt: Date;

  /**
   * Current lifecycle state of the upload session.
   */
  @Field({
    type: 'selection',
    selection: [
      { value: 'prepared', label: _lt('Prepared', { scope: 'document.model.AttachmentUploadSession.fields' }) },
      { value: 'uploaded', label: _lt('Uploaded', { scope: 'document.model.AttachmentUploadSession.fields' }) },
      { value: 'finalized', label: _lt('Finalized', { scope: 'document.model.AttachmentUploadSession.fields' }) },
      { value: 'expired', label: _lt('Expired', { scope: 'document.model.AttachmentUploadSession.fields' }) },
    ],
    size: 16,
    notNull: true,
    default: () => 'prepared',
    index: true,
    string: _lt('Status', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  Status: UploadSessionStatus;

  /**
   * Attachment content record created when the upload is finalized.
   */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => AttachmentContent, onDelete: 'SET NULL' },
    checkCompany: true,
    index: true,
    copy: false,
    string: _lt('Attachment Content', { scope: 'document.model.AttachmentUploadSession.fields' }),
    help: _lt('Set when the upload is finalized. Cleared if that content row is removed.', {
      scope: 'document.model.AttachmentUploadSession.fields',
    }),
  })
  AttachmentContentId?: AttachmentContent;

  /**
   * Company that owns the upload session.
   */
  @Field<Company>({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    size: 20,
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_document_upload_business_request',
    string: _lt('Company', { scope: 'document.model.AttachmentUploadSession.fields' }),
  })
  CompanyId: string;

  /**
   * Expires pending sessions and purges finalized or expired rows past retention.
   */
  public static async garbageCollectExpired(nowISO?: string): Promise<{ expiredCount: number; purgedCount: number }> {
    return withDocumentGcWorkflow(() => this.garbageCollectExpiredTrusted(nowISO));
  }

  private static async garbageCollectExpiredTrusted(nowISO?: string): Promise<{ expiredCount: number; purgedCount: number }> {
    const now = parseISODate(nowISO);
    const batch = resolveGcBatchSize();
    const uploadSessionTTLSeconds = getBackendEnvPositiveInt(
      ['CHOYSUM_DOCUMENT_ATTACHMENT_UPLOAD_SESSION_TTL_SECONDS', 'CHOYSUM_DOCUMENT_UPLOAD_SESSION_TTL_SECONDS'],
      DEFAULT_UPLOAD_SESSION_TTL_SECONDS
    );

    const self = this;
    const expiredCount = await paginateBatch(
      (cond, opts) =>
        self.Search(
          cond as QueryCondition<AttachmentUploadSession>,
          opts as SearchOptions<AttachmentUploadSession>
        ) as Promise<Array<{ Id?: unknown }>>,
      {
        And: [
          ['Status', 'in', ['prepared', 'uploaded']],
          ['ExpiresAt', '<', now],
        ],
      },
      async session => {
        const sessionId = normalizeRefId((session as { Id?: unknown }).Id) ?? '';
        if (!sessionId) return;
        await self.UpdateById(sessionId, { Status: 'expired' }, ['Id', 'Status'] as const);
      },
      { batch, fields: ['Id'] }
    );

    const cutoff = new Date(now.getTime() - uploadSessionTTLSeconds * 1000);
    const purgedCount = await paginateBatch(
      (cond, opts) =>
        self.Search(
          cond as QueryCondition<AttachmentUploadSession>,
          opts as SearchOptions<AttachmentUploadSession>
        ) as Promise<Array<{ Id?: unknown }>>,
      {
        And: [
          ['Status', 'in', ['finalized', 'expired']],
          ['UpdatedAt', '<', cutoff],
        ],
      },
      async row => {
        const sessionId = normalizeRefId((row as { Id?: unknown }).Id) ?? '';
        if (!sessionId) return;
        await self.DeleteById(sessionId);
      },
      { batch, fields: ['Id'] }
    );

    return {
      expiredCount,
      purgedCount,
    };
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
}
