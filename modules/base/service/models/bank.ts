// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, lockRowsById } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import { raiseDomainError } from '@/core/service/error';
import { BaseErrCode } from '../error';
import { _t, _lt } from '../i18n';
import Address from './address';
import Country from './country';
import { normalizeCodeOptional } from './_base_bridge';
import {
  activateCatalogRows,
  assertCatalogIsActiveWriteAllowed,
  deactivateCatalogRows,
  normalizeCatalogIds,
} from './_catalog_activate';
import { assertBankCanDeactivate, assertBanksCanDeactivate, bankIsActiveGate } from './_bank_activate';

/** Activate command envelope (gRPC: base.Bank/Activate). */
export type BankActivateReq = {
  Ids: string[];
};

/** One bank after Activate. Code falls back to Name when the bank has no code. */
export type BankActivateRecord = {
  Id: string;
  Code: string;
  IsActive: true;
};

/** Activate result in the same order as the request Ids. */
export type BankActivateResp = {
  Records: BankActivateRecord[];
};

/** Deactivate command envelope (gRPC: base.Bank/Deactivate). */
export type BankDeactivateReq = {
  Ids: string[];
};

/** One bank after Deactivate. */
export type BankDeactivateRecord = {
  Id: string;
  Code: string;
  IsActive: false;
};

/** Deactivate result in the same order as the request Ids. */
export type BankDeactivateResp = {
  Records: BankDeactivateRecord[];
};

@Model('Bank', {
  orderBy: [
    { field: 'IsActive', order: 'desc' },
    { field: 'Name', order: 'asc' },
  ],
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
    type: 'boolean',
    notNull: true,
    default: () => true,
    index: true,
    string: _lt('Active', { scope: 'base.model.Bank.fields' }),
    help: _lt('Inactive banks stay on file but cannot be chosen on company bank accounts. After create, change this with Activate or Deactivate.', {
      scope: 'base.model.Bank.fields',
    }),
  })
  IsActive: boolean;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Address, onDelete: 'RESTRICT' },
    index: true,
    string: _lt('Address', { scope: 'base.model.Bank.fields' }),
  })
  AddressId?: Address;

  @Constraint<Bank>(['Code', 'IsActive'])
  async validateBankConstraint(): Promise<void> {
    if (this.Code != null) {
      // Preserve null from normalizeCodeOptional so update can persist SQL NULL.
      this.Code = normalizeCodeOptional(this.Code);
    }

    const currentId = String(this.Id || '').trim();
    if (!currentId) return;
    const existingRows = await Bank.Search(['Id', '=', currentId], { fields: ['IsActive'], limit: 1 });
    if (!existingRows?.length) return;
    const prevActive = Boolean(existingRows[0]?.IsActive);
    assertCatalogIsActiveWriteAllowed({
      currentId,
      nextIsActive: this.IsActive,
      prevActive,
      isInternalWrite: id => bankIsActiveGate.isInternalWrite(id),
      message: _t('Use Bank.Activate or Bank.Deactivate to change active state', { scope: 'service/models/bank' }),
    });
    if (this.IsActive === false && prevActive) {
      await assertBankCanDeactivate(currentId);
    }
  }

  /** Make banks available on company bank accounts (sets IsActive=true). gRPC: base.Bank/Activate */
  public static async Activate(req: BankActivateReq): Promise<BankActivateResp> {
    const ids = normalizeCatalogIds(req?.Ids);
    if (!ids.length) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('Ids is required', { scope: 'service/models/bank' }));
    }
    await lockRowsById(this, ids);
    const Records = await activateCatalogRows({
      model: this as any,
      ids,
      gate: bankIsActiveGate,
      notFoundMessage: _t('Bank not found', { scope: 'service/models/bank' }),
      fields: ['Id', 'Code', 'Name', 'IsActive'],
    });
    return { Records };
  }

  /** Keep banks on file but stop them from being chosen on new accounts (sets IsActive=false). gRPC: base.Bank/Deactivate */
  public static async Deactivate(req: BankDeactivateReq): Promise<BankDeactivateResp> {
    const ids = normalizeCatalogIds(req?.Ids);
    if (!ids.length) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('Ids is required', { scope: 'service/models/bank' }));
    }
    await lockRowsById(this, ids);
    const Records = await deactivateCatalogRows({
      model: this as any,
      ids,
      gate: bankIsActiveGate,
      notFoundMessage: _t('Bank not found', { scope: 'service/models/bank' }),
      fields: ['Id', 'Code', 'Name', 'IsActive'],
      beforeDeactivate: assertBanksCanDeactivate,
    });
    return { Records };
  }
}
