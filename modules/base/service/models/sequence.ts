// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import { _t, _lt } from '../i18n';
import { raiseDomainError } from '@/core/service/error';
import { BaseErrCode } from '../error';
import Company from './company';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { assertCodeRequired } from './_base_bridge';
import { nextSequence } from './_sequence_next';
import { cleanupSequenceIdempotency } from './_sequence_cleanup';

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
    help: _lt('Inactive sequences stay on file but cannot issue new numbers.', {
      scope: 'base.model.Sequence.fields',
    }),
  })
  IsActive: boolean;

  @Constraint<Sequence>(['Code', 'CompanyId', 'Padding'])
  validateSequenceConstraint(): void {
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
