// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { raiseDomainError } from '@/core/service/error';
import { createTranslate } from '@/core/service/i18n';
import { condition } from '@/core/service/api/query';
import { asBigInt, isExpiredAt, assertOptionalNonEmptyString, parsePositiveInt } from '@/core/service/utils/normalization';
import { buildPaddedNumberItems, resolvePaddedNumberFormat } from '@/core/service/utils/format';
import { getBackendEnvPositiveInt } from '@/core/service/runtime/env/backend_env';
import { mapNormalizationToBase, assertCodeRequired } from './_base_bridge';
import { resolveSessionCompanyId } from './_company_scope';
import { buildSequenceIdempotencyPayload, buildSequenceNextResult } from './_sequence_next_payload';
import { newBaseError, BaseErrCode, GrpcCode } from '../error';
import type Sequence from './sequence';
import type SequenceIdempotency from './sequence_idempotency';
import type { SequenceNextItem, SequenceNextParams, SequenceNextResult } from './sequence';
import type { SequenceIdempotencyPayload } from './_sequence_next_payload';

const { _t } = createTranslate('base');

const IDEMPOTENCY_TTL_ENV_KEY = 'CHOYSUM_BASE_SEQUENCE_IDEMPOTENCY_TTL_DAYS';
const DEFAULT_IDEMPOTENCY_TTL_DAYS = 7;
const IDEMPOTENCY_KEY_MAX_LENGTH = 200;

type SequenceOps = {
  Search: (condition: unknown, options?: unknown) => Promise<Sequence[]>;
  Browse: (id: string, fields?: unknown) => Promise<Sequence | null | undefined>;
  Update: (condition: unknown, values: unknown, fields?: unknown) => Promise<unknown>;
};

function assertCount(count: unknown): number {
  const n = mapNormalizationToBase(
    () => parsePositiveInt(count),
    () => _t('Count must be an integer >= 1', { scope: 'service/models/_sequence_next' })
  );
  if (n > 1000) {
    raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('Count must be within 1..1000', { scope: 'service/models/_sequence_next' }));
  }
  return n;
}

function assertIdempotencyKey(key: unknown): string | undefined {
  return mapNormalizationToBase(
    () => assertOptionalNonEmptyString(key, { maxLength: IDEMPOTENCY_KEY_MAX_LENGTH }),
    err => {
      if (err.code === 'required') return _t('IdempotencyKey must be non-empty', { scope: 'service/models/_sequence_next' });
      if (err.code === 'string_too_long') return _t('IdempotencyKey is too long', { scope: 'service/models/_sequence_next' });
      return _t('IdempotencyKey is invalid', { scope: 'service/models/_sequence_next' });
    }
  );
}

async function findIdempotencyHit(sequenceId: string, idempotencyKey: string): Promise<SequenceIdempotency | undefined> {
  const { default: SequenceIdempotencyModel } = await import('./sequence_idempotency');
  const existing = await SequenceIdempotencyModel.Search(
    condition<SequenceIdempotency>({
      And: [
        ['SequenceId', '=', sequenceId],
        ['IdempotencyKey', '=', idempotencyKey],
      ],
    }),
    {
      limit: 1,
      fields: [
        'Id',
        'SequenceId',
        'CodeSnapshot',
        'FormatSnapshot',
        'IdempotencyKey',
        'Count',
        'DryRun',
        'RangeStart',
        'RangeEnd',
        'ExpiresAt',
      ],
    }
  );
  return existing?.[0] as SequenceIdempotency | undefined;
}

function buildItemsFromIdempotencyHit(seq: Sequence, hit: SequenceIdempotency, count: number): SequenceNextItem[] {
  const { prefix, suffix, padding } = resolvePaddedNumberFormat(hit?.FormatSnapshot, {
    prefix: seq.Prefix,
    suffix: seq.Suffix,
    padding: seq.Padding,
  });
  const start = asBigInt(hit?.RangeStart);
  return buildPaddedNumberItems(start, count, prefix, suffix, padding);
}

function assertIdempotencyRequestMatch(hit: SequenceIdempotency, count: number, dryRun: boolean): void {
  if (Number(hit?.Count) !== count || Boolean(hit?.DryRun) !== dryRun) {
    throw newBaseError({
      code: BaseErrCode.CONFLICT,
      message: _t('IdempotencyKey conflict with different request', { scope: 'service/models/_sequence_next' }),
    }).withGrpcCode(GrpcCode.Aborted);
  }
}

