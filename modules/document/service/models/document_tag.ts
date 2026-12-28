// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, type ModelCtor, type RowOf } from '@/core/service';
import type { Insertable } from '@/core/service/api/input';
import type { FieldSelection } from '@/core/service/api/selection';
import { Constraint } from '@/core/service/api/constraint';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { createTranslate } from '@/core/service/i18n';
import { _lt } from '../i18n';
import { DocumentErrCode, GrpcCode, throwDocumentError } from '../error';
import Document from './document';
import Tag from './tag';
import { lockLibraryRows } from './_library_lock';
import type BaseModelType from '@/core/service/orm/model/model';

const { _t } = createTranslate('document');

/**
 * Join row for Document ↔ Tag ManyToMany.
 * Pure FK-pair link: softDelete false so unlink physically removes the row.
 */
@Model('DocumentTag', { softDelete: false })
export default class DocumentTag extends BaseModel {
  /** Document side of the tag assignment. */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Document, onDelete: 'CASCADE' },
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_document_document_tag',
    string: _lt('Document', { scope: 'document.model.DocumentTag.fields' }),
  })
  DocumentId: Document;

  /** Tag side of the tag assignment. */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Tag, onDelete: 'CASCADE' },
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_document_document_tag',
    string: _lt('Tag', { scope: 'document.model.DocumentTag.fields' }),
  })
  TagId: Tag;

  /** Lock the document and tag rows before checking they share a company. */
  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F,
  ): Promise<any> {
    const payload = (value || {}) as Record<string, unknown>;
    await lockLibraryRows(Document as unknown as ModelCtor<BaseModelType>, [normalizeRefId(payload.DocumentId)], {
      withDeleted: true,
    });
    await lockLibraryRows(Tag as unknown as ModelCtor<BaseModelType>, [normalizeRefId(payload.TagId)]);
    return super.Create(payload as any, returnFields as any);
  }

  /** Reject a tag assignment whose document and tag belong to different companies. */
  @Constraint<DocumentTag>(['DocumentId', 'TagId'])
  static async assertSameCompany(record: DocumentTag): Promise<void> {
    const documentId = normalizeRefId(record.DocumentId);
    const tagId = normalizeRefId(record.TagId);
    if (!documentId || !tagId) return;
    const documents = await Document.Search(
      { And: [['Id', '=', documentId]] },
      { fields: ['Id', 'CompanyId'], limit: 1, withDeleted: true },
    );
    const tags = await Tag.Search({ And: [['Id', '=', tagId]] }, { fields: ['Id', 'CompanyId'], limit: 1 });
    const documentCompanyId = String(documents[0]?.CompanyId || '').trim();
    const tagCompanyId = String(tags[0]?.CompanyId || '').trim();
    if (!documentCompanyId || !tagCompanyId || documentCompanyId !== tagCompanyId) {
      throwSameCompany();
    }
  }
}

function throwSameCompany(): never {
  throw throwDocumentError(
    DocumentErrCode.INVALID_ARGUMENT,
    _t('Document and tag must belong to the same company', { scope: 'service/models/document_tag' }),
    GrpcCode.InvalidArgument,
    { field: 'TagId' },
  );
}

/** Reject a document company change that would leave tags in another company. */
export async function assertDocumentCompanyKeepsTags(documentId: string, nextCompanyId: string): Promise<void> {
  const id = String(documentId || '').trim();
  const companyId = String(nextCompanyId || '').trim();
  if (!id || !companyId) return;
  const joins = await DocumentTag.Search({ And: [['DocumentId', '=', id]] }, { fields: ['TagId'] });
  const tagIds = joins.map(row => normalizeRefId(row.TagId)).filter((tagId): tagId is string => Boolean(tagId));
  if (!tagIds.length) return;
  const tags = await Tag.Search({ And: [['Id', 'in', tagIds]] }, { fields: ['Id', 'CompanyId'] });
  if (tags.length !== new Set(tagIds).size || tags.some(tag => String(tag.CompanyId || '').trim() !== companyId)) {
    throwSameCompany();
  }
}

/** Reject a tag company change that would leave documents in another company. */
export async function assertTagCompanyKeepsDocuments(tagId: string, nextCompanyId: string): Promise<void> {
  const id = String(tagId || '').trim();
  const companyId = String(nextCompanyId || '').trim();
  if (!id || !companyId) return;
  const joins = await DocumentTag.Search({ And: [['TagId', '=', id]] }, { fields: ['DocumentId'] });
  const documentIds = joins
    .map(row => normalizeRefId(row.DocumentId))
    .filter((documentId): documentId is string => Boolean(documentId));
  if (documentIds.length) {
    const documents = await Document.Search(
      { And: [['Id', 'in', documentIds]] },
      { fields: ['Id', 'CompanyId'], withDeleted: true },
    );
    if (
      documents.length !== new Set(documentIds).size ||
      documents.some(document => String(document.CompanyId || '').trim() !== companyId)
    ) {
      throwSameCompany();
    }
  }
  const tags = await Tag.Search({ And: [['Id', '=', id]] }, { fields: ['Id', 'CompanyId'], limit: 1 });
  const currentCompanyId = String(tags[0]?.CompanyId || '').trim();
  if (!currentCompanyId) return;
  const snapshots = await Document.Search(
    { And: [['CompanyId', '=', currentCompanyId]] },
    { fields: ['Id', 'CompanyId', 'TagSnapshot'], withDeleted: true },
  );
  if (
    snapshots.some(
      document =>
        snapshotContainsTag(document.TagSnapshot, id) && String(document.CompanyId || '').trim() !== companyId,
    )
  ) {
    throwSameCompany();
  }
}

function snapshotContainsTag(snapshot: unknown, tagId: string): boolean {
  const raw = String(snapshot || '').trim();
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.map(id => String(id || '').trim()).includes(tagId);
  } catch {
    return false;
  }
}
