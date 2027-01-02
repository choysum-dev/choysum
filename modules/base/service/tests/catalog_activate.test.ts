// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Bank from '@/base/service/models/bank';
import Company from '@/base/service/models/company';
import CompanyBankAccount from '@/base/service/models/company_bank_account';
import Sequence from '@/base/service/models/sequence';
import { ChoysumError } from '@/core/service/error';
import { withContext as withModelContext } from '@/core/service/api/context';

import { companyCode8, uid } from './_helpers';

test('base.bank: UpdateById cannot change IsActive; Activate/Deactivate can', async () => {
  const created = await Bank.Create(
    { Name: uid('BankAct'), Code: uid('BK').slice(-8), IsActive: true } as any,
    ['Id', 'Code'] as any,
  );
  const id = String((created as any).Id);
  const code = String((created as any).Code);

  let bypassErr: unknown;
  try {
    await Bank.UpdateById(id, { IsActive: false } as any, ['Id', 'IsActive'] as any);
  } catch (err) {
    bypassErr = err;
  }
  expect(bypassErr instanceof ChoysumError).toBe(true);
  expect(String((bypassErr as ChoysumError).message || '')).toMatch(/Activate|Deactivate/i);

  const deactivated = await Bank.Deactivate({ Ids: [id] });
  expect(deactivated.Records).toEqual([{ Id: id, Code: code, IsActive: false }]);
  const activated = await Bank.Activate({ Ids: [id] });
  expect(activated.Records).toEqual([{ Id: id, Code: code, IsActive: true }]);
});

test('base.bank: Deactivate refuses a bank used by a company bank account', async () => {
  const [main] = await Company.Search(['Code', '=', 'MAIN'] as any, { fields: ['Id'], limit: 1 } as any);
  const companyId = String((main as any)?.Id || '');
  expect(companyId).toBeTruthy();
  const bank = await Bank.Create({ Name: uid('BankUsed'), IsActive: true } as any, ['Id'] as any);
  const bankId = String((bank as any).Id);

  await withModelContext(
    { activeCompanyId: companyId, enabledCompanyIds: [companyId] } as any,
    async () => {
      await CompanyBankAccount.Create(
        {
          CompanyId: companyId,
          BankId: bankId,
          AccountName: uid('Acct'),
          AccountNo: '622200001111',
          AccountType: 'checking',
          IsActive: true,
        } as any,
        ['Id'] as any,
      );
    },
  );

  let err: unknown;
  try {
    await Bank.Deactivate({ Ids: [bankId] });
  } catch (e) {
    err = e;
  }
  expect(err instanceof ChoysumError).toBe(true);
  expect(String((err as ChoysumError).message || '')).toMatch(/company bank account/i);
  expect(Boolean((await Bank.Browse(bankId, ['IsActive'] as any) as any).IsActive)).toBe(true);
});

test('base.sequence: UpdateById cannot change IsActive; Activate/Deactivate can', async () => {
  const created = await Sequence.Create(
    {
      Name: uid('SeqAct'),
      Code: `act.${companyCode8()}`,
      Padding: 3,
      NextNumber: '1',
      IsActive: true,
    } as any,
    ['Id', 'Code'] as any,
  );
  const id = String((created as any).Id);
  const code = String((created as any).Code);

  let bypassErr: unknown;
  try {
    await Sequence.UpdateById(id, { IsActive: false } as any, ['Id', 'IsActive'] as any);
  } catch (err) {
    bypassErr = err;
  }
  expect(bypassErr instanceof ChoysumError).toBe(true);
  expect(String((bypassErr as ChoysumError).message || '')).toMatch(/Activate|Deactivate/i);

  const deactivated = await Sequence.Deactivate({ Ids: [id] });
  expect(deactivated.Records[0]).toEqual({ Id: id, Code: code, IsActive: false });
  const activated = await Sequence.Activate({ Ids: [id] });
  expect(activated.Records[0]).toEqual({ Id: id, Code: code, IsActive: true });
});
