// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, lockRowsById } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import { _t, _lt } from '../i18n';
import { raiseDomainError } from '@/core/service/error';
import { BaseErrCode } from '../error';
import Company from './company';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { assertCodeRequired } from './_base_bridge';
import { nextSequence } from './_sequence_next';
import { cleanupSequenceIdempotency } from './_sequence_cleanup';
import {
  activateCatalogRows,
  assertCatalogIsActiveWriteAllowed,
  deactivateCatalogRows,
  normalizeCatalogIds,
} from './_catalog_activate';
import { assertSequencesCanActivate, sequenceIsActiveGate } from './_sequence_activate';

/** Activate command envelope (gRPC: base.Sequence/Activate). */
export type SequenceActivateReq = {
  Ids: string[];
};

/** One sequence after Activate. */
export type SequenceActivateRecord = {
  Id: string;
  Code: string;
  IsActive: true;
};

/** Activate result in the same order as the request Ids. */
export type SequenceActivateResp = {
  Records: SequenceActivateRecord[];
};

/** Deactivate command envelope (gRPC: base.Sequence/Deactivate). */
export type SequenceDeactivateReq = {
  Ids: string[];
};

/** One sequence after Deactivate. */
export type SequenceDeactivateRecord = {
  Id: string;
  Code: string;
  IsActive: false;
};

/** Deactivate result in the same order as the request Ids. */
export type SequenceDeactivateResp = {
  Records: SequenceDeactivateRecord[];
};

export type SequenceNextParams = {
  CompanyId?: string;
  Code: string;
  Count?: number;
  IdempotencyKey?: string;
  DryRun?: boolean;
};

export type SequenceNextItem = { Value: string; Number: number };

/** Public Sequence.Next snapshot: format fields used to interpret Items[].Value. */
export type SequenceNextPublic = Pick<Sequence, 'Id' | 'Code' | 'Prefix' | 'Suffix' | 'Padding'>;

export type SequenceNextResult = {
  Items: SequenceNextItem[];
  Sequence: SequenceNextPublic;
  GeneratedAt: string;
};

export type SequenceCleanExpiredIdempotencyResult = { Deleted: number };

function failPadding(): never {
  raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('Padding must be a non-negative integer', { scope: 'service/models/sequence' }));
}

@Model('Sequence', {
  companyField: 'CompanyId',
  orderBy: [
    { field: 'IsActive', order: 'desc' },
    { field: 'Name', order: 'asc' },
  ],
})
export default class Sequence extends BaseModel {
  @Field({
    type: 'varchar',
    size: 100,
    notNull: true,
    translate: true,
    index: 'trigram',
    string: _lt('Name', { scope: 'base.model.Sequence.fields' }),
  })
  Name: string;

