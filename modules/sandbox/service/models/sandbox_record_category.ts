// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model } from '@/core/service';
import { _lt } from '../i18n';
import SandboxCategory from './sandbox_category';
import SandboxRecord from './sandbox_record';

/**
 * Join row for SandboxRecord ↔ SandboxCategory ManyToMany (Tree widget).
 * Pure FK-pair link: softDelete false so unlink physically removes the row.
 */
@Model('SandboxRecordCategory', { softDelete: false })
export default class SandboxRecordCategory extends BaseModel {
  /** Linked record. Physical delete of the record removes the join row. */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => SandboxRecord, onDelete: 'CASCADE' },
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_sandbox_record_category',
    string: _lt('Record', { scope: 'sandbox.model.SandboxRecordCategory.fields' }),
  })
  RecordId: SandboxRecord;

  /** Linked category. Physical delete of the category removes the join row. */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => SandboxCategory, onDelete: 'CASCADE' },
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_sandbox_record_category',
    string: _lt('Category', { scope: 'sandbox.model.SandboxRecordCategory.fields' }),
  })
  CategoryId: SandboxCategory;
}
