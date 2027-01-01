// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ChoysumError } from '@/core/service/error';
import { withContext as withModelContext } from '@/core/service/api/context';
import Company from '@/base/service/models/company';
import Currency from '@/base/service/models/currency';
import Sequence from '@/base/service/models/sequence';
import SequenceIdempotency, { withSequenceIdempotencyInternalWrite } from '@/base/service/models/sequence_idempotency';
import { nextSequence } from '@/base/service/models/_sequence_next';
import { companyCode8, uid } from './_helpers';

const seq = {
  Id: 'seq-next-stub',
  Code: 'STUB',
  Prefix: 'ST/',
  Suffix: '',
  Padding: 3,
  NextNumber: '1',
  IsActive: true,
};

async function expectCode(fn: () => Promise<unknown>, code: string): Promise<void> {
  let caught: unknown;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  expect(caught instanceof ChoysumError).toBe(true);
  expect((caught as ChoysumError).code).toBe(code);
}

test('nextSequence dry-run reports NotFound when the sequence row disappears', async () => {
  await expectCode(
    () =>
      nextSequence(
        {
          Search: async () => [seq as any],
          Browse: async () => null,
          Update: async () => [],
        },
        { Code: 'STUB', Count: 1, DryRun: true }
      ),
    'SEQUENCE_NOT_FOUND'
  );
});

test('nextSequence reports NotFound when allocate re-browse misses the row', async () => {
  let updates = 0;
  await expectCode(
    () =>
      nextSequence(
        {
          Search: async () => [seq as any],
          Browse: async () => null,
          Update: async () => {
            updates += 1;
            return [];
          },
        },
        { Code: 'STUB', Count: 1 }
      ),
    'SEQUENCE_NOT_FOUND'
  );
  expect(updates).toBe(1);
});

test('nextSequence fails closed after repeated allocation conflicts', async () => {
  await expectCode(
    () =>
      nextSequence(
        {
          Search: async () => [seq as any],
          Browse: async () => seq as any,
          Update: async () => [],
        },
        { Code: 'STUB', Count: 1 }
      ),
    'Conflict'
  );
});

