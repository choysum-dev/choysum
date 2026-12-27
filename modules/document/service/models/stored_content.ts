// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, SqlCompute } from '@/core/service';
import type { QueryCondition, SearchOptions } from '@/core/service/api/query';
import { AttachmentBackend } from '../contracts';
import { _t, _lt } from '../i18n';
import { mustLoadOne, STORED_CONTENT_LOAD_FIELDS } from './_query_loaders';
import { assertTrustedDocumentWrite } from './_trusted_write';
import type Company from '@/base/service/models/company';

/**
 * StoredContent persists the backing payload location or inline blob for document attachments.
 */
@Model('StoredContent', { companyField: 'CompanyId', softDelete: false })
export default class StoredContent extends BaseModel {
  /**
   * Chrome title: Provider · Id.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'document.model.StoredContent.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<StoredContent>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!(' · ', this.$sql.field('Provider'), this.$sql.field('Id'));
  }

  /**
   * Storage backend that owns the payload bytes.
   */
  @Field({
    type: 'selection',
    selection: [
      { value: 'db', label: _lt('Database', { scope: 'document.model.StoredContent.fields' }) },
      { value: 's3', label: _lt('S3', { scope: 'document.model.StoredContent.fields' }) },
    ],
    size: 16,
    notNull: true,
    index: true,
    string: _lt('Provider', { scope: 'document.model.StoredContent.fields' }),
    help: _lt('Database stores bytes on this row; S3 keeps only the locator.', {
      scope: 'document.model.StoredContent.fields',
    }),
  })
  Provider: AttachmentBackend;

  /**
   * Backend-specific locator metadata for external payload stores.
   */
  @Field({
    type: 'jsonobject',
    notNull: false,
    string: _lt('Locator JSON', { scope: 'document.model.StoredContent.fields' }),
    help: _lt('Required when Provider is S3; empty for database-backed payloads.', {
      scope: 'document.model.StoredContent.fields',
    }),
  })
  LocatorJson?: Record<string, unknown>;

  /**
   * Inline blob storage used when the provider is database-backed.
   */
  @Field({
    type: 'binary',
    notNull: false,
    secret: true,
    string: _lt('Blob Data', { scope: 'document.model.StoredContent.fields' }),
    help: _lt('Inline payload bytes. Hidden from interactive reads.', {
      scope: 'document.model.StoredContent.fields',
    }),
  })
  BlobData?: string;

  /**
   * Company that owns the stored payload.
   */
  @Field<Company>({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    size: 20,
    notNull: true,
    index: true,
    string: _lt('Company', { scope: 'document.model.StoredContent.fields' }),
  })
  CompanyId: string;

  /**
   * GC cleanup retry state retained after the content row is already gone.
   */
  @Field({
    type: 'jsonobject',
    string: _lt('Metadata', { scope: 'document.model.StoredContent.fields' }),
  })
  MetadataJson?: Record<string, unknown>;

  /**
   * Loads a stored payload row or raises a document-domain not-found error.
   */
  public static async mustLoadByID(storedContentId: string): Promise<StoredContent> {
    return mustLoadOne<StoredContent>(
      (cond, opts) =>
        this.Search(
          cond as QueryCondition<StoredContent>,
          opts as SearchOptions<StoredContent> | undefined
        ) as Promise<StoredContent[]>,
      ['Id', '=', storedContentId],
      _t('Stored content not found', { scope: 'service/models/stored_content' }),
      {
        storedContentId,
      },
      STORED_CONTENT_LOAD_FIELDS
    );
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
