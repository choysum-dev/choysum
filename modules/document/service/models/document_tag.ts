// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model } from '@/core/service';
import { _lt } from '../i18n';
import Document from './document';
import Tag from './tag';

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
}