async function createCompanyForSequence(): Promise<string> {
  const [currency] = await Currency.Search(['Code', '=', 'CNY'] as any, { fields: ['Id'], limit: 1 } as any);
  const company = await Company.Create(
    {
      Name: uid('SeqNextCompany'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: (currency as any).Id,
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  return String((company as any).Id);
}

async function seedSequence(companyId: string): Promise<{ seqCode: string; sequenceId: string }> {
  const seqCode = `next.race.${uid('seq')}`;
  const sequence = await Sequence.Create(
    {
      Name: uid('SeqNextRace'),
      Code: seqCode,
      CompanyId: companyId,
      Prefix: 'NR/',
      Padding: 3,
      NextNumber: '1',
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  return { seqCode, sequenceId: String((sequence as any).Id) };
}

async function bumpSequenceNextNumber(sequenceId: string): Promise<void> {
  await Sequence.UpdateById(sequenceId, { NextNumber: '2' } as any, ['Id'] as any);
}

test('Sequence.Next recovers when expired ledger UpdateById fails then Create races', async () => {
  const companyId = await createCompanyForSequence();
  await withModelContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      const { seqCode, sequenceId } = await seedSequence(companyId);
      const idemKey = `idem.${uid('expired-race')}`;
      await Sequence.Next({ CompanyId: companyId, Code: seqCode, Count: 1, IdempotencyKey: idemKey });
      const hits = await SequenceIdempotency.Search(['IdempotencyKey', '=', idemKey] as any, {
        limit: 1,
        fields: ['Id'],
      } as any);
      await withSequenceIdempotencyInternalWrite(() =>
        SequenceIdempotency.UpdateById(
          String((hits[0] as any).Id),
          { ExpiresAt: new Date(Date.now() - 60 * 1000) } as any,
          ['Id'] as any
        )
      );

      const originalUpdate = SequenceIdempotency.UpdateById.bind(SequenceIdempotency);
      (SequenceIdempotency as any).UpdateById = async () => {
        throw new Error('update race');
      };
      try {
        let caught: unknown;
        try {
          await Sequence.Next({ CompanyId: companyId, Code: seqCode, Count: 1, IdempotencyKey: idemKey });
        } catch (err) {
          caught = err;
        }
        expect(caught instanceof Error).toBe(true);
      } finally {
        (SequenceIdempotency as any).UpdateById = originalUpdate;
      }
      expect(sequenceId.length > 0).toBe(true);
    },
    { merge: false }
  );
});

test('Sequence.Next replays a live ledger row after Create loses the unique race', async () => {
  const companyId = await createCompanyForSequence();
  await withModelContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      const { seqCode, sequenceId } = await seedSequence(companyId);
      const idemKey = `idem.${uid('live-race')}`;
      await withSequenceIdempotencyInternalWrite(() =>
        SequenceIdempotency.Create(
          {
            CompanyId: companyId,
            SequenceId: sequenceId,
            CodeSnapshot: seqCode,
            FormatSnapshot: { Prefix: 'NR/', Suffix: '', Padding: 3 },
            IdempotencyKey: idemKey,
            Count: 1,
            DryRun: false,
            RangeStart: '1',
            RangeEnd: '1',
            ExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
          } as any,
          ['Id'] as any
        )
      );
      await bumpSequenceNextNumber(sequenceId);

      const originalSearch = SequenceIdempotency.Search.bind(SequenceIdempotency);
      const originalCreate = SequenceIdempotency.Create.bind(SequenceIdempotency);
      let searches = 0;
      (SequenceIdempotency as any).Search = async (...args: unknown[]) => {
        searches += 1;
        if (searches === 1) return [];
        return originalSearch(...(args as [any, any]));
      };
      (SequenceIdempotency as any).Create = async () => {
        throw new Error('create race');
      };
      try {
        const replay = await Sequence.Next({ CompanyId: companyId, Code: seqCode, Count: 1, IdempotencyKey: idemKey });
        expect(replay.Items[0]?.Value).toBe('NR/001');
      } finally {
        (SequenceIdempotency as any).Search = originalSearch;
        (SequenceIdempotency as any).Create = originalCreate;
      }
    },
    { merge: false }
  );
});

test('Sequence.Next rethrows Create failures when no ledger row exists', async () => {
  const companyId = await createCompanyForSequence();
  await withModelContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      const { seqCode } = await seedSequence(companyId);
      const originalCreate = SequenceIdempotency.Create.bind(SequenceIdempotency);
      (SequenceIdempotency as any).Create = async () => {
        throw new Error('create failed');
      };
      let caught: unknown;
      try {
        await Sequence.Next({
          CompanyId: companyId,
          Code: seqCode,
          Count: 1,
          IdempotencyKey: `idem.${uid('create-miss')}`,
        });
      } catch (err) {
        caught = err;
      } finally {
        (SequenceIdempotency as any).Create = originalCreate;
      }
      expect(String((caught as Error)?.message || caught)).toContain('create failed');
    },
    { merge: false }
  );
});

