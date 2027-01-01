// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import { normalizeRefId, normalizeOptionalText } from '@/core/service/utils/normalization';
import { _t, _lt } from '../i18n';
import { fail } from './_base_bridge';
import Company from './company';
import Bank from './bank';
import Currency from './currency';

const ACCOUNT_TYPES = new Set(['checking', 'savings', 'corporate', 'other']);

function maskAccountNo(accountNo: string): string {
  const compact = accountNo.replace(/\s+/g, '');
  if (!compact) return '';
  const last4 = compact.slice(-4);
  const hiddenLength = Math.max(compact.length - last4.length, 0);
  return `${'*'.repeat(Math.min(hiddenLength, 8))}${last4}`;
}

@Model('CompanyBankAccount', {
  companyField: 'CompanyId',
  orderBy: [
    { field: 'IsActive', order: 'desc' },
    { field: 'AccountName', order: 'asc' },
  ],
})
export default class CompanyBankAccount extends BaseModel {
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Company, onDelete: 'CASCADE' },
    notNull: true,
    index: true,
    string: _lt('Company', { scope: 'base.model.CompanyBankAccount.fields' }),
  })
  CompanyId: Company;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Bank, onDelete: 'RESTRICT' },
    condition: ['IsActive', '=', true],
    notNull: true,
    index: true,
    string: _lt('Bank', { scope: 'base.model.CompanyBankAccount.fields' }),
  })
  BankId: Bank;

  @Field({
    type: 'varchar',
    size: 120,
    notNull: true,
    index: true,
    string: _lt('Account Name', { scope: 'base.model.CompanyBankAccount.fields' }),
  })
  AccountName: string;

  @Field({
    type: 'varchar',
    size: 80,
    notNull: true,
    index: true,
    string: _lt('Account Number', { scope: 'base.model.CompanyBankAccount.fields' }),
  })
  AccountNo: string;

  @Field({
    type: 'varchar',
    size: 80,
    string: _lt('Account Number', { scope: 'base.model.CompanyBankAccount.fields' }),
    help: _lt('Masked account number for display.', { scope: 'base.model.CompanyBankAccount.fields' }),
  })
  AccountNoMasked?: string;

  @Field({
    type: 'selection',
    selection: [
      { value: 'checking', label: _lt('Checking', { scope: 'base.model.CompanyBankAccount.fields' }) },
      { value: 'savings', label: _lt('Savings', { scope: 'base.model.CompanyBankAccount.fields' }) },
      { value: 'corporate', label: _lt('Corporate', { scope: 'base.model.CompanyBankAccount.fields' }) },
      { value: 'other', label: _lt('Other', { scope: 'base.model.CompanyBankAccount.fields' }) },
    ],
    size: 20,
    index: true,
    string: _lt('Account Type', { scope: 'base.model.CompanyBankAccount.fields' }),
  })
  AccountType?: string;

  @Field({
    type: 'varchar',
    size: 50,
    index: true,
    string: _lt('IBAN', { scope: 'base.model.CompanyBankAccount.fields' }),
  })
  IBAN?: string;

  @Field({
    type: 'varchar',
    size: 40,
    index: true,
    string: _lt('Routing Code', { scope: 'base.model.CompanyBankAccount.fields' }),
  })
  RoutingCode?: string;

  @Field({
    type: 'varchar',
    size: 120,
    index: true,
    string: _lt('Branch Name', { scope: 'base.model.CompanyBankAccount.fields' }),
  })
  BranchName?: string;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Currency, onDelete: 'RESTRICT' },
    index: true,
    string: _lt('Currency', { scope: 'base.model.CompanyBankAccount.fields' }),
  })
  CurrencyId?: Currency;

  @Field({
    type: 'boolean',
    notNull: true,
    default: () => true,
    index: true,
    string: _lt('Active', { scope: 'base.model.CompanyBankAccount.fields' }),
  })
  IsActive: boolean;

  @Constraint<CompanyBankAccount>(['CompanyId', 'BankId', 'AccountName', 'AccountNo', 'AccountType'])
  validateCompanyBankAccountConstraint(): void {
    if (!normalizeRefId(this.CompanyId)) {
      fail(_t('CompanyId is required', { scope: 'service/models/company_bank_account' }));
    }
    if (!normalizeRefId(this.BankId)) {
      fail(_t('BankId is required', { scope: 'service/models/company_bank_account' }));
    }
    const accountName = String(this.AccountName || '').trim();
    if (!accountName) fail(_t('AccountName is required', { scope: 'service/models/company_bank_account' }));
    this.AccountName = accountName;
    const accountNo = String(this.AccountNo || '').trim();
    if (!accountNo) fail(_t('AccountNo is required', { scope: 'service/models/company_bank_account' }));
    this.AccountNo = accountNo;
    this.AccountNoMasked = maskAccountNo(this.AccountNo);
    const accountType = normalizeOptionalText(this.AccountType);
    if (accountType && !ACCOUNT_TYPES.has(accountType)) {
      fail(_t('AccountType must be one of checking, savings, corporate, other', { scope: 'service/models/company_bank_account' }));
    }
    this.AccountType = accountType ?? undefined;
  }
}
