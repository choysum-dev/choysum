// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import { _lt } from '../i18n';
import Address from './address';
import Country from './country';
import { normalizeCodeOptional } from './_base_bridge';

@Model('Bank', {
  orderBy: [{ field: 'Name', order: 'asc' }],
})
export default class Bank extends BaseModel {
  @Field({
    type: 'varchar',
    size: 120,
    notNull: true,
    translate: true,
    index: 'trigram',
    string: _lt('Name', { scope: 'base.model.Bank.fields' }),
  })
  Name: string;

  @Field({
    type: 'varchar',
    size: 40,
    index: true,
    string: _lt('Code', { scope: 'base.model.Bank.fields' }),
  })
  Code?: string | null;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Country, onDelete: 'RESTRICT' },
    index: true,
    string: _lt('Bank Country', { scope: 'base.model.Bank.fields' }),
    help: _lt('Country of this bank. It can differ from the branch address country.', {
      scope: 'base.model.Bank.fields',
    }),
  })
  CountryId?: Country;

  @Field({
    type: 'varchar',
    size: 20,
    index: true,
    string: _lt('BIC', { scope: 'base.model.Bank.fields' }),
    help: _lt('Bank Identifier Code (SWIFT), typically 8 or 11 characters.', {
      scope: 'base.model.Bank.fields',
    }),
  })
  BIC?: string;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Address, onDelete: 'RESTRICT' },
    index: true,
    string: _lt('Address', { scope: 'base.model.Bank.fields' }),
  })
  AddressId?: Address;

  @Constraint<Bank>(['Code'])
  validateBankConstraint(): void {
    if (this.Code != null) {
      // Preserve null from normalizeCodeOptional so update can persist SQL NULL.
      this.Code = normalizeCodeOptional(this.Code);
    }
  }
}