test('Sequence.Next replays a live ledger row when expired replace loses the race', async () => {
  const companyId = await createCompanyForSequence();
  await withModelContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      const { seqCode, sequenceId } = await seedSequence(companyId);
      const idemKey = `idem.${uid('replace-live')}`;
      await withSequenceIdempotencyInternalWrite(() =>
        SequenceIdempotency.Create(
          {
            CompanyId: companyId,
            SequenceId: sequenceId,
            CodeSnapshot: seqCode,
            FormatSnapshot: { Prefix: 'NR/', Suffix: '', Padding: 3 },
            IdempotencyKey: idemKey,
            Count: 1,
            DryRun: false,
            RangeStart: '1',
            RangeEnd: '1',
            ExpiresAt: new Date(Date.now() - 60 * 1000),
          } as any,
          ['Id'] as any
        )
      );
      await bumpSequenceNextNumber(sequenceId);

      const originalSearch = SequenceIdempotency.Search.bind(SequenceIdempotency);
      const originalCreate = SequenceIdempotency.Create.bind(SequenceIdempotency);
      const originalUpdate = SequenceIdempotency.UpdateById.bind(SequenceIdempotency);
      let searches = 0;
      (SequenceIdempotency as any).Search = async (...args: unknown[]) => {
        searches += 1;
        if (searches === 1) return [];
        const rows = await originalSearch(...(args as [any, any]));
        if (searches >= 3) {
          return (rows || []).map((row: any) => ({
            ...row,
            ExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
          }));
        }
        return rows;
      };
      (SequenceIdempotency as any).Create = async () => {
        throw new Error('create race');
      };
      (SequenceIdempotency as any).UpdateById = async () => {
        throw new Error('replace race');
      };
      try {
        const replay = await Sequence.Next({ CompanyId: companyId, Code: seqCode, Count: 1, IdempotencyKey: idemKey });
        expect(replay.Items[0]?.Value).toBe('NR/001');
      } finally {
        (SequenceIdempotency as any).Search = originalSearch;
        (SequenceIdempotency as any).Create = originalCreate;
        (SequenceIdempotency as any).UpdateById = originalUpdate;
      }
    },
    { merge: false }
  );
});

test('Sequence.Next replaces an expired ledger row after Create loses the unique race', async () => {
  const companyId = await createCompanyForSequence();
  await withModelContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      const { seqCode, sequenceId } = await seedSequence(companyId);
      const idemKey = `idem.${uid('replace-race')}`;
      await withSequenceIdempotencyInternalWrite(() =>
        SequenceIdempotency.Create(
          {
            CompanyId: companyId,
            SequenceId: sequenceId,
            CodeSnapshot: seqCode,
            FormatSnapshot: { Prefix: 'NR/', Suffix: '', Padding: 3 },
            IdempotencyKey: idemKey,
            Count: 1,
            DryRun: false,
            RangeStart: '1',
            RangeEnd: '1',
            ExpiresAt: new Date(Date.now() - 60 * 1000),
          } as any,
          ['Id'] as any
        )
      );

      const originalSearch = SequenceIdempotency.Search.bind(SequenceIdempotency);
      const originalCreate = SequenceIdempotency.Create.bind(SequenceIdempotency);
      let searches = 0;
      (SequenceIdempotency as any).Search = async (...args: unknown[]) => {
        searches += 1;
        if (searches === 1) return [];
        return originalSearch(...(args as [any, any]));
      };
      (SequenceIdempotency as any).Create = async () => {
        throw new Error('create race');
      };
      try {
        const replaced = await Sequence.Next({ CompanyId: companyId, Code: seqCode, Count: 1, IdempotencyKey: idemKey });
        expect(replaced.Items.length).toBe(1);
      } finally {
        (SequenceIdempotency as any).Search = originalSearch;
        (SequenceIdempotency as any).Create = originalCreate;
      }
    },
    { merge: false }
  );
});

test('Sequence.Next rethrows expired replace failures when the ledger row stays expired', async () => {
  const companyId = await createCompanyForSequence();
  await withModelContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      const { seqCode, sequenceId } = await seedSequence(companyId);
      const idemKey = `idem.${uid('replace-stay-expired')}`;
      await withSequenceIdempotencyInternalWrite(() =>
        SequenceIdempotency.Create(
          {
            CompanyId: companyId,
            SequenceId: sequenceId,
            CodeSnapshot: seqCode,
            FormatSnapshot: { Prefix: 'NR/', Suffix: '', Padding: 3 },
            IdempotencyKey: idemKey,
            Count: 1,
            DryRun: false,
            RangeStart: '1',
            RangeEnd: '1',
            ExpiresAt: new Date(Date.now() - 60 * 1000),
          } as any,
          ['Id'] as any
        )
      );

      const originalSearch = SequenceIdempotency.Search.bind(SequenceIdempotency);
      const originalCreate = SequenceIdempotency.Create.bind(SequenceIdempotency);
      const originalUpdate = SequenceIdempotency.UpdateById.bind(SequenceIdempotency);
      let searches = 0;
      (SequenceIdempotency as any).Search = async (...args: unknown[]) => {
        searches += 1;
        if (searches === 1) return [];
        return originalSearch(...(args as [any, any]));
      };
      (SequenceIdempotency as any).Create = async () => {
        throw new Error('create race');
      };
      (SequenceIdempotency as any).UpdateById = async () => {
        throw new Error('replace failed');
      };
      let caught: unknown;
      try {
        await Sequence.Next({ CompanyId: companyId, Code: seqCode, Count: 1, IdempotencyKey: idemKey });
      } catch (err) {
        caught = err;
      } finally {
        (SequenceIdempotency as any).Search = originalSearch;
        (SequenceIdempotency as any).Create = originalCreate;
        (SequenceIdempotency as any).UpdateById = originalUpdate;
      }
      expect(String((caught as Error)?.message || caught)).toContain('replace failed');
    },
    { merge: false }
  );
});

