// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Decimal, Field, Model, lockRowsById } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import { assertDecimalDigits, toPositiveDecimal } from '@/core/service/utils/normalization';
import { raiseDomainError } from '@/core/service/error';
import { BaseErrCode } from '../error';
import { _t, _lt } from '../i18n';
import { mapNormalizationToBase, assertCodeRequired } from './_base_bridge';
import { convertCurrency } from './_currency_convert';
import {
  assertCurrenciesCanDeactivate,
  assertCurrencyCanDeactivate,
  isCurrencyIsActiveInternalWrite,
  loadCurrencyActiveRows,
  normalizeCurrencyIds,
  withCurrencyIsActiveInternalWrite,
} from './_currency_activate';
import ExchangeRate from './exchange_rate';

/** Activate command envelope (gRPC: base.Currency/Activate). */
export type CurrencyActivateReq = {
  Ids: string[];
};

/** One currency after Activate: it can be chosen on companies, countries, and rates. */
export type CurrencyActivateRecord = {
  Id: string;
  Code: string;
  IsActive: true;
};

/** Activate result in the same order as the request Ids. */
export type CurrencyActivateResp = {
  Records: CurrencyActivateRecord[];
};

/** Deactivate command envelope (gRPC: base.Currency/Deactivate). */
export type CurrencyDeactivateReq = {
  Ids: string[];
};

/** One currency after Deactivate: it stays on file but cannot be chosen on new documents. */
export type CurrencyDeactivateRecord = {
  Id: string;
  Code: string;
  IsActive: false;
};

/** Deactivate result in the same order as the request Ids. */
export type CurrencyDeactivateResp = {
  Records: CurrencyDeactivateRecord[];
};

export type CurrencyConvertRatePolicy = {
  Mode?: 'exact' | 'latest_before';
  AllowFallbackToGlobal?: boolean;
};

export type CurrencyConvertRounding = {
  Mode?: 'currency' | 'none';
  ToDecimalDigitsOverride?: number;
};

export type CurrencyConvertRateUsedSide = {
  CurrencyId: string;
  Date: string;
  Rate: Decimal;
};

export type CurrencyConvertParams = {
  CompanyId?: string;
  Date: string;
  Amount: Decimal | string;
  FromCurrencyId: string;
  ToCurrencyId: string;
  RatePolicy?: CurrencyConvertRatePolicy;
  Rounding?: CurrencyConvertRounding;
};

export type CurrencyConvertResult = {
  Amount: Decimal;
  RateUsed?: { From?: CurrencyConvertRateUsedSide; To?: CurrencyConvertRateUsedSide };
  Warnings?: string[];
};

@Model('Currency', {
  orderBy: [
    { field: 'IsActive', order: 'desc' },
    { field: 'Code', order: 'asc' },
  ],
})
export default class Currency extends BaseModel {
  @Field({
    type: 'varchar',
    size: 100,
    notNull: true,
    translate: true,
    index: 'trigram',
    string: _lt('Name', { scope: 'base.model.Currency.fields' }),
  })
  Name: string;

  @Field({
    type: 'varchar',
    size: 8,
    notNull: true,
    unique: true,
    index: true,
    string: _lt('Code', { scope: 'base.model.Currency.fields' }),
    help: _lt('ISO 4217 code (e.g. USD, EUR).', { scope: 'base.model.Currency.fields' }),
  })
  Code: string;

  @Field({
    type: 'varchar',
    size: 16,
    string: _lt('Symbol', { scope: 'base.model.Currency.fields' }),
  })
  Symbol?: string;

  @Field({
    type: 'int',
    notNull: true,
    default: () => 2,
    string: _lt('Decimal Digits', { scope: 'base.model.Currency.fields' }),
    help: _lt('Decimal places used when rounding amounts in this currency.', {
      scope: 'base.model.Currency.fields',
    }),
  })
  DecimalDigits: number;

  @Field({
    type: 'decimal',
    notNull: true,
    string: _lt('Rounding Precision', { scope: 'base.model.Currency.fields' }),
    help: _lt('Smallest rounding increment; must be greater than zero.', {
      scope: 'base.model.Currency.fields',
    }),
  })
  Rounding: Decimal;