  @Field({
    type: 'varchar',
    size: 100,
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_base_sequence_scope_code',
    string: _lt('Code', { scope: 'base.model.Sequence.fields' }),
    help: _lt('Stable sequence code; unique per company or globally.', {
      scope: 'base.model.Sequence.fields',
    }),
  })
  Code: string;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Company, onDelete: 'RESTRICT' },
    index: true,
    string: _lt('Company', { scope: 'base.model.Sequence.fields' }),
    help: _lt('Leave empty for a global sequence shared by all companies.', {
      scope: 'base.model.Sequence.fields',
    }),
  })
  CompanyId?: Company;

  @Field({
    type: 'varchar',
    size: 20,
    notNull: true,
    default: () => '__GLOBAL__',
    index: true,
    uniqueIndex: 'uidx_base_sequence_scope_code',
  })
  CompanyScopeKey: string;

  @Field({
    type: 'varchar',
    size: 64,
    string: _lt('Prefix', { scope: 'base.model.Sequence.fields' }),
    help: _lt('Literal text prepended to the generated number.', {
      scope: 'base.model.Sequence.fields',
    }),
  })
  Prefix?: string;

  @Field({
    type: 'varchar',
    size: 64,
    string: _lt('Suffix', { scope: 'base.model.Sequence.fields' }),
    help: _lt('Literal text appended to the generated number.', {
      scope: 'base.model.Sequence.fields',
    }),
  })
  Suffix?: string;

  @Field({
    type: 'int',
    notNull: true,
    default: () => 5,
    string: _lt('Padding Length', { scope: 'base.model.Sequence.fields' }),
    help: _lt('Zero-padded numeric width between prefix and suffix.', {
      scope: 'base.model.Sequence.fields',
    }),
  })
  Padding: number;

  @Field({
    type: 'bigint',
    notNull: true,
    default: () => 1,
    copy: false,
    tracking: true,
    string: _lt('Next Number', { scope: 'base.model.Sequence.fields' }),
    help: _lt('Next issued number; lowering it may reuse already-assigned values.', {
      scope: 'base.model.Sequence.fields',
    }),
  })
  NextNumber: bigint;

  @Field({
    type: 'boolean',
    notNull: true,
    default: () => true,
    index: true,
    string: _lt('Active', { scope: 'base.model.Sequence.fields' }),
    help: _lt('Inactive sequences stay on file but cannot issue new numbers. After create, change this with Activate or Deactivate.', {
      scope: 'base.model.Sequence.fields',
    }),
  })
  IsActive: boolean;

  @Constraint<Sequence>(['Code', 'CompanyId', 'Padding', 'IsActive'])
  async validateSequenceConstraint(): Promise<void> {
    this.Code = assertCodeRequired(this.Code, { uppercase: false });
    if (this.Padding === null || this.Padding === undefined || String(this.Padding).trim() === '') {
      failPadding();
    }
    const padding = Number(this.Padding);
    if (!Number.isInteger(padding) || padding < 0) {
      failPadding();
    }
    this.Padding = padding;
    // CompanyScopeKey is always derived from CompanyId.
    this.CompanyScopeKey = normalizeRefId(this.CompanyId) || '__GLOBAL__';

    const currentId = String(this.Id || '').trim();
    if (!currentId) return;
    const existingRows = await Sequence.Search(['Id', '=', currentId], { fields: ['IsActive'], limit: 1 });
    if (!existingRows?.length) return;
    const prevActive = Boolean(existingRows[0]?.IsActive);
    assertCatalogIsActiveWriteAllowed({
      currentId,
      nextIsActive: this.IsActive,
      prevActive,
      isInternalWrite: id => sequenceIsActiveGate.isInternalWrite(id),
      message: _t('Use Sequence.Activate or Sequence.Deactivate to change active state', { scope: 'service/models/sequence' }),
    });
  }

  /** Make sequences available to issue numbers (sets IsActive=true). gRPC: base.Sequence/Activate */
  public static async Activate(req: SequenceActivateReq): Promise<SequenceActivateResp> {
    const ids = normalizeCatalogIds(req?.Ids);
    if (!ids.length) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('Ids is required', { scope: 'service/models/sequence' }));
    }
    await lockRowsById(this, ids);
    const Records = await activateCatalogRows({
      model: this as any,
      ids,
      gate: sequenceIsActiveGate,
      notFoundMessage: _t('Sequence not found', { scope: 'service/models/sequence' }),
      fields: ['Id', 'Code', 'IsActive'],
      extraFields: ['CompanyId'],
      beforeActivate: assertSequencesCanActivate,
    });
    return { Records };
  }

  /** Keep sequences on file but stop them from issuing numbers (sets IsActive=false). gRPC: base.Sequence/Deactivate */
  public static async Deactivate(req: SequenceDeactivateReq): Promise<SequenceDeactivateResp> {
    const ids = normalizeCatalogIds(req?.Ids);
    if (!ids.length) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('Ids is required', { scope: 'service/models/sequence' }));
    }
    await lockRowsById(this, ids);
    const Records = await deactivateCatalogRows({
      model: this as any,
      ids,
      gate: sequenceIsActiveGate,
      notFoundMessage: _t('Sequence not found', { scope: 'service/models/sequence' }),
      fields: ['Id', 'Code', 'IsActive'],
    });
    return { Records };
  }

  public static async Next(params: SequenceNextParams): Promise<SequenceNextResult> {
    return nextSequence(this as unknown as Parameters<typeof nextSequence>[0], params);
  }

  /**
   * Worker routing target that deletes expired issued-number ledger rows.
   * Interactive roles cannot call this method.
   */
  private static async CleanExpiredIdempotency(nowISO?: string): Promise<SequenceCleanExpiredIdempotencyResult> {
    return cleanupSequenceIdempotency(nowISO);
  }
}