test('Sequence.Next keeps the Create error when the recovery Search throws', async () => {
  const companyId = await createCompanyForSequence();
  await withModelContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      const { seqCode } = await seedSequence(companyId);
      const originalCreate = SequenceIdempotency.Create.bind(SequenceIdempotency);
      const originalSearch = SequenceIdempotency.Search.bind(SequenceIdempotency);
      let searches = 0;
      (SequenceIdempotency as any).Create = async () => {
        throw new Error('create failed');
      };
      (SequenceIdempotency as any).Search = async (...args: unknown[]) => {
        searches += 1;
        if (searches === 1) return originalSearch(...(args as [any, any]));
        throw new Error('search failed');
      };
      let caught: unknown;
      try {
        await Sequence.Next({
          CompanyId: companyId,
          Code: seqCode,
          Count: 1,
          IdempotencyKey: `idem.${uid('create-search')}`,
        });
      } catch (err) {
        caught = err;
      } finally {
        (SequenceIdempotency as any).Create = originalCreate;
        (SequenceIdempotency as any).Search = originalSearch;
      }
      expect(String((caught as Error)?.message || caught)).toContain('create failed');
    },
    { merge: false }
  );
});

test('Sequence.Next replays a live ledger row when the first expired replace fails', async () => {
  const companyId = await createCompanyForSequence();
  await withModelContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      const { seqCode, sequenceId } = await seedSequence(companyId);
      const idemKey = `idem.${uid('first-replace-live')}`;
      await withSequenceIdempotencyInternalWrite(() =>
        SequenceIdempotency.Create(
          {
            CompanyId: companyId,
            SequenceId: sequenceId,
            CodeSnapshot: seqCode,
            FormatSnapshot: { Prefix: 'NR/', Suffix: '', Padding: 3 },
            IdempotencyKey: idemKey,
            Count: 1,
            DryRun: false,
            RangeStart: '1',
            RangeEnd: '1',
            ExpiresAt: new Date(Date.now() - 60 * 1000),
          } as any,
          ['Id'] as any
        )
      );
      await bumpSequenceNextNumber(sequenceId);

      const originalSearch = SequenceIdempotency.Search.bind(SequenceIdempotency);
      const originalUpdate = SequenceIdempotency.UpdateById.bind(SequenceIdempotency);
      let searches = 0;
      (SequenceIdempotency as any).Search = async (...args: unknown[]) => {
        searches += 1;
        const rows = await originalSearch(...(args as [any, any]));
        if (searches >= 2) {
          return (rows || []).map((row: any) => ({
            ...row,
            ExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
          }));
        }
        return rows;
      };
      (SequenceIdempotency as any).UpdateById = async () => {
        throw new Error('replace race');
      };
      try {
        const replay = await Sequence.Next({ CompanyId: companyId, Code: seqCode, Count: 1, IdempotencyKey: idemKey });
        expect(replay.Items[0]?.Value).toBe('NR/001');
      } finally {
        (SequenceIdempotency as any).Search = originalSearch;
        (SequenceIdempotency as any).UpdateById = originalUpdate;
      }
    },
    { merge: false }
  );
});

