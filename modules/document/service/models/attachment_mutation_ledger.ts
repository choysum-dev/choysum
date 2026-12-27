// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, SqlCompute } from '@/core/service';
import { parseISODate } from '@/core/service/utils/datetime';
import { getBackendEnvPositiveInt } from '@/core/service/runtime/env/backend_env';
import { MutationAction, MutationLedgerStatus } from '../contracts';
import { _lt } from '../i18n';
import { resolveGcBatchSize } from './_gc_config';
import { paginateBatch } from '@/core/service/utils/pagination';
import type { QueryCondition, SearchOptions } from '@/core/service/api/query';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { assertTrustedDocumentWrite, withDocumentGcWorkflow } from './_trusted_write';
import type Company from '@/base/service/models/company';

const DEFAULT_MUTATION_LEDGER_RETENTION_DAYS = 30;

/**
 * AttachmentMutationLedger records idempotent bind and unbind mutations per company.
 */
@Model('AttachmentMutationLedger', { companyField: 'CompanyId', softDelete: false })
export default class AttachmentMutationLedger extends BaseModel {
  /**
   * Chrome title: Action · MutationId.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'document.model.AttachmentMutationLedger.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<AttachmentMutationLedger>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!(' · ', this.$sql.field('Action'), this.$sql.field('MutationId'));
  }

  /**
   * Mutation kind recorded by the ledger row.
   */
  @Field({
    type: 'selection',
    selection: [
      { value: 'bind', label: _lt('Bind', { scope: 'document.model.AttachmentMutationLedger.fields' }) },
      { value: 'unbind', label: _lt('Unbind', { scope: 'document.model.AttachmentMutationLedger.fields' }) },
    ],
    size: 16,
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_document_mutation_company_action_id',
    string: _lt('Action', { scope: 'document.model.AttachmentMutationLedger.fields' }),
  })
  Action: MutationAction;

  /**
   * Caller-supplied idempotency key for the mutation.
   */
  @Field({
    type: 'varchar',
    size: 100,
    notNull: true,
    uniqueIndex: 'uidx_document_mutation_company_action_id',
    copy: false,
    string: _lt('Mutation', { scope: 'document.model.AttachmentMutationLedger.fields' }),
  })
  MutationId: string;

  /**
   * Serialized request payload captured for replay.
   */
  @Field({
    type: 'jsonobject',
    string: _lt('Request', { scope: 'document.model.AttachmentMutationLedger.fields' }),
  })
  RequestJson?: Record<string, unknown>;

  /**
   * Serialized response payload captured for replay.
   */
  @Field({
    type: 'jsonobject',
    string: _lt('Response', { scope: 'document.model.AttachmentMutationLedger.fields' }),
  })
  ResponseJson?: Record<string, unknown>;

  /**
   * Outcome state recorded for the mutation.
   */
  @Field({
    type: 'selection',
    selection: [
      { value: 'succeeded', label: _lt('Succeeded', { scope: 'document.model.AttachmentMutationLedger.fields' }) },
      { value: 'failed', label: _lt('Failed', { scope: 'document.model.AttachmentMutationLedger.fields' }) },
    ],
    size: 16,
    notNull: true,
    default: () => 'succeeded',
    index: true,
    string: _lt('Status', { scope: 'document.model.AttachmentMutationLedger.fields' }),
  })
  Status: MutationLedgerStatus;

  /**
   * Optional document-domain error code captured for failed mutations.
   */
  @Field({
    type: 'varchar',
    size: 120,
    index: true,
    string: _lt('Error Code', { scope: 'document.model.AttachmentMutationLedger.fields' }),
  })
  ErrorCode?: string;

  /**
   * Company that owns the mutation ledger row.
   */
  @Field<Company>({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    size: 20,
    notNull: true,
    uniqueIndex: 'uidx_document_mutation_company_action_id',
    string: _lt('Company', { scope: 'document.model.AttachmentMutationLedger.fields' }),
  })
  CompanyId: string;

  /**
   * Purges mutation ledger rows that have passed the configured retention window.
   */
  public static async garbageCollectRetention(nowISO?: string): Promise<{ purgedCount: number }> {
    return withDocumentGcWorkflow(() => this.garbageCollectRetentionTrusted(nowISO));
  }

  private static async garbageCollectRetentionTrusted(nowISO?: string): Promise<{ purgedCount: number }> {
    const now = parseISODate(nowISO);
    const retentionDays = getBackendEnvPositiveInt(
      ['CHOYSUM_DOCUMENT_ATTACHMENT_MUTATION_LEDGER_RETENTION_DAYS', 'CHOYSUM_DOCUMENT_MUTATION_LEDGER_RETENTION_DAYS'],
      DEFAULT_MUTATION_LEDGER_RETENTION_DAYS
    );
    const batch = resolveGcBatchSize();
    const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);

    const self = this;
    const purgedCount = await paginateBatch(
      (cond, opts) =>
        self.Search(
          cond as QueryCondition<AttachmentMutationLedger>,
          opts as SearchOptions<AttachmentMutationLedger>
        ) as Promise<Array<{ Id?: unknown }>>,
      { And: [['UpdatedAt', '<', cutoff]] },
      async ledger => {
        const ledgerId = normalizeRefId((ledger as { Id?: unknown }).Id) ?? '';
        if (!ledgerId) return;
        await self.DeleteById(ledgerId);
      },
      { batch, fields: ['Id'] }
    );

    return {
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