async function resolveSequence(model: SequenceOps, companyId: string | undefined, code: string): Promise<Sequence> {
  const company = String(companyId ?? '').trim();
  if (company) {
    const list = await model.Search(
      condition<Sequence>({
        And: [
          ['CompanyScopeKey', '=', company],
          ['Code', '=', code],
        ],
      }),
      {
        limit: 1,
        fields: [
          'Id',
          'CompanyId',
          'CompanyScopeKey',
          'Code',
          'Prefix',
          'Suffix',
          'Padding',
          'NextNumber',
          'IsActive',
          'UpdatedAt',
        ],
      }
    );
    if (list?.[0]) return list[0];
  }

  const global = await model.Search(
    condition<Sequence>({
      And: [
        ['CompanyScopeKey', '=', '__GLOBAL__'],
        ['Code', '=', code],
      ],
    }),
    {
      limit: 1,
      fields: [
        'Id',
        'CompanyId',
        'CompanyScopeKey',
        'Code',
        'Prefix',
        'Suffix',
        'Padding',
        'NextNumber',
        'IsActive',
        'UpdatedAt',
      ],
    }
  );
  if (global?.[0]) return global[0];

  throw newBaseError({
    code: BaseErrCode.SEQUENCE_NOT_FOUND,
    message: _t('Sequence not found for Code=%s', { scope: 'service/models/_sequence_next' }, code),
  }).withGrpcCode(GrpcCode.NotFound);
}

async function allocateRangeAtomic(
  model: SequenceOps,
  seq: Sequence,
  count: number
): Promise<{ rangeStart: bigint; rangeEnd: bigint }> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const current = attempt === 0 ? seq : await model.Browse(seq.Id, ['Id', 'NextNumber']);
    if (!current) {
      throw newBaseError({
        code: BaseErrCode.SEQUENCE_NOT_FOUND,
        message: _t('Sequence not found', { scope: 'service/models/_sequence_next' }),
      }).withGrpcCode(GrpcCode.NotFound);
    }
    const currentNext = asBigInt(current.NextNumber);
    const rangeStart = currentNext;
    const rangeEnd = currentNext + BigInt(count) - 1n;
    const nextNumber = rangeEnd + 1n;
    const cond = condition<Sequence>({
      And: [
        ['Id', '=', seq.Id],
        ['NextNumber', '=', currentNext.toString()],
      ],
    });

    const res = await model.Update(cond, { NextNumber: nextNumber.toString() }, ['Id', 'UpdatedAt', 'NextNumber']);
    if (Array.isArray(res) && res.length > 0) {
      return { rangeStart, rangeEnd };
    }
  }

  throw newBaseError({
    code: BaseErrCode.CONFLICT,
    message: _t('Sequence allocation conflicted; please retry', { scope: 'service/models/_sequence_next' }),
  }).withGrpcCode(GrpcCode.Aborted);
}

