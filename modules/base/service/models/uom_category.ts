// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import { _lt } from '../i18n';
import { normalizeCodeOptional } from './_base_bridge';
import UoM from './uom';

@Model('UoMCategory', {
  orderBy: [{ field: 'Name', order: 'asc' }],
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
    type: 'OneToMany',
    relation: { targetModel: () => UoM, inverseField: 'CategoryId' },
    string: _lt('Units', { scope: 'base.model.UoMCategory.fields' }),
  })
  Units?: UoM[];

  @Constraint<UoMCategory>(['Code'])
  async validateUoMCategoryConstraint(): Promise<void> {
    if (this.Code != null) {
      // Preserve null from normalizeCodeOptional so update can persist SQL NULL.
      this.Code = normalizeCodeOptional(this.Code);
    }
  }
}
