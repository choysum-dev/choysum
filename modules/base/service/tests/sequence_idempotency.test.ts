// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ChoysumError } from '@/core/service/error';
import { withContext as withModelContext } from '@/core/service/api/context';

import Company from '@/base/service/models/company';
import Currency from '@/base/service/models/currency';
import Sequence from '@/base/service/models/sequence';
import SequenceIdempotency, { withSequenceIdempotencyInternalWrite } from '@/base/service/models/sequence_idempotency';

import { companyCode8, currencyCode3, expectRepoValidationFailed, uid } from './_helpers';

async function createCompanyForSequence(): Promise<string> {
  const currency = await Currency.Create(
    {
      Name: uid('SeqIdemCurrency'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  const company = await Company.Create(
    {
      Name: uid('SeqIdemCompany'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: (currency as any).Id,
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  return String((company as any).Id);
}

test('base.sequence_idempotency: Create enforces count and range invariants', async () => {
  const companyId = await createCompanyForSequence();

  await withModelContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      const sequence = await Sequence.Create(
        {
          Name: uid('SeqIdemInvariant'),
          Code: `seq.idem.inv.${uid('code')}`,
          CompanyId: companyId,
          Prefix: 'SI/',
          Padding: 4,
          NextNumber: '1',
          IsActive: true,
        } as any,
        ['Id'] as any
      );

      await expectRepoValidationFailed('create', async () => {
        await withSequenceIdempotencyInternalWrite(() =>
          SequenceIdempotency.Create(
            {
              CompanyId: companyId,
              SequenceId: (sequence as any).Id,
              CodeSnapshot: 'S1',
              FormatSnapshot: { Prefix: 'SI/', Suffix: '', Padding: 4 },
              IdempotencyKey: `idem.${uid('count0')}`,
              Count: 0,
              DryRun: false,
              RangeStart: '10',
              RangeEnd: '9',
              ExpiresAt: new Date(Date.now() + 60 * 1000),
            } as any,
            ['Id'] as any
          )
        );
      }, 'Count must be an integer >= 1');

      await expectRepoValidationFailed('create', async () => {
        await withSequenceIdempotencyInternalWrite(() =>
          SequenceIdempotency.Create(
            {
              CompanyId: companyId,
              SequenceId: (sequence as any).Id,
              CodeSnapshot: 'S1',
              FormatSnapshot: { Prefix: 'SI/', Suffix: '', Padding: 4 },
              IdempotencyKey: `idem.${uid('range')}`,
              Count: 2,
              DryRun: false,
              RangeStart: '10',
              RangeEnd: '12',
              ExpiresAt: new Date(Date.now() + 60 * 1000),
            } as any,
            ['Id'] as any
          )
        );
      });
    },
    { merge: false }
  );
});

test('base.sequence_idempotency: enforces CompanyId and Sequence.CompanyId consistency on create and update', async () => {
  const companyA = await createCompanyForSequence();
  const companyB = await createCompanyForSequence();

  let sequenceA: any;
  let sequenceB: any;

  await withModelContext(
    {
      activeCompanyId: companyA,
      enabledCompanyIds: [companyA, companyB],
    } as any,
    async () => {
      sequenceA = await Sequence.Create(
        {
          Name: uid('SeqIdemA'),
          Code: `seq.idem.a.${uid('code')}`,
          CompanyId: companyA,
          Prefix: 'A/',
          Padding: 4,
          NextNumber: '1',
          IsActive: true,
        } as any,
        ['Id'] as any
      );

      sequenceB = await Sequence.Create(
        {
          Name: uid('SeqIdemB'),
          Code: `seq.idem.b.${uid('code')}`,
          CompanyId: companyB,
          Prefix: 'B/',
          Padding: 4,
          NextNumber: '1',
          IsActive: true,
        } as any,
        ['Id'] as any
      );

      await expectRepoValidationFailed('create', async () => {
        await withSequenceIdempotencyInternalWrite(() =>
          SequenceIdempotency.Create(
            {
              CompanyId: companyA,
              SequenceId: (sequenceB as any).Id,
              CodeSnapshot: 'S2',
              FormatSnapshot: { Prefix: 'B/', Suffix: '', Padding: 4 },
              IdempotencyKey: `idem.${uid('mismatch.create')}`,
              Count: 1,
              DryRun: false,
              RangeStart: '1',
              RangeEnd: '1',
              ExpiresAt: new Date(Date.now() + 60 * 1000),
            } as any,
            ['Id'] as any
          )
        );
      });

      const valid = await withSequenceIdempotencyInternalWrite(() =>
        SequenceIdempotency.Create(
          {
            CompanyId: companyA,
            SequenceId: (sequenceA as any).Id,
            CodeSnapshot: 'S2',
            FormatSnapshot: { Prefix: 'A/', Suffix: '', Padding: 4 },
            IdempotencyKey: `idem.${uid('valid')}`,
            Count: 1,
            DryRun: false,
            RangeStart: '20',
            RangeEnd: '20',
            ExpiresAt: new Date(Date.now() + 60 * 1000),
          } as any,
          ['Id'] as any
        )
      );

      await expectRepoValidationFailed('update', async () => {
        await withSequenceIdempotencyInternalWrite(() =>
          SequenceIdempotency.UpdateById(
            String((valid as any).Id),
            {
              Count: 2,
            } as any,
            ['Id'] as any
          )
        );
      });

      await expectRepoValidationFailed('update', async () => {
        await withSequenceIdempotencyInternalWrite(() =>
          SequenceIdempotency.UpdateById(
            String((valid as any).Id),
            {
              SequenceId: (sequenceB as any).Id,
            } as any,
            ['Id'] as any
          )
        );
      });

      const browsed = await SequenceIdempotency.Browse(String((valid as any).Id), [
        'Id',
        'DisplayName',
        'IdempotencyKey',
      ] as any);
      expect(String((browsed as any).DisplayName)).toBe(String((browsed as any).IdempotencyKey));
    },
    { merge: false }
  );
});

test('base.sequence_idempotency: interactive Create, UpdateById, and Delete are denied', async () => {
  const companyId = await createCompanyForSequence();
  await withModelContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      const sequence = await Sequence.Create(
        {
          Name: uid('SeqIdemDeny'),
          Code: `seq.idem.deny.${uid('code')}`,
          CompanyId: companyId,
          Prefix: 'DN/',
          Padding: 4,
          NextNumber: '1',
          IsActive: true,
        } as any,
        ['Id'] as any
      );

      let createErr: unknown;
      try {
        await SequenceIdempotency.Create(
          {
            CompanyId: companyId,
            SequenceId: (sequence as any).Id,
            CodeSnapshot: 'DN',
            FormatSnapshot: { Prefix: 'DN/', Suffix: '', Padding: 4 },
            IdempotencyKey: `idem.${uid('deny')}`,
            Count: 1,
            DryRun: false,
            RangeStart: '1',
            RangeEnd: '1',
            ExpiresAt: new Date(Date.now() + 60 * 1000),
          } as any,
          ['Id'] as any
        );
      } catch (err) {
        createErr = err;
      }
      expect(createErr instanceof ChoysumError).toBe(true);
      expect((createErr as ChoysumError).domain).toBe('base');
      expect((createErr as ChoysumError).code).toBe('FAILED_PRECONDITION');
      expect(String((createErr as ChoysumError).message || '')).toContain('Issued numbers are written by Sequence.Next');

      const seeded = await withSequenceIdempotencyInternalWrite(() =>
        SequenceIdempotency.Create(
          {
            CompanyId: companyId,
            SequenceId: (sequence as any).Id,
            CodeSnapshot: 'DN',
            FormatSnapshot: { Prefix: 'DN/', Suffix: '', Padding: 4 },
            IdempotencyKey: `idem.${uid('seed')}`,
            Count: 1,
            DryRun: false,
            RangeStart: '1',
            RangeEnd: '1',
            ExpiresAt: new Date(Date.now() + 60 * 1000),
          } as any,
          ['Id'] as any
        )
      );

      let updateErr: unknown;
      try {
        await SequenceIdempotency.UpdateById(String((seeded as any).Id), { Count: 1 } as any, ['Id'] as any);
      } catch (err) {
        updateErr = err;
      }
      expect(updateErr instanceof ChoysumError).toBe(true);
      expect((updateErr as ChoysumError).code).toBe('FAILED_PRECONDITION');

      let deleteErr: unknown;
      try {
        await SequenceIdempotency.Delete(['Id', '=', String((seeded as any).Id)] as any);
      } catch (err) {
        deleteErr = err;
      }
      expect(deleteErr instanceof ChoysumError).toBe(true);
      expect((deleteErr as ChoysumError).code).toBe('FAILED_PRECONDITION');

      const denied: Array<() => Promise<unknown>> = [
        () => SequenceIdempotency.Update(['Id', '=', String((seeded as any).Id)] as any, { Count: 1 } as any),
        () => SequenceIdempotency.DeleteById(String((seeded as any).Id)),
        () => SequenceIdempotency.Restore(['Id', '=', String((seeded as any).Id)] as any),
        () => SequenceIdempotency.RestoreById(String((seeded as any).Id)),
      ];
      for (const call of denied) {
        let err: unknown;
        try {
          await call();
        } catch (caught) {
          err = caught;
        }
        expect(err instanceof ChoysumError).toBe(true);
        expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
      }

      const seededId = String((seeded as any).Id);
      await withSequenceIdempotencyInternalWrite(async () => {
        await SequenceIdempotency.Update(['Id', '=', seededId] as any, { Count: 1 } as any);
        await SequenceIdempotency.DeleteById(seededId);
        await SequenceIdempotency.RestoreById(seededId, { withDeleted: true } as any);
        await SequenceIdempotency.Delete(['Id', '=', seededId] as any);
        await SequenceIdempotency.Restore(['Id', '=', seededId] as any, { withDeleted: true } as any);
      });
      const restored = await SequenceIdempotency.Browse(seededId, ['Id'] as any);
      expect(String((restored as any)?.Id || '')).toBe(seededId);
    },
    { merge: false }
  );
});