export async function nextSequence(model: SequenceOps, params: SequenceNextParams): Promise<SequenceNextResult> {
  const code = assertCodeRequired(params?.Code, { uppercase: false });
  const countRaw = params?.Count;
  const count = assertCount(countRaw === undefined || countRaw === null ? 1 : countRaw);
  const idemKey = assertIdempotencyKey(params?.IdempotencyKey);
  const dryRun = params?.DryRun === true;

  const companyId = resolveSessionCompanyId(params?.CompanyId);
  const seq = await resolveSequence(model, companyId || undefined, code);
  if (seq.IsActive !== true) {
    throw newBaseError({
      code: BaseErrCode.SEQUENCE_INACTIVE,
      message: _t('Sequence is inactive', { scope: 'service/models/_sequence_next' }),
    }).withGrpcCode(GrpcCode.FailedPrecondition);
  }

  const generatedAt = new Date().toISOString();
  let expiredIdempotencyHitId: string | undefined;

  // Idempotency hit path
  if (idemKey) {
    const hit = await findIdempotencyHit(seq.Id, idemKey);
    if (hit?.Id) {
      if (!isExpiredAt(hit.ExpiresAt)) {
        assertIdempotencyRequestMatch(hit, count, dryRun);
        const items = buildItemsFromIdempotencyHit(seq, hit, count);
        return buildSequenceNextResult(seq, items, generatedAt);
      }
      expiredIdempotencyHitId = String(hit.Id || '');
    }
  }

  // Dry-run path: preview only
  if (dryRun) {
    const cur = await model.Browse(seq.Id, ['Id', 'NextNumber']);
    if (!cur) {
      throw newBaseError({
        code: BaseErrCode.SEQUENCE_NOT_FOUND,
        message: _t('Sequence not found', { scope: 'service/models/_sequence_next' }),
      }).withGrpcCode(GrpcCode.NotFound);
    }
    const start = asBigInt(cur.NextNumber);
    const items = buildPaddedNumberItems(start, count, seq.Prefix, seq.Suffix, seq.Padding);
    return buildSequenceNextResult(seq, items, generatedAt);
  }

  // Allocate range
  const { rangeStart, rangeEnd } = await allocateRangeAtomic(model, seq, count);
  const items = buildPaddedNumberItems(rangeStart, count, seq.Prefix, seq.Suffix, seq.Padding);

  // Persist idempotency record (strong consistency)
  if (idemKey) {
    const { default: SequenceIdempotencyModel, withSequenceIdempotencyInternalWrite } = await import('./sequence_idempotency');
    const ttlDays = getBackendEnvPositiveInt(IDEMPOTENCY_TTL_ENV_KEY, DEFAULT_IDEMPOTENCY_TTL_DAYS);
    const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);
    const payload: SequenceIdempotencyPayload = buildSequenceIdempotencyPayload(seq, {
      idempotencyKey: idemKey,
      count,
      dryRun,
      rangeStart,
      rangeEnd,
      expiresAt,
    });
    const writePayload = payload as unknown as Partial<SequenceIdempotency>;

    if (expiredIdempotencyHitId) {
      try {
        await withSequenceIdempotencyInternalWrite(() =>
          SequenceIdempotencyModel.UpdateById(expiredIdempotencyHitId!, writePayload, ['Id'])
        );
        return buildSequenceNextResult(seq, items, generatedAt);
      } catch (replaceErr) {
        let replayHit: SequenceIdempotency | undefined;
        try {
          replayHit = await findIdempotencyHit(seq.Id, idemKey);
        } catch {
          throw replaceErr;
        }
        if (replayHit?.Id && !isExpiredAt(replayHit.ExpiresAt)) {
          assertIdempotencyRequestMatch(replayHit, count, dryRun);
          const replayItems = buildItemsFromIdempotencyHit(seq, replayHit, count);
          return buildSequenceNextResult(seq, replayItems, generatedAt);
        }
        throw replaceErr;
      }
    }

    try {
      await withSequenceIdempotencyInternalWrite(() => SequenceIdempotencyModel.Create(writePayload));
    } catch (err) {
      let hit: SequenceIdempotency | undefined;
      try {
        hit = await findIdempotencyHit(seq.Id, idemKey);
      } catch {
        throw err;
      }
      if (hit?.Id) {
        if (!isExpiredAt(hit.ExpiresAt)) {
          assertIdempotencyRequestMatch(hit, count, dryRun);
          const replayItems = buildItemsFromIdempotencyHit(seq, hit, count);
          return buildSequenceNextResult(seq, replayItems, generatedAt);
        }

        try {
          await withSequenceIdempotencyInternalWrite(() =>
            SequenceIdempotencyModel.UpdateById(String(hit.Id || ''), writePayload, ['Id'])
          );
        } catch (replaceErr) {
          let replayHit: SequenceIdempotency | undefined;
          try {
            replayHit = await findIdempotencyHit(seq.Id, idemKey);
          } catch {
            throw replaceErr;
          }
          if (replayHit?.Id && !isExpiredAt(replayHit.ExpiresAt)) {
            assertIdempotencyRequestMatch(replayHit, count, dryRun);
            const replayItems = buildItemsFromIdempotencyHit(seq, replayHit, count);
            return buildSequenceNextResult(seq, replayItems, generatedAt);
          }
          throw replaceErr;
        }
        return buildSequenceNextResult(seq, items, generatedAt);
      }
      throw err;
    }
  }

  return buildSequenceNextResult(seq, items, generatedAt);
}
