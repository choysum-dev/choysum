// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { condition } from '@/core/service/api/query';
import { raiseDomainError } from '@/core/service/error';
import { BaseErrCode } from '../error';
import { _t } from '../i18n';
import { createCatalogIsActiveWriteGate } from './_catalog_activate';

export const bankIsActiveGate = createCatalogIsActiveWriteGate();

async function companyBankAccountModel() {
  const { default: CompanyBankAccount } = await import('./company_bank_account');
  return CompanyBankAccount;
}

/** Refuse deactivating a bank that is still used by a company bank account. */
export async function assertBankCanDeactivate(bankId: string): Promise<void> {
  const id = String(bankId || '').trim();
  if (!id) return;
  await assertBanksCanDeactivate([id]);
}

export async function assertBanksCanDeactivate(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const CompanyBankAccount = await companyBankAccountModel();
  const used = await CompanyBankAccount.Search(
    condition({
      And: [['BankId', 'in', ids]],
    }) as any,
    { fields: ['Id'], limit: 1 } as any,
  );
  if (used?.length) {
    raiseDomainError(
      'base',
      BaseErrCode.INVALID_ARGUMENT,
      _t('Cannot deactivate a bank that is used by a company bank account', { scope: 'service/models/bank' }),
    );
  }
}
