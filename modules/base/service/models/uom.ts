// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Decimal, Field, Model, lockRowsById } from '@/core/service';
import type { ModelCtor, RowOf } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import type { Insertable } from '@/core/service/api/input';
import type { FieldSelection } from '@/core/service/api/selection';
import { condition } from '@/core/service/api/query';
import { toPositiveDecimal } from '@/core/service/utils/normalization';
import { raiseDomainError } from '@/core/service/error';
import { BaseErrCode } from '../error';
import { _t, _lt } from '../i18n';
import UoMCategory from './uom_category';
import { fail, mapNormalizationToBase, assertRequiredTranslatedText, assertRefId } from './_base_bridge';
import { convertUoM } from './_uom_convert';
import {
  activateCatalogRows,
  assertCatalogIsActiveWriteAllowed,
  deactivateCatalogRows,
  normalizeCatalogIds,
} from './_catalog_activate';
import {
  assertUoMCanDeactivate,
  assertUoMsCanDeactivate,
  uomIsActiveGate,
} from './_uom_activate';

/** Activate command envelope (gRPC: base.UoM/Activate). */
export type UoMActivateReq = {
  Ids: string[];
};

/** One unit after Activate. Code is the unit Name. */
export type UoMActivateRecord = {
  Id: string;
  Code: string;
  IsActive: true;
};

/** Activate result in the same order as the request Ids. */
export type UoMActivateResp = {
  Records: UoMActivateRecord[];
};

/** Deactivate command envelope (gRPC: base.UoM/Deactivate). */
export type UoMDeactivateReq = {
  Ids: string[];
};

/** One unit after Deactivate. Code is the unit Name. */
export type UoMDeactivateRecord = {
  Id: string;
  Code: string;
  IsActive: false;
};

/** Deactivate result in the same order as the request Ids. */
export type UoMDeactivateResp = {
  Records: UoMDeactivateRecord[];
};

export type UoMConvertParams = {
  Amount: Decimal | string;
  FromUoMId: string;
  ToUoMId: string;
};

export type UoMConvertResult = {
  Amount: Decimal;
};

@Model('UoM', {
  orderBy: [
    { field: 'IsActive', order: 'desc' },
    { field: 'Name', order: 'asc' },
  ],
})
export default class UoM extends BaseModel {
  @Field({
    type: 'varchar',
    size: 100,
    notNull: true,
    translate: true,
    index: 'trigram',
    string: _lt('Name', { scope: 'base.model.UoM.fields' }),
  })
  Name: string;

