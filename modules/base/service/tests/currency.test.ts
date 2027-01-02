// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Currency from '@/base/service/models/currency';
import Company from '@/base/service/models/company';
import ExchangeRate from '@/base/service/models/exchange_rate';
import { ChoysumError } from '@/core/service/error';
import { withContext as withModelContext, withContext } from '@/core/service/api/context';
import { MetadataStorage } from '@/core/service/api/metadata';

import { companyCode8, expectBaseInvalidArgument, expectBaseNotFound, expectRepoValidationFailed, uid, currencyCode3 } from './_helpers';

test('base.currency: code normalized to upper + trim', async () => {
  const created = await Currency.Create(
    {
      Name: uid('Q1D Currency'),
      Code: ' q1D ',
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id', 'Code'] as any
  );

  expect(String((created as any).Code)).toBe('Q1D');

  await expectRepoValidationFailed('update', async () => {
    await Currency.UpdateById(
      String((created as any).Id),
      {
        DecimalDigits: -1,
      } as any,
      ['Id'] as any
    );
  }, 'DecimalDigits must be a non-negative integer');
});

test('base.currency: Convert validates enum modes', async () => {
  const from = await Currency.Create(
    {
      Name: uid('From Currency'),
      Code: 'fmc',
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  const to = await Currency.Create(
    {
      Name: uid('To Currency'),
      Code: 'tmc',
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  const company = await Company.Create(
    {
      Name: uid('Convert Company'),
      Code: uid('CONVCO').slice(-8).toUpperCase(),
      Timezone: 'UTC',
      CurrencyId: (from as any).Id,
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const companyId = String((company as any).Id);

  await withModelContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      await expectBaseInvalidArgument(async () => {
        await Currency.Convert({
          CompanyId: companyId,
          Date: '2026-02-25',
          Amount: '1',
          FromCurrencyId: String((from as any).Id),
          ToCurrencyId: String((to as any).Id),
          RatePolicy: { Mode: 'bad_mode' as any },
        } as any);
      });

      await expectBaseInvalidArgument(async () => {
        await Currency.Convert({
          CompanyId: companyId,
          Date: '2026-02-25',
          Amount: '1',
          FromCurrencyId: String((from as any).Id),
          ToCurrencyId: String((to as any).Id),
          Rounding: { Mode: 'bad_mode' as any },
        } as any);
      });

      await expectBaseInvalidArgument(async () => {
        await Currency.Convert({
          CompanyId: companyId,
          Date: '2026-02-25',
          Amount: 1,
          FromCurrencyId: String((from as any).Id),
          ToCurrencyId: String((from as any).Id),
        } as any);
      });
    },
    { merge: false }
  );
});

test('base.currency: Convert falls back to global ExchangeRate by default and prefers company-specific', async () => {
  const companyCurrency = await Currency.Create(
    {
      Name: uid('CompanyCurrency'),
      Code: 'ccc',
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  const fromCurrency = await Currency.Create(
    {
      Name: uid('FromCurrency'),
      Code: 'ffc',
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  const company = await Company.Create(
    {
      Name: uid('Fx Company'),
      Code: uid('FXCO').slice(-8).toUpperCase(),
      Timezone: 'UTC',
      CurrencyId: (companyCurrency as any).Id,
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  const companyId = String((company as any).Id);
  const date = '2026-02-01';

  await withModelContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      // Global fallback rate: 1 * From = 2 * Company
      await ExchangeRate.Create(
        {
          CompanyId: null,
          CurrencyId: (fromCurrency as any).Id,
          Date: date,
          Rate: '2',
        } as any,
        ['Id'] as any
      );

      const r1 = await Currency.Convert({
        CompanyId: companyId,
        Date: date,
        Amount: '10',
        FromCurrencyId: String((fromCurrency as any).Id),
        ToCurrencyId: String((companyCurrency as any).Id),
      } as any);
      expect(String((r1 as any).Amount)).toBe('20');
      expect(Array.isArray((r1 as any).Warnings)).toBe(true);
      expect(((r1 as any).Warnings || []).includes('rate.global.fallback')).toBe(true);

      // Company-specific rate should override global: 1 * From = 3 * Company
      await ExchangeRate.Create(
        {
          CompanyId: companyId,
          CurrencyId: (fromCurrency as any).Id,
          Date: date,
          Rate: '3',
        } as any,
        ['Id'] as any
      );

      const r2 = await Currency.Convert({
        CompanyId: companyId,
        Date: date,
        Amount: '10',
        FromCurrencyId: String((fromCurrency as any).Id),
        ToCurrencyId: String((companyCurrency as any).Id),
      } as any);
      expect(String((r2 as any).Amount)).toBe('30');
      expect(((r2 as any).Warnings || []).includes('rate.global.fallback')).toBe(false);
    },
    { merge: false }
  );
});

test('base.currency: Convert falls back to the session company when CompanyId is omitted', async () => {
  const companyCurrency = await Currency.Create(
    {
      Name: uid('Session Company Currency'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const fromCurrency = await Currency.Create(
    {
      Name: uid('Session From Currency'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const company = await Company.Create(
    {
      Name: uid('Session Fx Company'),
      Code: uid('SFX').slice(-8).toUpperCase(),
      Timezone: 'UTC',
      CurrencyId: (companyCurrency as any).Id,
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const companyId = String((company as any).Id);
  const date = '2026-03-01';

  await withModelContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      await ExchangeRate.Create(
        {
          CompanyId: companyId,
          CurrencyId: (fromCurrency as any).Id,
          Date: date,
          Rate: '4',
        } as any,
        ['Id'] as any
      );
      const result = await Currency.Convert({
        Date: date,
        Amount: '10',
        FromCurrencyId: String((fromCurrency as any).Id),
        ToCurrencyId: String((companyCurrency as any).Id),
      } as any);
      expect(String((result as any).Amount)).toBe('40');
    },
    { merge: false }
  );
});

test('base.currency: Convert requires a session company and rejects out-of-scope CompanyId', async () => {
  const from = await Currency.Create(
    {
      Name: uid('From Currency Scope'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const to = await Currency.Create(
    {
      Name: uid('To Currency Scope'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const company = await Company.Create(
    {
      Name: uid('Scope Fx Company'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: (to as any).Id,
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const other = await Company.Create(
    {
      Name: uid('Other Fx Company'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: (to as any).Id,
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  await withModelContext({} as any, async () => {
    await expectBaseInvalidArgument(async () => {
      await Currency.Convert({
        Date: '2026-02-25',
        Amount: '1',
        FromCurrencyId: String((from as any).Id),
        ToCurrencyId: String((to as any).Id),
      } as any);
    });
  }, { merge: false });

  await withModelContext(
    {
      activeCompanyId: String((company as any).Id),
      enabledCompanyIds: [String((company as any).Id)],
    } as any,
    async () => {
      let error: unknown;
      try {
        await Currency.Convert({
          CompanyId: String((other as any).Id),
          Date: '2026-02-25',
          Amount: '1',
          FromCurrencyId: String((from as any).Id),
          ToCurrencyId: String((to as any).Id),
        } as any);
      } catch (err) {
        error = err;
      }
      expect(error instanceof ChoysumError).toBe(true);
      expect((error as ChoysumError).code).toBe('COMPANY_OUT_OF_SCOPE');
    },
    { merge: false }
  );
});

test('base.currency: Convert returns NotFound when CompanyId does not exist', async () => {
  const from = await Currency.Create(
    {
      Name: uid('From Currency NF'),
      Code: 'nfa',
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  const to = await Currency.Create(
    {
      Name: uid('To Currency NF'),
      Code: 'nfb',
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  await withModelContext(
    {
      activeCompanyId: 'NO_SUCH_COMPANY',
      enabledCompanyIds: ['NO_SUCH_COMPANY'],
    } as any,
    async () => {
      await expectBaseNotFound(async () => {
        await Currency.Convert({
          CompanyId: 'NO_SUCH_COMPANY',
          Date: '2026-02-25',
          Amount: '1',
          FromCurrencyId: String((from as any).Id),
          ToCurrencyId: String((to as any).Id),
        } as any);
      });
    },
    { merge: false }
  );
});

test('base.currency: Convert maps a Company.Browse failure to NotFound', async () => {
  const [from] = await Currency.Search(['Code', '=', 'USD'] as any, { fields: ['Id'], limit: 1 } as any);
  const [to] = await Currency.Search(['Code', '=', 'EUR'] as any, { fields: ['Id'], limit: 1 } as any);
  const originalBrowse = Company.Browse.bind(Company);
  (Company as any).Browse = async () => {
    throw new Error('browse failed');
  };
  try {
    await withModelContext(
      {
        activeCompanyId: 'ANY_COMPANY',
        enabledCompanyIds: ['ANY_COMPANY'],
      } as any,
      async () => {
        await expectBaseNotFound(async () => {
          await Currency.Convert({
            CompanyId: 'ANY_COMPANY',
            Date: '2026-02-25',
            Amount: '1',
            FromCurrencyId: String((from as any).Id),
            ToCurrencyId: String((to as any).Id),
          } as any);
        });
      },
      { merge: false }
    );
  } finally {
    (Company as any).Browse = originalBrowse;
  }
});

test('base.currency: Convert rejects missing currency ids and missing rates', async () => {
  const [companyCurrency] = await Currency.Search(['Code', '=', 'CNY'] as any, { fields: ['Id'], limit: 1 } as any);
  const [fromCurrency] = await Currency.Search(['Code', '=', 'USD'] as any, { fields: ['Id'], limit: 1 } as any);
  const [toCurrency] = await Currency.Search(['Code', '=', 'EUR'] as any, { fields: ['Id'], limit: 1 } as any);
  const company = await Company.Create(
    {
      Name: uid('MissingRate Company'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: (companyCurrency as any).Id,
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const companyId = String((company as any).Id);

  await withModelContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      await expectBaseInvalidArgument(async () => {
        await Currency.Convert({
          CompanyId: companyId,
          Date: '2026-02-25',
          Amount: '1',
          FromCurrencyId: '',
          ToCurrencyId: String((toCurrency as any).Id),
        } as any);
      });
      await expectBaseNotFound(async () => {
        await Currency.Convert({
          CompanyId: companyId,
          Date: '2026-02-25',
          Amount: '1',
          FromCurrencyId: String((fromCurrency as any).Id),
          ToCurrencyId: String((companyCurrency as any).Id),
          RatePolicy: { AllowFallbackToGlobal: false },
        } as any);
      });
      await expectBaseNotFound(async () => {
        await Currency.Convert({
          CompanyId: companyId,
          Date: '2026-02-25',
          Amount: '1',
          FromCurrencyId: String((companyCurrency as any).Id),
          ToCurrencyId: String((toCurrency as any).Id),
          RatePolicy: { AllowFallbackToGlobal: false },
        } as any);
      });
    },
    { merge: false }
  );
});

test('base.currency: Convert rejects a missing company and a company without CurrencyId', async () => {
  const [companyCurrency] = await Currency.Search(['Code', '=', 'CNY'] as any, { fields: ['Id'], limit: 1 } as any);
  const [fromCurrency] = await Currency.Search(['Code', '=', 'USD'] as any, { fields: ['Id'], limit: 1 } as any);
  const company = await Company.Create(
    {
      Name: uid('MissingCompany Currency Convert'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: (companyCurrency as any).Id,
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const companyId = String((company as any).Id);
  const originalBrowse = Company.Browse.bind(Company);

  try {
    await withModelContext(
      {
        activeCompanyId: companyId,
        enabledCompanyIds: [companyId],
      } as any,
      async () => {
        (Company as any).Browse = async () => null;
        await expectBaseNotFound(async () => {
          await Currency.Convert({
            CompanyId: companyId,
            Date: '2026-02-25',
            Amount: '1',
            FromCurrencyId: String((fromCurrency as any).Id),
            ToCurrencyId: String((companyCurrency as any).Id),
          } as any);
        });

        (Company as any).Browse = async () => ({ Id: companyId, CurrencyId: null });
        let missingCurrency: unknown;
        try {
          await Currency.Convert({
            CompanyId: companyId,
            Date: '2026-02-25',
            Amount: '1',
            FromCurrencyId: String((fromCurrency as any).Id),
            ToCurrencyId: String((companyCurrency as any).Id),
          } as any);
        } catch (err) {
          missingCurrency = err;
        }
        expect(missingCurrency instanceof ChoysumError).toBe(true);
        expect((missingCurrency as ChoysumError).code).toBe('FAILED_PRECONDITION');
      },
      { merge: false }
    );
  } finally {
    (Company as any).Browse = originalBrowse;
  }
});

test('base.currency: Convert reports NotFound when the target currency row is missing', async () => {
  const [companyCurrency] = await Currency.Search(['Code', '=', 'CNY'] as any, { fields: ['Id'], limit: 1 } as any);
  const [toCurrency] = await Currency.Search(['Code', '=', 'USD'] as any, { fields: ['Id'], limit: 1 } as any);
  const company = await Company.Create(
    {
      Name: uid('MissingTarget Currency Convert'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: (companyCurrency as any).Id,
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const companyId = String((company as any).Id);
  const toCurrencyId = String((toCurrency as any).Id);
  const originalBrowse = Currency.Browse.bind(Currency);

  try {
    await withModelContext(
      {
        activeCompanyId: companyId,
        enabledCompanyIds: [companyId],
      } as any,
      async () => {
        await ExchangeRate.Create(
          {
            CompanyId: companyId,
            CurrencyId: toCurrencyId,
            Date: '2026-02-25',
            Rate: '7',
          } as any,
          ['Id'] as any
        );
        (Currency as any).Browse = async (id: string, fields?: unknown) => {
          if (String(id) === toCurrencyId) return null;
          return originalBrowse(id as any, fields as any);
        };
        await expectBaseNotFound(async () => {
          await Currency.Convert({
            CompanyId: companyId,
            Date: '2026-02-25',
            Amount: '1',
            FromCurrencyId: String((companyCurrency as any).Id),
            ToCurrencyId: toCurrencyId,
          } as any);
        });
      },
      { merge: false }
    );
  } finally {
    (Currency as any).Browse = originalBrowse;
  }
});

test('base.currency: Name translate metadata is enabled', () => {
  const field = MetadataStorage.instance.getModelMetadata(Currency).fields.get('Name');
  expect(field?.translate).toBe(true);
  expect(field?.type).toBe('varchar');
  expect(field?.column?.size).toBeUndefined();
  expect(field?.column?.index).toBe('trigram');
  expect(field?.storageHints?.size).toBe(100);
});

test('base.currency: Name bilingual write/read unwraps by lang', async () => {
  const code = currencyCode3();
  const enName = uid('CurrencyEn');
  const zhName = uid('CurrencyZh');

  const created = await Currency.Create(
    {
      Name: { en_US: enName, zh_CN: zhName } as any,
      Code: code,
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id', 'Name', 'Code'] as any
  );
  expect(String((created as any).Name)).toBe(enName);

  const id = String((created as any).Id);
  const zhBrowse = await withContext({ lang: 'zh_CN' }, () => Currency.Browse(id, ['Id', 'Name'] as any));
  expect(String((zhBrowse as any).Name)).toBe(zhName);

  const hit = await withContext({ lang: 'zh_CN' }, () =>
    Currency.Search(['Name', 'ilike', zhName] as any, { fields: ['Id', 'Code'], limit: 5 } as any)
  );
  expect(hit?.some((r: any) => String(r.Code) === String((created as any).Code))).toBe(true);
});

async function createTestCurrency(overrides: Record<string, unknown> = {}) {
  return Currency.Create(
    {
      Name: uid('Act Currency'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
      ...overrides,
    } as any,
    ['Id', 'Code', 'IsActive'] as any,
  );
}

test('base.currency: UpdateById cannot change IsActive; Activate/Deactivate can', async () => {
  const created = await createTestCurrency();
  const id = String((created as any).Id);
  const code = String((created as any).Code);

  let bypassErr: unknown;
  try {
    await Currency.UpdateById(id, { IsActive: false } as any, ['Id', 'IsActive'] as any);
  } catch (err) {
    bypassErr = err;
  }
  expect(bypassErr instanceof ChoysumError).toBe(true);
  expect(String((bypassErr as ChoysumError).message || '')).toMatch(/Activate|Deactivate/i);
  expect(Boolean((await Currency.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);

  const deactivated = await Currency.Deactivate({ Ids: [id] });
  expect(deactivated.Records).toEqual([{ Id: id, Code: code, IsActive: false }]);
  expect(Boolean((await Currency.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(false);

  const activated = await Currency.Activate({ Ids: [id] });
  expect(activated.Records).toEqual([{ Id: id, Code: code, IsActive: true }]);
  expect(Boolean((await Currency.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);

  await Currency.UpdateById(id, { Name: uid('CurrencyActRenamed') } as any, ['Id', 'Name'] as any);
  expect(Boolean((await Currency.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);
});

test('base.currency: Activate/Deactivate require Ids', async () => {
  await expectBaseInvalidArgument(async () => {
    await Currency.Activate({ Ids: [''] });
  });
  await expectBaseInvalidArgument(async () => {
    await Currency.Deactivate({ Ids: [] });
  });
});

test('base.currency: Activate/Deactivate accept multiple Ids and keep request order', async () => {
  const first = await createTestCurrency();
  const second = await createTestCurrency();
  const firstId = String((first as any).Id);
  const secondId = String((second as any).Id);
  const firstCode = String((first as any).Code);
  const secondCode = String((second as any).Code);

  const deactivated = await Currency.Deactivate({ Ids: [secondId, firstId, secondId] });
  expect(deactivated.Records).toEqual([
    { Id: secondId, Code: secondCode, IsActive: false },
    { Id: firstId, Code: firstCode, IsActive: false },
  ]);

  const activated = await Currency.Activate({ Ids: [firstId, secondId] });
  expect(activated.Records).toEqual([
    { Id: firstId, Code: firstCode, IsActive: true },
    { Id: secondId, Code: secondCode, IsActive: true },
  ]);
});

test('base.currency: Activate/Deactivate batch fails closed when any Id is missing', async () => {
  const created = await createTestCurrency();
  const id = String((created as any).Id);

  let err: unknown;
  try {
    await Currency.Deactivate({ Ids: [id, 'missing-currency-id'] });
  } catch (e) {
    err = e;
  }
  expect(err instanceof ChoysumError).toBe(true);
  expect(Boolean((await Currency.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);
});

test('base.currency: Deactivate refuses a company reporting currency', async () => {
  const [cny] = await Currency.Search(['Code', '=', 'CNY'] as any, { fields: ['Id', 'IsActive'], limit: 1 } as any);
  const id = String((cny as any)?.Id || '');
  expect(id).toBeTruthy();
  expect(Boolean((cny as any)?.IsActive)).toBe(true);

  let err: unknown;
  try {
    await Currency.Deactivate({ Ids: [id] });
  } catch (e) {
    err = e;
  }
  expect(err instanceof ChoysumError).toBe(true);
  expect(String((err as ChoysumError).message || '')).toMatch(/reporting currency/i);
  expect(Boolean((await Currency.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);
});

test('base.currency: Deactivate batch cannot turn off every active currency', async () => {
  const active = await Currency.Search(['IsActive', '=', true] as any, { fields: ['Id'], limit: 10000 } as any);
  const ids = (active || []).map(row => String((row as any).Id || '').trim()).filter(Boolean);
  expect(ids.length).toBeGreaterThan(0);

  let err: unknown;
  try {
    await Currency.Deactivate({ Ids: ids });
  } catch (e) {
    err = e;
  }
  expect(err instanceof ChoysumError).toBe(true);
  expect(String((err as ChoysumError).message || '')).toMatch(/stay active|reporting currency/i);
  for (const id of ids) {
    expect(Boolean((await Currency.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);
  }
});

test('base.currency: Activate/Deactivate fail when Browse misses a loaded row', async () => {
  const created = await createTestCurrency();
  const id = String((created as any).Id);
  const origBrowse = Currency.Browse.bind(Currency);
  (Currency as any).Browse = async () => null;
  try {
    await expectBaseNotFound(async () => {
      await Currency.Deactivate({ Ids: [id] });
    });
  } finally {
    (Currency as any).Browse = origBrowse;
  }
  await Currency.Deactivate({ Ids: [id] });
  (Currency as any).Browse = async () => null;
  try {
    await expectBaseNotFound(async () => {
      await Currency.Activate({ Ids: [id] });
    });
  } finally {
    (Currency as any).Browse = origBrowse;
  }
  await Currency.Activate({ Ids: [id] });
});
