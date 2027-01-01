// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Company from '@/base/service/models/company';
import Address from '@/base/service/models/address';
import Bank from '@/base/service/models/bank';
import CompanyBankAccount from '@/base/service/models/company_bank_account';
import Country from '@/base/service/models/country';
import Currency from '@/base/service/models/currency';
import { MetadataStorage } from '@/core/service/api/metadata';
import { withContext } from '@/core/service/api/context';
import { normalizeRefId } from '@/core/service/utils/normalization';

import { companyCode8, currencyCode3, expectRepoValidationFailed, uid } from './_helpers';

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
  const bank = await Bank.Create({ Name: uid('Bank'), IsActive: true } as any, ['Id'] as any);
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
          IsActive: true,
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
            IsActive: true,
          } as any,
          ['Id'] as any
        );
      });
    }
  );
});
