// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Company from '@/base/service/models/company';
import Address from '@/base/service/models/address';
import Bank from '@/base/service/models/bank';
import CompanyBankAccount from '@/base/service/models/company_bank_account';
import Country from '@/base/service/models/country';
import { assertCompanyCanDeactivate } from '@/base/service/models/_company_activate';

import Currency from '@/base/service/models/currency';
import { MetadataStorage } from '@/core/service/api/metadata';
import { withContext } from '@/core/service/api/context';
import { ChoysumError } from '@/core/service/error';
import { normalizeRefId } from '@/core/service/utils/normalization';

import {
  getServiceFactory,
  registerServiceFactory,
  unregisterServiceFactory,
} from '@/core/service/rpc';

import { companyCode8, countryCode8, currencyCode3, expectBaseNotFound, expectRepoValidationFailed, uid } from './_helpers';

async function createTestCurrency() {
  return Currency.Create(
    {
      Name: uid('CurrencyAct'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any,
  );
}

async function createTestCompany(currencyId: unknown, extra: Record<string, unknown> = {}) {
  return Company.Create(
    {
      Name: uid('CompanyAct'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: currencyId,
      IsActive: true,
      ...extra,
    } as any,
    ['Id', 'Code', 'IsActive', 'ParentId'] as any,
  );
}

test('base.company: invalid timezone is rejected', async () => {
  const currency = await Currency.Create(
    {
      Name: uid('Currency'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  await expectRepoValidationFailed('create', async () => {
    await Company.Create(
      {
        Name: uid('Company'),
        Code: companyCode8(),
        Timezone: 'Invalid/Timezone',
        CurrencyId: currency.Id,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
  });
});

test('base.company: empty timezone is rejected', async () => {
  const currency = await Currency.Create(
    {
      Name: uid('CurrencyEmptyTz'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  await expectRepoValidationFailed('create', async () => {
    await Company.Create(
      {
        Name: uid('CompanyEmptyTz'),
        Code: companyCode8(),
        Timezone: '   ',
        CurrencyId: currency.Id,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
  });
});

test('base.company: Timezone FieldsGet exposes dynamic IANA selection', async () => {
  const meta = await Company.FieldsGet(['Timezone'], ['type', 'selectionKind', 'selection']);
  expect(meta.Timezone?.type).toBe('selection');
  expect(meta.Timezone?.selectionKind).toBe('dynamic');
  const selection = meta.Timezone?.selection || [];
  expect(selection.length).toBeGreaterThan(100);
  expect(selection.some((item: { value?: string }) => item.value === 'UTC')).toBe(true);
});

test('base.company: Logo is an optional image field', async () => {
  const logoField = MetadataStorage.instance.getModelMetadata(Company).fields.get('Logo');
  expect(logoField?.type).toBe('image');
  expect(logoField?.column?.notNull).toBeFalsy();

  const meta = await Company.FieldsGet(['Logo'], ['type']);
  expect(meta.Logo?.type).toBe('image');

  const currency = await Currency.Create(
    {
      Name: uid('CurrencyLogo'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  const company = await Company.Create(
    {
      Name: uid('CompanyLogo'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: currency.Id,
      IsActive: true,
    } as any,
    ['Id', 'Logo'] as any
  );
  expect(Boolean((company as any).Id)).toBe(true);
  expect((company as any).Logo == null || (company as any).Logo === '').toBe(true);
});

test('base.company: missing CurrencyId is rejected', async () => {
  await expectRepoValidationFailed('create', async () => {
    await Company.Create(
      {
        Name: uid('Company'),
        Code: companyCode8(),
        Timezone: 'UTC',
        IsActive: true,
      } as any,
      ['Id'] as any
    );
  });
});

test('base.company: Create rejects ParentId that points at the new row Id', async () => {
  const currency = await Currency.Create(
    {
      Name: uid('CurrencySelf'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const selfId = uid('SelfCompany').replace(/[^a-zA-Z0-9]/g, '').slice(0, 20);
  await expectRepoValidationFailed('create', async () => {
    await Company.Create(
      {
        Id: selfId,
        Name: uid('SelfParentCompany'),
        Code: companyCode8(),
        Timezone: 'UTC',
        CurrencyId: currency.Id,
        ParentId: selfId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
  }, 'ParentId cannot be self');
});

test('base.company: ParentId update rejects self and descendant cycle', async () => {
  const currency = await Currency.Create(
    {
      Name: uid('Currency'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  const parent = await Company.Create(
    {
      Name: uid('ParentCompany'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: currency.Id,
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  const child = await Company.Create(
    {
      Name: uid('ChildCompany'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: currency.Id,
      ParentId: (parent as any).Id,
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  const parentId = String((parent as any).Id);
  const childId = String((child as any).Id);

  await withContext(
    {
      activeCompanyId: parentId,
      enabledCompanyIds: [parentId, childId],
    } as any,
    async () => {
      await expectRepoValidationFailed('update', async () => {
        await Company.UpdateById(
          parentId,
          {
            ParentId: parentId,
          } as any,
          ['Id'] as any
        );
      });

      await expectRepoValidationFailed('update', async () => {
        await Company.UpdateById(
          parentId,
          {
            ParentId: childId,
          } as any,
          ['Id'] as any
        );
      });
    }
  );

  const grandchild = await Company.Create(
    {
      Name: uid('GrandchildCompany'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: currency.Id,
      ParentId: childId,
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const other = await Company.Create(
    {
      Name: uid('OtherParentCompany'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: currency.Id,
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const moved = await Company.Update(
    ['Id', '=', String((grandchild as any).Id)] as any,
    { ParentId: (other as any).Id } as any,
    ['Id', 'ParentId'] as any
  );
  const movedRow = Array.isArray(moved) ? moved[0] : moved;
  expect(String((movedRow as any)?.Id || '')).toBe(String((grandchild as any).Id));
  expect(normalizeRefId((movedRow as any)?.ParentId)).toBe(String((other as any).Id));
});

test('base.company: enforces global uniqueness for Code (Name may repeat)', async () => {
  const nameField = MetadataStorage.instance.getModelMetadata(Company).fields.get('Name');
  expect(nameField?.translate).toBe(true);
  expect(nameField?.column?.unique).toBeFalsy();
  expect(nameField?.column?.index).toBe('trigram');

  const currency = await Currency.Create(
    {
      Name: uid('CurrencyUniq'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  const enName = uid('UniqCompanyName');
  const zhName = uid('UniqCompanyZh');
  const base = await Company.Create(
    {
      Name: { en_US: enName, zh_CN: zhName } as any,
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: currency.Id,
      IsActive: true,
    } as any,
    ['Id', 'Name', 'Code'] as any
  );
  expect(String((base as any).Name)).toBe(enName);

  const zhBrowse = await withContext({ lang: 'zh_CN' }, () =>
    Company.Browse(String((base as any).Id), ['Id', 'Name'] as any)
  );
  expect(String((zhBrowse as any).Name)).toBe(zhName);

  await expectRepoValidationFailed('create', async () => {
    await Company.Create(
      {
        Name: uid('OtherName'),
        Code: (base as any).Code,
        Timezone: 'UTC',
        CurrencyId: currency.Id,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
  });

  // Duplicate Name with a different Code is allowed after D21 translate migration
  const dupName = await Company.Create(
    {
      Name: enName,
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: currency.Id,
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  expect(Boolean((dupName as any).Id)).toBe(true);
});

test('base.company: name-only update keeps CurrencyId', async () => {
  const currency = await Currency.Create(
    {
      Name: uid('CurrencyNameOnly'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  const created = await Company.Create(
    {
      Name: uid('CompanyNameOnly'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: currency.Id,
      IsActive: true,
    } as any,
    ['Id', 'CurrencyId'] as any
  );

  const id = String((created as any).Id);
  const nextName = uid('CompanyRenamed');
  await Company.UpdateById(id, { Name: nextName } as any, ['Id', 'Name', 'CurrencyId'] as any);

  const rows = await Company.Search({ And: [['Id', '=', id]] } as any, { fields: ['Id', 'Name', 'CurrencyId'], limit: 1 } as any);
  expect(String((rows?.[0] as any)?.Name || '')).toBe(nextName);
  expect(String((rows?.[0] as any)?.CurrencyId?.Id || (rows?.[0] as any)?.CurrencyId || '')).toBe(String(currency.Id));
});

test('base.company: nested AddressId create and in-place update share one write', async () => {
  const currency = await Currency.Create(
    {
      Name: uid('CurrencyAddr'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const [country] = await Country.Search({ And: [['Code', '=', 'CN']] } as any, { fields: ['Id'] } as any);

  const created = await Company.Create(
    {
      Name: uid('CompanyAddr'),
      Code: companyCode8(),
      Timezone: 'Asia/Shanghai',
      CurrencyId: currency.Id,
      IsActive: true,
      AddressId: { CountryId: (country as any).Id, Street1: 'Old Street' },
    } as any,
    ['Id', 'AddressId'] as any
  );
  const addressId = String((created as any)?.AddressId?.Id || (created as any)?.AddressId || '');
  expect(addressId).not.toBe('');

  await Company.UpdateById(String((created as any).Id), {
    AddressId: { Id: addressId, CountryId: (country as any).Id, Street1: 'New Street' },
  } as any);

  const address = await Address.Browse(addressId, ['Id', 'Street1'] as any);
  expect(String((address as any)?.Street1 || '')).toBe('New Street');
});

test('base.company: selecting an inactive currency activates it', async () => {
  const currency = await Currency.Create(
    {
      Name: uid('CurrencyInactive'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: false,
    } as any,
    ['Id'] as any
  );

  await Company.Create(
    {
      Name: uid('CompanyInactiveCur'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: currency.Id,
      IsActive: true,
    } as any,
    ['Id'] as any
  );

  const row = await Currency.Browse(String(currency.Id), ['Id', 'IsActive'] as any);
  expect((row as any)?.IsActive).toBe(true);
});

test('base.company: contact fields normalize and child company keeps ParentId', async () => {
  const currency = await Currency.Create(
    {
      Name: uid('CurrencyHub'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const parent = await Company.Create(
    {
      Name: uid('CompanyHub'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: currency.Id,
      IsActive: true,
      Phone: '  13800000000  ',
      Email: '  Sales@Example.COM ',
      Website: ' https://example.com ',
      Vat: '  TAX-1 ',
    } as any,
    ['Id', 'Phone', 'Email', 'Website', 'Vat'] as any
  );
  expect(String((parent as any).Phone || '')).toBe('13800000000');
  expect(String((parent as any).Email || '')).toBe('sales@example.com');
  expect(String((parent as any).Vat || '')).toBe('TAX-1');

  const child = await Company.Create(
    {
      Name: uid('CompanyBranch'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: currency.Id,
      ParentId: (parent as any).Id,
      IsActive: true,
    } as any,
    ['Id', 'ParentId'] as any
  );
  expect(String((child as any)?.ParentId?.Id || (child as any)?.ParentId || '')).toBe(String((parent as any).Id));
});

test('base.company bank account: required fields and masked number', async () => {
  const currency = await Currency.Create(
    {
      Name: uid('CurrencyBankAcct'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const company = await Company.Create(
    {
      Name: uid('CompanyBankAcct'),
      Code: companyCode8(),
      Timezone: 'UTC',
      CurrencyId: currency.Id,
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const bank = await Bank.Create({ Name: uid('Bank') } as any, ['Id'] as any);
  const companyId = String((company as any).Id);

  await withContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      const account = await CompanyBankAccount.Create(
        {
          CompanyId: companyId,
          BankId: (bank as any).Id,
          AccountName: 'Main',
          AccountNo: '6222000011112222',
        } as any,
        ['Id', 'AccountNoMasked'] as any
      );
      expect(String((account as any).AccountNoMasked || '')).toContain('2222');

      await expectRepoValidationFailed('create', async () => {
        await CompanyBankAccount.Create(
          {
            CompanyId: companyId,
            BankId: (bank as any).Id,
            AccountName: '',
            AccountNo: '1',
          } as any,
          ['Id'] as any
        );
      });
    }
  );
});

test('base.company: UpdateById cannot change IsActive; Activate/Deactivate can', async () => {
  const currency = await createTestCurrency();
  const created = await createTestCompany((currency as any).Id);
  const id = String((created as any).Id);
  const code = String((created as any).Code);

  let bypassErr: unknown;
  try {
    await Company.UpdateById(id, { IsActive: false } as any, ['Id', 'IsActive'] as any);
  } catch (err) {
    bypassErr = err;
  }
  expect(bypassErr instanceof ChoysumError).toBe(true);
  expect(String((bypassErr as ChoysumError).message || '')).toMatch(/Activate|Deactivate/i);
  expect(Boolean((await Company.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);

  const deactivated = await Company.Deactivate({ Ids: [id] });
  expect(deactivated.Records).toEqual([{ Id: id, Code: code, IsActive: false }]);
  expect(Boolean((await Company.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(false);

  const activated = await Company.Activate({ Ids: [id] });
  expect(activated.Records).toEqual([{ Id: id, Code: code, IsActive: true }]);
  expect(Boolean((await Company.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);

  const again = await Company.Activate({ Ids: [id] });
  expect(again.Records[0]?.IsActive).toBe(true);

  await Company.UpdateById(id, { Name: uid('CompanyActRenamed') } as any, ['Id', 'Name'] as any);
  expect(Boolean((await Company.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);
});

test('base.company: Activate/Deactivate require Ids', async () => {
  let activateErr: unknown;
  try {
    await Company.Activate({ Ids: [''] });
  } catch (err) {
    activateErr = err;
  }
  expect(activateErr instanceof ChoysumError).toBe(true);

  let deactivateErr: unknown;
  try {
    await Company.Deactivate({ Ids: ['   '] });
  } catch (err) {
    deactivateErr = err;
  }
  expect(deactivateErr instanceof ChoysumError).toBe(true);

  let emptyErr: unknown;
  try {
    await Company.Activate({ Ids: [] });
  } catch (err) {
    emptyErr = err;
  }
  expect(emptyErr instanceof ChoysumError).toBe(true);
});

test('base.company: Deactivate refuses a parent that still has active branches', async () => {
  const currency = await createTestCurrency();
  const parent = await createTestCompany((currency as any).Id);
  const parentId = String((parent as any).Id);
  await createTestCompany((currency as any).Id, { ParentId: parentId });

  let err: unknown;
  try {
    await Company.Deactivate({ Ids: [parentId] });
  } catch (e) {
    err = e;
  }
  expect(err instanceof ChoysumError).toBe(true);
  expect(String((err as ChoysumError).message || '')).toMatch(/branches/i);
  expect(Boolean((await Company.Browse(parentId, ['IsActive'] as any) as any).IsActive)).toBe(true);
});

test('base.company: Activate refuses a branch whose parent is inactive', async () => {
  const currency = await createTestCurrency();
  const parent = await createTestCompany((currency as any).Id);
  const parentId = String((parent as any).Id);
  const child = await createTestCompany((currency as any).Id, { ParentId: parentId });
  const childId = String((child as any).Id);

  await Company.Deactivate({ Ids: [childId] });
  await Company.Deactivate({ Ids: [parentId] });

  let err: unknown;
  try {
    await Company.Activate({ Ids: [childId] });
  } catch (e) {
    err = e;
  }
  expect(err instanceof ChoysumError).toBe(true);
  expect(String((err as ChoysumError).message || '')).toMatch(/parent is inactive/i);
  expect(Boolean((await Company.Browse(childId, ['IsActive'] as any) as any).IsActive)).toBe(false);

  await Company.Activate({ Ids: [parentId] });
  const activated = await Company.Activate({ Ids: [childId] });
  expect(activated.Records[0]?.IsActive).toBe(true);
});

test('base.company: Deactivate refuses the current working company', async () => {
  const currency = await createTestCurrency();
  const created = await createTestCompany((currency as any).Id);
  const id = String((created as any).Id);

  let err: unknown;
  try {
    await withContext({ activeCompanyId: id, enabledCompanyIds: [id] } as any, async () => {
      await Company.Deactivate({ Ids: [id] });
    });
  } catch (e) {
    err = e;
  }
  expect(err instanceof ChoysumError).toBe(true);
  expect(String((err as ChoysumError).message || '')).toMatch(/working company/i);
  expect(Boolean((await Company.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);
});

test('base.company: Activate/Deactivate accept multiple Ids and keep request order', async () => {
  const currency = await createTestCurrency();
  const first = await createTestCompany((currency as any).Id);
  const second = await createTestCompany((currency as any).Id);
  const firstId = String((first as any).Id);
  const secondId = String((second as any).Id);
  const firstCode = String((first as any).Code);
  const secondCode = String((second as any).Code);

  const deactivated = await Company.Deactivate({ Ids: [secondId, firstId, secondId] });
  expect(deactivated.Records).toEqual([
    { Id: secondId, Code: secondCode, IsActive: false },
    { Id: firstId, Code: firstCode, IsActive: false },
  ]);

  const activated = await Company.Activate({ Ids: [firstId, secondId] });
  expect(activated.Records).toEqual([
    { Id: firstId, Code: firstCode, IsActive: true },
    { Id: secondId, Code: secondCode, IsActive: true },
  ]);
});

test('base.company: Deactivate batch can include a parent and its active branch', async () => {
  const currency = await createTestCurrency();
  const parent = await createTestCompany((currency as any).Id);
  const parentId = String((parent as any).Id);
  const child = await createTestCompany((currency as any).Id, { ParentId: parentId });
  const childId = String((child as any).Id);

  await Company.Deactivate({ Ids: [parentId, childId] });
  expect(Boolean((await Company.Browse(parentId, ['IsActive'] as any) as any).IsActive)).toBe(false);
  expect(Boolean((await Company.Browse(childId, ['IsActive'] as any) as any).IsActive)).toBe(false);

  await Company.Activate({ Ids: [childId, parentId] });
  expect(Boolean((await Company.Browse(parentId, ['IsActive'] as any) as any).IsActive)).toBe(true);
  expect(Boolean((await Company.Browse(childId, ['IsActive'] as any) as any).IsActive)).toBe(true);
});

test('base.company: Activate/Deactivate batch fails closed when any Id is missing', async () => {
  const currency = await createTestCurrency();
  const created = await createTestCompany((currency as any).Id);
  const id = String((created as any).Id);

  let err: unknown;
  try {
    await Company.Deactivate({ Ids: [id, 'missing-company-id'] });
  } catch (e) {
    err = e;
  }
  expect(err instanceof ChoysumError).toBe(true);
  expect(Boolean((await Company.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);
});

test('base.company: Deactivate batch cannot turn off every active company', async () => {
  const active = await Company.Search(['IsActive', '=', true] as any, { fields: ['Id'], limit: 10000 } as any);
  const ids = (active || []).map(row => String((row as any).Id || '').trim()).filter(Boolean);
  expect(ids.length).toBeGreaterThan(0);

  let err: unknown;
  try {
    await Company.Deactivate({ Ids: ids });
  } catch (e) {
    err = e;
  }
  expect(err instanceof ChoysumError).toBe(true);
  expect(String((err as ChoysumError).message || '')).toMatch(/stay active/i);
  for (const id of ids) {
    expect(Boolean((await Company.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);
  }
});

test('base.company: Activate/Deactivate fail when Browse misses a loaded row', async () => {
  const currency = await createTestCurrency();
  const created = await createTestCompany((currency as any).Id);
  const id = String((created as any).Id);
  const origBrowse = Company.Browse.bind(Company);
  (Company as any).Browse = async () => null;
  try {
    await expectBaseNotFound(async () => {
      await Company.Deactivate({ Ids: [id] });
    });
  } finally {
    (Company as any).Browse = origBrowse;
  }
  await Company.Deactivate({ Ids: [id] });
  (Company as any).Browse = async () => null;
  try {
    await expectBaseNotFound(async () => {
      await Company.Activate({ Ids: [id] });
    });
  } finally {
    (Company as any).Browse = origBrowse;
  }
  await Company.Activate({ Ids: [id] });
});

test('base.company: Update CurrencyId activates an inactive currency', async () => {
  const currency = await createTestCurrency();
  const other = await Currency.Create(
    {
      Name: uid('CompanyUpdCur'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: false,
    } as any,
    ['Id', 'IsActive'] as any,
  );
  const created = await createTestCompany((currency as any).Id);
  const id = String((created as any).Id);
  const otherId = String((other as any).Id);

  await Company.Update(['Id', '=', id] as any, { CurrencyId: otherId } as any, ['Id', 'CurrencyId'] as any);
  expect(Boolean((await Currency.Browse(otherId, ['IsActive'] as any) as any).IsActive)).toBe(true);

  const third = await Currency.Create(
    {
      Name: uid('CompanyUpdCur2'),
      Code: currencyCode3(),
      DecimalDigits: 2,
      Rounding: '0.01',
      IsActive: false,
    } as any,
    ['Id'] as any,
  );
  const thirdId = String((third as any).Id);
  await Company.UpdateById(id, { CurrencyId: thirdId } as any, ['Id', 'CurrencyId'] as any);
  expect(Boolean((await Currency.Browse(thirdId, ['IsActive'] as any) as any).IsActive)).toBe(true);
});

test('base.company: CountryId onchange fills currency from the country default', async () => {
  const currency = await createTestCurrency();
  const country = await Country.Create(
    {
      Name: uid('CompanyOnchangeCountry'),
      Code: countryCode8(),
      DefaultCurrencyId: (currency as any).Id,
    } as any,
    ['Id'] as any,
  );
  const result = await Company.Onchange(
    { CountryId: String((country as any).Id) } as any,
    ['CountryId'] as any,
  );
  const value = (result as any)?.value || result;
  expect(normalizeRefId(value?.CurrencyId) || String(value?.CurrencyId || '')).toBe(String((currency as any).Id));

  const empty = await Company.Onchange({ CountryId: '' } as any, ['CountryId'] as any);
  expect(empty).toBeTruthy();
});

async function withMockUserCount(
  countImpl: (cond: unknown) => number | Promise<number>,
  fn: () => Promise<void>,
): Promise<void> {
  const previous = getServiceFactory('auth.User');
  if (previous) unregisterServiceFactory('auth.User');
  registerServiceFactory('auth.User', () => ({
    Count: async (cond: unknown) => countImpl(cond),
  }));
  try {
    await fn();
  } finally {
    unregisterServiceFactory('auth.User');
    if (previous) registerServiceFactory('auth.User', previous);
  }
}

test('base.company: Deactivate refuses a company that is a user home or active company', async () => {
  const currency = await createTestCurrency();
  const home = await createTestCompany((currency as any).Id);
  const homeId = String((home as any).Id);
  await withMockUserCount(() => 1, async () => {
    let err: unknown;
    try {
      await Company.Deactivate({ Ids: [homeId] });
    } catch (caught) {
      err = caught;
    }
    expect(err instanceof ChoysumError).toBe(true);
    expect(String((err as ChoysumError).message || '')).toMatch(/home company|active company/i);
  });

  const activeCo = await createTestCompany((currency as any).Id);
  const activeId = String((activeCo as any).Id);
  await withMockUserCount(cond => {
    const text = JSON.stringify(cond);
    return text.includes('ActiveCompanyId') ? 1 : 0;
  }, async () => {
    let err: unknown;
    try {
      await Company.Deactivate({ Ids: [activeId] });
    } catch (caught) {
      err = caught;
    }
    expect(err instanceof ChoysumError).toBe(true);
    expect(String((err as ChoysumError).message || '')).toMatch(/active company/i);
  });

  const batchA = await createTestCompany((currency as any).Id);
  const batchB = await createTestCompany((currency as any).Id);
  await withMockUserCount(() => 1, async () => {
    let err: unknown;
    try {
      await Company.Deactivate({ Ids: [String((batchA as any).Id), String((batchB as any).Id)] });
    } catch (caught) {
      err = caught;
    }
    expect(err instanceof ChoysumError).toBe(true);
  });
  await withMockUserCount(cond => {
    const text = JSON.stringify(cond);
    return text.includes('ActiveCompanyId') ? 1 : 0;
  }, async () => {
    let err: unknown;
    try {
      await Company.Deactivate({ Ids: [String((batchA as any).Id), String((batchB as any).Id)] });
    } catch (caught) {
      err = caught;
    }
    expect(err instanceof ChoysumError).toBe(true);
  });
});

test('base.company: constraint deactivate guards still refuse last, working, branch, and user companies', async () => {
  const currency = await createTestCurrency();
  const parent = await createTestCompany((currency as any).Id);
  const parentId = String((parent as any).Id);
  await createTestCompany((currency as any).Id, { ParentId: parentId });

  let branchErr: unknown;
  try {
    await assertCompanyCanDeactivate(parentId);
  } catch (caught) {
    branchErr = caught;
  }
  expect(branchErr instanceof ChoysumError).toBe(true);
  expect(String((branchErr as ChoysumError).message || '')).toMatch(/branches/i);

  const working = await createTestCompany((currency as any).Id);
  const workingId = String((working as any).Id);
  let workingErr: unknown;
  try {
    await withContext({ activeCompanyId: workingId, enabledCompanyIds: [workingId] } as any, async () => {
      await assertCompanyCanDeactivate(workingId);
    });
  } catch (caught) {
    workingErr = caught;
  }
  expect(workingErr instanceof ChoysumError).toBe(true);
  expect(String((workingErr as ChoysumError).message || '')).toMatch(/working company/i);

  const home = await createTestCompany((currency as any).Id);
  const homeId = String((home as any).Id);
  await withMockUserCount(() => 1, async () => {
    let err: unknown;
    try {
      await assertCompanyCanDeactivate(homeId);
    } catch (caught) {
      err = caught;
    }
    expect(err instanceof ChoysumError).toBe(true);
    expect(String((err as ChoysumError).message || '')).toMatch(/home company/i);
  });
  await withMockUserCount(cond => (JSON.stringify(cond).includes('ActiveCompanyId') ? 1 : 0), async () => {
    let err: unknown;
    try {
      await assertCompanyCanDeactivate(homeId);
    } catch (caught) {
      err = caught;
    }
    expect(err instanceof ChoysumError).toBe(true);
    expect(String((err as ChoysumError).message || '')).toMatch(/active company/i);
  });

  const origSearch = Company.Search.bind(Company);
  (Company as any).Search = async () => [];
  try {
    let lastErr: unknown;
    try {
      await assertCompanyCanDeactivate(homeId);
    } catch (caught) {
      lastErr = caught;
    }
    expect(lastErr instanceof ChoysumError).toBe(true);
    expect(String((lastErr as ChoysumError).message || '')).toMatch(/stay active/i);
  } finally {
    (Company as any).Search = origSearch;
  }
});

test('base.company bank account: BankId and AccountType are validated', async () => {
  const currency = await createTestCurrency();
  const company = await createTestCompany((currency as any).Id);
  const companyId = String((company as any).Id);
  const bank = await Bank.Create({ Name: uid('BankVal') } as any, ['Id'] as any);

  await withContext(
    { activeCompanyId: companyId, enabledCompanyIds: [companyId] } as any,
    async () => {
      const missingCompany = Object.create(CompanyBankAccount.prototype) as CompanyBankAccount;
      missingCompany.BankId = (bank as any).Id;
      missingCompany.AccountName = 'Main';
      missingCompany.AccountNo = '1';
      let companyErr: unknown;
      try {
        missingCompany.validateCompanyBankAccountConstraint();
      } catch (caught) {
        companyErr = caught;
      }
      expect(companyErr).toBeTruthy();
      await expectRepoValidationFailed('create', async () => {
        await CompanyBankAccount.Create(
          {
            CompanyId: companyId,
            AccountName: 'Main',
            AccountNo: '1',
          } as any,
          ['Id'] as any,
        );
      });
      await expectRepoValidationFailed('create', async () => {
        await CompanyBankAccount.Create(
          {
            CompanyId: companyId,
            BankId: (bank as any).Id,
            AccountName: 'Main',
            AccountNo: '1',
            AccountType: 'crypto',
          } as any,
          ['Id'] as any,
        );
      });
    },
  );
});
