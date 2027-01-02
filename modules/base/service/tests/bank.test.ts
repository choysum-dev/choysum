// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Bank from '@/base/service/models/bank';

import { expectRepoValidationFailed, uid } from './_helpers';

test('base.bank: Code is normalized (trim+upper)', async () => {
  const created = await Bank.Create(
    {
      Name: uid('Bank'),
      Code: ' ab12 ',
    } as any,
    ['Id', 'Code'] as any
  );

  expect(String((created as any).Code)).toBe('AB12');
});

test('base.bank: missing Name is rejected', async () => {
  await expectRepoValidationFailed('create', async () => {
    await Bank.Create(
      {
        Code: 'BK01',
      } as any,
      ['Id'] as any
    );
  }, 'Name');
});

test('base.bank: Code empty becomes null', async () => {
  const created = await Bank.Create(
    {
      Name: uid('BankEmptyCode'),
      Code: '   ',
    } as any,
    ['Id', 'Code'] as any
  );

  expect((created as any).Code).toBe(null);
});