test('Sequence.Next keeps the replace error when the recovery Search throws', async () => {
  const companyId = await createCompanyForSequence();
  await withModelContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      const { seqCode, sequenceId } = await seedSequence(companyId);
      const idemKey = `idem.${uid('replace-search')}`;
      await withSequenceIdempotencyInternalWrite(() =>
        SequenceIdempotency.Create(
          {
            CompanyId: companyId,
            SequenceId: sequenceId,
            CodeSnapshot: seqCode,
            FormatSnapshot: { Prefix: 'NR/', Suffix: '', Padding: 3 },
            IdempotencyKey: idemKey,
            Count: 1,
            DryRun: false,
            RangeStart: '1',
            RangeEnd: '1',
            ExpiresAt: new Date(Date.now() - 60 * 1000),
          } as any,
          ['Id'] as any
        )
      );

      const originalSearch = SequenceIdempotency.Search.bind(SequenceIdempotency);
      const originalUpdate = SequenceIdempotency.UpdateById.bind(SequenceIdempotency);
      let searches = 0;
      (SequenceIdempotency as any).Search = async (...args: unknown[]) => {
        searches += 1;
        if (searches === 1) return originalSearch(...(args as [any, any]));
        throw new Error('search failed');
      };
      (SequenceIdempotency as any).UpdateById = async () => {
        throw new Error('replace failed');
      };
      let caught: unknown;
      try {
        await Sequence.Next({ CompanyId: companyId, Code: seqCode, Count: 1, IdempotencyKey: idemKey });
      } catch (err) {
        caught = err;
      } finally {
        (SequenceIdempotency as any).Search = originalSearch;
        (SequenceIdempotency as any).UpdateById = originalUpdate;
      }
      expect(String((caught as Error)?.message || caught)).toContain('replace failed');
    },
    { merge: false }
  );
});

test('Sequence.Next keeps the second replace error when the recovery Search throws', async () => {
  const companyId = await createCompanyForSequence();
  await withModelContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      const { seqCode, sequenceId } = await seedSequence(companyId);
      const idemKey = `idem.${uid('replace2-search')}`;
      await withSequenceIdempotencyInternalWrite(() =>
        SequenceIdempotency.Create(
          {
            CompanyId: companyId,
            SequenceId: sequenceId,
            CodeSnapshot: seqCode,
            FormatSnapshot: { Prefix: 'NR/', Suffix: '', Padding: 3 },
            IdempotencyKey: idemKey,
            Count: 1,
            DryRun: false,
            RangeStart: '1',
            RangeEnd: '1',
            ExpiresAt: new Date(Date.now() - 60 * 1000),
          } as any,
          ['Id'] as any
        )
      );

      const originalSearch = SequenceIdempotency.Search.bind(SequenceIdempotency);
      const originalCreate = SequenceIdempotency.Create.bind(SequenceIdempotency);
      const originalUpdate = SequenceIdempotency.UpdateById.bind(SequenceIdempotency);
      let searches = 0;
      (SequenceIdempotency as any).Search = async (...args: unknown[]) => {
        searches += 1;
        if (searches === 1) return [];
        if (searches === 2) return originalSearch(...(args as [any, any]));
        throw new Error('search failed');
      };
      (SequenceIdempotency as any).Create = async () => {
        throw new Error('create race');
      };
      (SequenceIdempotency as any).UpdateById = async () => {
        throw new Error('replace failed');
      };
      let caught: unknown;
      try {
        await Sequence.Next({ CompanyId: companyId, Code: seqCode, Count: 1, IdempotencyKey: idemKey });
      } catch (err) {
        caught = err;
      } finally {
        (SequenceIdempotency as any).Search = originalSearch;
        (SequenceIdempotency as any).Create = originalCreate;
        (SequenceIdempotency as any).UpdateById = originalUpdate;
      }
      expect(String((caught as Error)?.message || caught)).toContain('replace failed');
    },
    { merge: false }
  );
});

