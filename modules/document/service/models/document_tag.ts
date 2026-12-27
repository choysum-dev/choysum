// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { createTranslate } from '@/core/service/i18n';
import { _lt } from '../i18n';
import { DocumentErrCode, GrpcCode, throwDocumentError } from '../error';
import Document from './document';
import Tag from './tag';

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
      throw throwDocumentError(
        DocumentErrCode.INVALID_ARGUMENT,
        _t('Document and tag must belong to the same company', { scope: 'service/models/document_tag' }),
        GrpcCode.InvalidArgument,
        { field: 'TagId' },
      );
    }
  }
}
