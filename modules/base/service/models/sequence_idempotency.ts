// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, SqlCompute } from '@/core/service';
import type { ModelCtor, RowOf } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import { type QueryCondition, type SoftDeleteOptions } from '@/core/service/api/query';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection } from '@/core/service/api/selection';
import { raiseDomainError } from '@/core/service/error';
import { getCurrentReq, getOrInitReqServiceState, withBypassDepths } from '@/core/service/api/context';
import { normalizeRefId, parseBigInt, parsePositiveInt } from '@/core/service/utils/normalization';
import { newBaseError, BaseErrCode, GrpcCode } from '../error';
import { _t, _lt } from '../i18n';
import Company from './company';
import Sequence from './sequence';
import { mapNormalizationToBase } from './_base_bridge';

const INTERNAL_WRITE_DEPTH_KEY = 'sequenceIdempotencyInternalWriteDepth';

function internalWriteState(): Record<string, unknown> | undefined {
  return getOrInitReqServiceState(getCurrentReq());
}

/** True while Sequence.Next or expiry cleanup is mutating issued-number rows. */
export function isSequenceIdempotencyInternalWrite(): boolean {
  return Number(internalWriteState()?.[INTERNAL_WRITE_DEPTH_KEY] || 0) > 0;
}

/** Allow Sequence.Next, expiry cleanup, and tests to mutate ledger rows on this request. */
export async function withSequenceIdempotencyInternalWrite<T>(fn: () => Promise<T>): Promise<T> {
  return withBypassDepths(internalWriteState(), [INTERNAL_WRITE_DEPTH_KEY], fn);
}

function assertInteractiveWriteDenied(): void {
  if (isSequenceIdempotencyInternalWrite()) return;
  throw newBaseError({
    code: BaseErrCode.FAILED_PRECONDITION,
    message: _t('Issued numbers are written by Sequence.Next', {
      scope: 'service/models/sequence_idempotency',
    }),
  }).withGrpcCode(GrpcCode.FailedPrecondition);
}

