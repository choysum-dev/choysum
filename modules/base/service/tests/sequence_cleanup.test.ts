// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ChoysumError } from '@/core/service/error';
import { withContext as withModelContext } from '@/core/service/api/context';

import Company from '@/base/service/models/company';
import Currency from '@/base/service/models/currency';
import Sequence from '@/base/service/models/sequence';
import SequenceIdempotency, { withSequenceIdempotencyInternalWrite } from '@/base/service/models/sequence_idempotency';
import { cleanupSequenceIdempotency } from '@/base/service/models/_sequence_cleanup';

import { companyCode8, currencyCode3, uid } from './_helpers';

async function createCompanyForSequence(): Promise<string> {
  const currency = await Currency.Create(
    {
      Name: uid('SeqCleanupCurrency'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  const company = await Company.Create(
    {
      Name: uid('SeqCleanupCompany'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: (currency as any).Id,
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  return String((company as any).Id);
}

async function expectBaseInvalidArgument(fn: () => Promise<any>): Promise<void> {
  try {
    await fn();
    throw new Error('expected InvalidArgument error');
  } catch (err) {
    expect(err instanceof ChoysumError).toBe(true);
    const oe = err as ChoysumError;
    expect(oe.domain).toBe('base');
    expect(oe.code).toBe('INVALID_ARGUMENT');
    expect(String(oe.message || '')).toContain('nowISO is invalid');
  }
}

test('base.sequence: CleanExpiredIdempotency validates nowISO and deletes expired records', async () => {
  const companyId = await createCompanyForSequence();

  await withModelContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      const seqCode = `cleanup.seq.${uid('code')}`;
      const sequence = await Sequence.Create(
        {
          Name: uid('CleanupSequence'),
          Code: seqCode,
          CompanyId: companyId,
          Prefix: 'CL/',
          Padding: 4,
          NextNumber: '1',
          IsActive: true,
        } as any,
        ['Id'] as any
      );

      const expired = await withSequenceIdempotencyInternalWrite(() =>
        SequenceIdempotency.Create(
          {
            CompanyId: companyId,
            SequenceId: (sequence as any).Id,
            CodeSnapshot: seqCode,
            FormatSnapshot: { Prefix: 'CL/', Suffix: '', Padding: 4 },
            IdempotencyKey: `cleanup.idem.${uid('k')}`,
            Count: 1,
            DryRun: false,
            RangeStart: '1',
            RangeEnd: '1',
            ExpiresAt: new Date(Date.now() - 60 * 1000),
          } as any,
          ['Id'] as any
        )
      );

      const live = await withSequenceIdempotencyInternalWrite(() =>
        SequenceIdempotency.Create(
          {
            CompanyId: companyId,
            SequenceId: (sequence as any).Id,
            CodeSnapshot: seqCode,
            FormatSnapshot: { Prefix: 'CL/', Suffix: '', Padding: 4 },
            IdempotencyKey: `cleanup.live.${uid('k')}`,
            Count: 1,
            DryRun: false,
            RangeStart: '2',
            RangeEnd: '2',
            ExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
          } as any,
          ['Id'] as any
        )
      );

      await expectBaseInvalidArgument(async () => {
        await cleanupSequenceIdempotency('not-a-date');
      });
      await expectBaseInvalidArgument(async () => {
        await cleanupSequenceIdempotency('2026/01/01');
      });
      await expectBaseInvalidArgument(async () => {
        await cleanupSequenceIdempotency('2026-02-30T00:00:00Z');
      });
      await expectBaseInvalidArgument(async () => {
        await cleanupSequenceIdempotency('2026-01-01T99:00:00Z');
      });
      await expectBaseInvalidArgument(async () => {
        await cleanupSequenceIdempotency('2026-01-01T24:00:00Z');
      });
      await expectBaseInvalidArgument(async () => {
        await cleanupSequenceIdempotency('2026-01-01T00:00:00+25:00');
      });
      await expectBaseInvalidArgument(async () => {
        await cleanupSequenceIdempotency('2026-01-01T00:60:00Z');
      });
      await expectBaseInvalidArgument(async () => {
        await cleanupSequenceIdempotency('2026-01-01T00:00:60Z');
      });
      await expectBaseInvalidArgument(async () => {
        await cleanupSequenceIdempotency('2026-01-01T00:00:00+00:99');
      });
      await expectBaseInvalidArgument(async () => {
        await cleanupSequenceIdempotency('2026-01-01T00:00:00+15:00');
      });
      await expectBaseInvalidArgument(async () => {
        await cleanupSequenceIdempotency('2026-01-01T00:00:00+23:59');
      });
      await expectBaseInvalidArgument(async () => {
        await cleanupSequenceIdempotency('2026-01-01T00:00:00-15:00');
      });
      await expectBaseInvalidArgument(async () => {
        await cleanupSequenceIdempotency('2026-01-01T00:00:00+14:30');
      });
      await expectBaseInvalidArgument(async () => {
        await cleanupSequenceIdempotency('2026-01-01T00:00:00-14:59');
      });
      await cleanupSequenceIdempotency('2000-01-01T00:00:00+14:00');
      const keptBeforeCleanup = await SequenceIdempotency.Browse(String((live as any).Id), ['Id'] as any);
      expect(String((keptBeforeCleanup as any)?.Id || '')).toBe(String((live as any).Id));

      const cleaned = await cleanupSequenceIdempotency();
      expect(Number(cleaned.Deleted) >= 1).toBe(true);

      const gone = await SequenceIdempotency.Search(['Id', '=', String((expired as any).Id)], { fields: ['Id'] } as any);
      expect(Array.isArray(gone) ? gone.length : 0).toBe(0);
      const kept = await SequenceIdempotency.Browse(String((live as any).Id), ['Id'] as any);
      expect(String((kept as any)?.Id || '')).toBe(String((live as any).Id));

      const expiredAgain = await withSequenceIdempotencyInternalWrite(() =>
        SequenceIdempotency.Create(
          {
            CompanyId: companyId,
            SequenceId: (sequence as any).Id,
            CodeSnapshot: seqCode,
            FormatSnapshot: { Prefix: 'CL/', Suffix: '', Padding: 4 },
            IdempotencyKey: `cleanup.worker.${uid('k')}`,
            Count: 1,
            DryRun: false,
            RangeStart: '3',
            RangeEnd: '3',
            ExpiresAt: new Date(Date.now() - 60 * 1000),
          } as any,
          ['Id'] as any
        )
      );

      const worker = await (Sequence as any).CleanExpiredIdempotency(new Date().toISOString());
      expect(typeof worker?.Deleted).toBe('number');
      expect(worker.Deleted >= 1).toBe(true);
      const workerGone = await SequenceIdempotency.Search(['Id', '=', String((expiredAgain as any).Id)], { fields: ['Id'] } as any);
      expect(Array.isArray(workerGone) ? workerGone.length : 0).toBe(0);
      const stillKept = await SequenceIdempotency.Browse(String((live as any).Id), ['Id'] as any);
      expect(String((stillKept as any)?.Id || '')).toBe(String((live as any).Id));

      const leap = await cleanupSequenceIdempotency('2024-02-29T00:00:00+00:00');
      expect(typeof leap.Deleted).toBe('number');
    },
    { merge: false }
  );
});