  @Field({
    type: 'boolean',
    notNull: true,
    default: () => true,
    index: true,
    string: _lt('Active', { scope: 'base.model.Currency.fields' }),
    help: _lt('Inactive currencies stay on file but cannot be chosen on companies, countries, or rates. After create, change this with Activate or Deactivate.', {
      scope: 'base.model.Currency.fields',
    }),
  })
  IsActive: boolean;

  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => ExchangeRate, inverseField: 'CurrencyId' },
    string: _lt('Rates', { scope: 'base.model.Currency.fields' }),
  })
  Rates?: ExchangeRate[];

  @Constraint<Currency>(['Code', 'DecimalDigits', 'Rounding', 'IsActive'])
  async validateCurrencyConstraint(): Promise<void> {
    this.Code = assertCodeRequired(this.Code as string);
    this.DecimalDigits = mapNormalizationToBase(
      () => assertDecimalDigits(this.DecimalDigits),
      err =>
        err.code === 'required'
          ? _t('DecimalDigits is required', { scope: 'service/models/currency' })
          : _t('DecimalDigits must be a non-negative integer', { scope: 'service/models/currency' })
    );
    this.Rounding = mapNormalizationToBase(
      () => toPositiveDecimal(this.Rounding),
      err =>
        err.code === 'non_positive_decimal'
          ? _t('Rounding must be greater than 0', { scope: 'service/models/currency' })
          : _t('Rounding must be a valid decimal', { scope: 'service/models/currency' })
    );

    // After create, IsActive flips only via Activate/Deactivate.
    const currentId = String(this.Id || '').trim();
    if (!currentId) return;
    const existingRows = await Currency.Search(['Id', '=', currentId], { fields: ['IsActive'], limit: 1 });
    if (!existingRows?.length) return;
    const prevActive = Boolean(existingRows[0]?.IsActive);
    if (this.IsActive !== undefined && Boolean(this.IsActive) !== prevActive) {
      if (!isCurrencyIsActiveInternalWrite(currentId)) {
        raiseDomainError(
          'base',
          BaseErrCode.INVALID_ARGUMENT,
          _t('Use Currency.Activate or Currency.Deactivate to change active state', {
            scope: 'service/models/currency',
          }),
        );
      }
    }
    if (this.IsActive === false && prevActive) {
      await assertCurrencyCanDeactivate(currentId);
    }
  }

  /**
   * Make currencies available on companies, countries, and rates (sets IsActive=true).
   * gRPC: base.Currency/Activate
   */
  public static async Activate(req: CurrencyActivateReq): Promise<CurrencyActivateResp> {
    const ids = normalizeCurrencyIds(req?.Ids);
    if (!ids.length) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('Ids is required', { scope: 'service/models/currency' }));
    }
    await lockRowsById(this, ids);
    await loadCurrencyActiveRows(ids);
    const byId = new Map<string, CurrencyActivateRecord>();
    for (const id of ids) {
      byId.set(id, await withCurrencyIsActiveInternalWrite(id, async () => {
        const row = await this.Browse(id, ['Id', 'Code', 'IsActive'] as const);
        if (!row) {
          raiseDomainError('base', BaseErrCode.NOT_FOUND, _t('Currency not found', { scope: 'service/models/currency' }));
        }
        const updated = await this.UpdateById(id, { IsActive: true } as Partial<Currency>, ['Id', 'Code', 'IsActive'] as const);
        return {
          Id: String((updated as Currency).Id || id),
          Code: String((updated as Currency).Code || (row as Currency).Code || ''),
          IsActive: true as const,
        };
      }));
    }
    return { Records: ids.map(id => byId.get(id)!) };
  }

  /**
   * Keep currencies on file but stop them from being chosen on new documents (sets IsActive=false).
   * gRPC: base.Currency/Deactivate
   */
  public static async Deactivate(req: CurrencyDeactivateReq): Promise<CurrencyDeactivateResp> {
    const ids = normalizeCurrencyIds(req?.Ids);
    if (!ids.length) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('Ids is required', { scope: 'service/models/currency' }));
    }
    await lockRowsById(this, ids);
    await loadCurrencyActiveRows(ids);
    await assertCurrenciesCanDeactivate(ids);
    const byId = new Map<string, CurrencyDeactivateRecord>();
    for (const id of ids) {
      byId.set(id, await withCurrencyIsActiveInternalWrite(id, async () => {
        const row = await this.Browse(id, ['Id', 'Code', 'IsActive'] as const);
        if (!row) {
          raiseDomainError('base', BaseErrCode.NOT_FOUND, _t('Currency not found', { scope: 'service/models/currency' }));
        }
        const updated = await this.UpdateById(id, { IsActive: false } as Partial<Currency>, ['Id', 'Code', 'IsActive'] as const);
        return {
          Id: String((updated as Currency).Id || id),
          Code: String((updated as Currency).Code || (row as Currency).Code || ''),
          IsActive: false as const,
        };
      }));
    }
    return { Records: ids.map(id => byId.get(id)!) };
  }

  public static async Convert(params: CurrencyConvertParams): Promise<CurrencyConvertResult> {
    return convertCurrency(this as unknown as Parameters<typeof convertCurrency>[0], params);
  }
}