@Model('SequenceIdempotency', {
  companyField: 'CompanyId',
  orderBy: [{ field: 'CreatedAt', order: 'desc' }],
})
export default class SequenceIdempotency extends BaseModel {
  /**
   * Chrome title: the idempotency key (no Name column).
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'base.model.SequenceIdempotency.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<SequenceIdempotency>('DisplayName')
  sqlDisplayName() {
    return this.$sql.field('IdempotencyKey');
  }

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Company, onDelete: 'RESTRICT' },
    index: true,
    string: _lt('Company', { scope: 'base.model.SequenceIdempotency.fields' }),
  })
  CompanyId?: Company;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Sequence, onDelete: 'RESTRICT' },
    checkCompany: true,
    notNull: true,
    uniqueIndex: 'uidx_base_sequence_idem_seq_key',
    index: true,
    string: _lt('Sequence', { scope: 'base.model.SequenceIdempotency.fields' }),
  })
  SequenceId: Sequence;

  @Field({
    type: 'varchar',
    size: 100,
    notNull: true,
    string: _lt('Code Snapshot', { scope: 'base.model.SequenceIdempotency.fields' }),
  })
  CodeSnapshot: string;

  @Field({
    type: 'jsonobject',
    notNull: true,
    string: _lt('Format Snapshot', { scope: 'base.model.SequenceIdempotency.fields' }),
  })
  FormatSnapshot: Record<string, unknown>;

  @Field({
    type: 'varchar',
    size: 200,
    notNull: true,
    uniqueIndex: 'uidx_base_sequence_idem_seq_key',
    index: true,
    copy: false,
    string: _lt('Idempotency Key', { scope: 'base.model.SequenceIdempotency.fields' }),
  })
  IdempotencyKey: string;

  @Field({
    type: 'int',
    notNull: true,
    string: _lt('Count', { scope: 'base.model.SequenceIdempotency.fields' }),
  })
  Count: number;

  @Field({
    type: 'boolean',
    notNull: true,
    default: () => false,
    string: _lt('Dry Run', { scope: 'base.model.SequenceIdempotency.fields' }),
  })
  DryRun: boolean;

  @Field({
    type: 'bigint',
    notNull: true,
    copy: false,
    string: _lt('Start', { scope: 'base.model.SequenceIdempotency.fields' }),
  })
  RangeStart: bigint;

  @Field({
    type: 'bigint',
    notNull: true,
    copy: false,
    string: _lt('End', { scope: 'base.model.SequenceIdempotency.fields' }),
  })
  RangeEnd: bigint;

  @Field({
    type: 'varchar',
    size: 128,
    copy: false,
    string: _lt('Request Hash', { scope: 'base.model.SequenceIdempotency.fields' }),
  })
  RequestHash?: string;

  @Field({
    type: 'datetime',
    notNull: true,
    index: true,
    copy: false,
    string: _lt('Expires At', { scope: 'base.model.SequenceIdempotency.fields' }),
  })
  ExpiresAt: Date;

  private static async validateWriteEntity(values: SequenceIdempotency): Promise<void> {
    const sequenceId = normalizeRefId(values.SequenceId);
    if (!sequenceId) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('SequenceId is required', { scope: 'service/models/sequence_idempotency' }));
    }

    const count = mapNormalizationToBase(
      () => parsePositiveInt(values.Count),
      () => _t('Count must be an integer >= 1', { scope: 'service/models/sequence_idempotency' })
    );
    const rangeStart = mapNormalizationToBase(
      () => parseBigInt(values.RangeStart),
      () => _t('RangeStart must be a valid integer', { scope: 'service/models/sequence_idempotency' })
    );
    const rangeEnd = mapNormalizationToBase(
      () => parseBigInt(values.RangeEnd),
      () => _t('RangeEnd must be a valid integer', { scope: 'service/models/sequence_idempotency' })
    );
    const expectedRangeEnd = rangeStart + BigInt(count) - 1n;
    if (rangeEnd !== expectedRangeEnd) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('RangeEnd must equal RangeStart + Count - 1', { scope: 'service/models/sequence_idempotency' }));
    }

    const sequence = await Sequence.Browse(sequenceId, ['Id', 'CompanyId']);
    const sequenceCompanyId = normalizeRefId(sequence?.CompanyId);
    const companyId = normalizeRefId(values.CompanyId) ?? null;
    if (companyId !== sequenceCompanyId) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('CompanyId must match Sequence.CompanyId', { scope: 'service/models/sequence_idempotency' }));
    }
  }

  @Constraint<SequenceIdempotency>(['SequenceId', 'CompanyId', 'Count', 'RangeStart', 'RangeEnd'])
  async validateSequenceIdempotencyConstraint(): Promise<void> {
    await SequenceIdempotency.validateWriteEntity(this);
  }

  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F,
  ): Promise<any> {
    assertInteractiveWriteDenied();
    return super.Create(value as any, returnFields as any);
  }

  static override async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    query: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    assertInteractiveWriteDenied();
    return super.Update(query as any, values as any, returnFields as any, options);
  }

  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    assertInteractiveWriteDenied();
    return super.UpdateById(id, values as any, returnFields as any, options);
  }

  /** Deny interactive deletes; Sequence.Next cleanup uses the internal-write gate. */
  static override async Delete<C extends ModelCtor>(
    this: C,
    query: QueryCondition<RowOf<C>>,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    assertInteractiveWriteDenied();
    return super.Delete(query as any, options);
  }

  /** Deny interactive deletes by id. */
  static override async DeleteById<C extends ModelCtor>(
    this: C,
    id: string,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    assertInteractiveWriteDenied();
    return super.DeleteById(id, options);
  }

  /** Deny interactive restores of issued-number rows. */
  static override async Restore<C extends ModelCtor>(
    this: C,
    query: QueryCondition<RowOf<C>>,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    assertInteractiveWriteDenied();
    return super.Restore(query as any, options);
  }

  /** Deny interactive restores by id. */
  static override async RestoreById<C extends ModelCtor>(
    this: C,
    id: string,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    assertInteractiveWriteDenied();
    return super.RestoreById(id, options);
  }
}