  @Field({
    type: 'varchar',
    size: 24,
    string: _lt('Symbol', { scope: 'base.model.UoM.fields' }),
  })
  Symbol?: string;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => UoMCategory, onDelete: 'RESTRICT' },
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_base_uom_category_reference_slot',
    string: _lt('Category', { scope: 'base.model.UoM.fields' }),
  })
  CategoryId: UoMCategory;

  @Field({
    type: 'boolean',
    notNull: true,
    default: () => false,
    string: _lt('Reference Unit', { scope: 'base.model.UoM.fields' }),
    help: _lt('One reference unit per category; its factor must be 1.', {
      scope: 'base.model.UoM.fields',
    }),
  })
  IsReference: boolean;

  /**
   * Atomic "one reference per category" slot.
   * `__REF__` when IsReference; null otherwise (NULL values do not collide under UNIQUE).
   */
  @Field({
    type: 'varchar',
    size: 16,
    uniqueIndex: 'uidx_base_uom_category_reference_slot',
  })
  ReferenceSlotKey?: string | null;

  @Field({
    type: 'decimal',
    notNull: true,
    string: _lt('Conversion Factor', { scope: 'base.model.UoM.fields' }),
    help: _lt('Multiplier to convert this unit to the category reference unit.', {
      scope: 'base.model.UoM.fields',
    }),
  })
  Factor: Decimal;

  @Field({
    type: 'decimal',
    string: _lt('Rounding', { scope: 'base.model.UoM.fields' }),
    help: _lt('Optional rounding increment after conversion. Empty keeps full precision.', {
      scope: 'base.model.UoM.fields',
    }),
  })
  Rounding?: Decimal | null;

  @Field({
    type: 'boolean',
    notNull: true,
    default: () => true,
    index: true,
    string: _lt('Active', { scope: 'base.model.UoM.fields' }),
    help: _lt('Inactive units stay on file but cannot be chosen on documents. After create, change this with Activate or Deactivate.', {
      scope: 'base.model.UoM.fields',
    }),
  })
  IsActive: boolean;

  private static async ensureCategoryReferenceInvariant(categoryId: string, isReference: boolean, currentId?: string): Promise<void> {
    const refs = await this.Search(
      condition<UoM>({
        And: [
          ['CategoryId', '=', categoryId],
          ['IsReference', '=', true],
        ],
      }),
      { fields: ['Id'], limit: 2 }
    );
    const refsExcludingCurrent = (refs || []).filter(item => String(item?.Id || '') !== String(currentId || ''));

    if (isReference) {
      if (refsExcludingCurrent.length > 0) {
        fail(_t('Each UoM category can only have one reference unit', { scope: 'service/models/uom' }));
      }
      return;
    }

    if (refsExcludingCurrent.length === 0) {
      fail(_t('Each UoM category must have one reference unit', { scope: 'service/models/uom' }));
    }
  }

  private static async validateEntity(values: {
    Name?: unknown;
    CategoryId?: unknown;
    IsReference?: unknown;
    Factor?: unknown;
    Rounding?: unknown;
    ReferenceSlotKey?: unknown;
  }, currentId?: string): Promise<void> {
    const name = assertRequiredTranslatedText(values.Name, 'Name');
    const categoryId = assertRefId(values.CategoryId, 'CategoryId');

    const isRef = values.IsReference === true;
    const factor = mapNormalizationToBase(
      () => toPositiveDecimal(values.Factor),
      err =>
        err.code === 'non_positive_decimal'
          ? _t('Factor must be greater than 0', { scope: 'service/models/uom' })
          : _t('Factor must be a valid decimal', { scope: 'service/models/uom' })
    );
    if (isRef && !factor.eq(1)) {
      fail(_t('Reference UoM must have Factor = 1', { scope: 'service/models/uom' }));
    }

    if (values.Rounding !== undefined && values.Rounding !== null && values.Rounding !== '') {
      values.Rounding = mapNormalizationToBase(
        () => toPositiveDecimal(values.Rounding),
        err =>
          err.code === 'non_positive_decimal'
            ? _t('Rounding must be greater than 0', { scope: 'service/models/uom' })
            : _t('Rounding must be a valid decimal', { scope: 'service/models/uom' })
      );
    } else {
      values.Rounding = null;
    }

    values.CategoryId = categoryId;
    values.Name = name;
    values.IsReference = isRef;
    values.Factor = factor;
    // DB unique (CategoryId, ReferenceSlotKey) makes concurrent reference creates fail atomically.
    values.ReferenceSlotKey = isRef ? '__REF__' : null;

    await this.ensureCategoryReferenceInvariant(categoryId, isRef, currentId);
  }

  @Constraint<UoM>(['Name', 'CategoryId', 'IsReference', 'Factor', 'Rounding', 'ReferenceSlotKey', 'IsActive'])
  async validateUoMConstraint(): Promise<void> {
    const currentId = String(this.Id || '').trim() || undefined;
    await UoM.validateEntity(this, currentId);

    if (!currentId) return;
    const existingRows = await UoM.Search(['Id', '=', currentId], { fields: ['IsActive'], limit: 1 });
    if (!existingRows?.length) return;
    const prevActive = Boolean(existingRows[0]?.IsActive);
    assertCatalogIsActiveWriteAllowed({
      currentId,
      nextIsActive: this.IsActive,
      prevActive,
      isInternalWrite: id => uomIsActiveGate.isInternalWrite(id),
      message: _t('Use UoM.Activate or UoM.Deactivate to change active state', { scope: 'service/models/uom' }),
    });
    if (this.IsActive === false && prevActive) {
      await assertUoMCanDeactivate(currentId);
    }
  }

  /** Make units available on documents (sets IsActive=true). gRPC: base.UoM/Activate */
  public static async Activate(req: UoMActivateReq): Promise<UoMActivateResp> {
    const ids = normalizeCatalogIds(req?.Ids);
    if (!ids.length) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('Ids is required', { scope: 'service/models/uom' }));
    }
    await lockRowsById(this, ids);
    const Records = await activateCatalogRows({
      model: this as any,
      ids,
      gate: uomIsActiveGate,
      notFoundMessage: _t('UoM not found', { scope: 'service/models/uom' }),
      fields: ['Id', 'Name', 'IsActive'],
    });
    return { Records };
  }

  /** Keep units on file but stop them from being chosen (sets IsActive=false). gRPC: base.UoM/Deactivate */
  public static async Deactivate(req: UoMDeactivateReq): Promise<UoMDeactivateResp> {
    const ids = normalizeCatalogIds(req?.Ids);
    if (!ids.length) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('Ids is required', { scope: 'service/models/uom' }));
    }
    await lockRowsById(this, ids);
    const Records = await deactivateCatalogRows({
      model: this as any,
      ids,
      gate: uomIsActiveGate,
      notFoundMessage: _t('UoM not found', { scope: 'service/models/uom' }),
      fields: ['Id', 'Name', 'IsActive'],
      beforeDeactivate: assertUoMsCanDeactivate,
    });
    return { Records };
  }

  /**
   * Create reference units before conversion units.
   * CreateMany validates the whole batch before insert, so a non-reference row
   * cannot see a sibling reference created in the same call.
   */
  static override async CreateMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    values: Partial<Insertable<RowOf<C>>>[],
    returnFields?: F,
  ): Promise<any> {
    const rows = values || [];
    if (rows.length <= 1) return super.CreateMany(rows as any, returnFields as any);

    const refIndexes: number[] = [];
    const otherIndexes: number[] = [];
    rows.forEach((row, index) => {
      if ((row as { IsReference?: unknown })?.IsReference === true) refIndexes.push(index);
      else otherIndexes.push(index);
    });
    if (!refIndexes.length || !otherIndexes.length) {
      return super.CreateMany(rows as any, returnFields as any);
    }

    const created: any[] = new Array(rows.length);
    const refs = await super.CreateMany(refIndexes.map(index => rows[index]) as any, returnFields as any);
    refIndexes.forEach((index, i) => {
      created[index] = refs[i];
    });
    const others = await super.CreateMany(otherIndexes.map(index => rows[index]) as any, returnFields as any);
    otherIndexes.forEach((index, i) => {
      created[index] = others[i];
    });
    return created;
  }

  /** Convert an amount between two units in the same category. */
  public static async Convert(params: UoMConvertParams): Promise<UoMConvertResult> {
    return convertUoM(this as unknown as Parameters<typeof convertUoM>[0], params);
  }
}
