// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import { _lt } from '../i18n';
import { normalizeCodeOptional } from './_base_bridge';

@Model('UoMCategory', {
  orderBy: [
    { field: 'IsActive', order: 'desc' },
    { field: 'Name', order: 'asc' },
  ],
})
export default class UoMCategory extends BaseModel {
  @Field({
    type: 'varchar',
    size: 100,
    notNull: true,
    translate: true,
    index: 'trigram',
    string: _lt('Name', { scope: 'base.model.UoMCategory.fields' }),
  })
  Name: string;

  @Field({
    type: 'varchar',
    size: 40,
    unique: true,
    index: true,
    string: _lt('Code', { scope: 'base.model.UoMCategory.fields' }),
  })
  Code?: string | null;

  @Field({
    type: 'boolean',
    notNull: true,
    default: () => true,
    index: true,
    string: _lt('Active', { scope: 'base.model.UoMCategory.fields' }),
  })
  IsActive: boolean;

  @Constraint<UoMCategory>(['Code'])
  validateUoMCategoryConstraint(): void {
    if (this.Code != null) {
      // Preserve null from normalizeCodeOptional so update can persist SQL NULL.
      this.Code = normalizeCodeOptional(this.Code);
    }
  }
}
