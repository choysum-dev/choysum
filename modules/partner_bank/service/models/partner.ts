// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Compute, Field, Model } from '@/core/service';
import PartnerBase from '@/partner/service/models/partner';
import { _lt } from '../i18n';
import { pickDefaultBankAccountId } from './_bank_account_defaults';
import BankAccount from './bank_account';

/**
 * Partner extension that derives default inbound and outbound bank accounts.
 */
@Model('Partner', { companyField: 'CompanyId' })
export default class Partner extends PartnerBase {
  /** Related bank account rows. */
  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => BankAccount, inverseField: 'PartnerId' },
    string: _lt('Bank Accounts', { scope: 'partner_bank.model.Partner.fields' }),
  })
  BankAccounts?: BankAccount[];

  /** Derived default inbound bank account. */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => BankAccount },
    indexed: true,
    string: _lt('Default Inbound Bank Account', { scope: 'partner_bank.model.Partner.fields' }),
  })
  readonly DefaultInboundBankAccountId?: BankAccount;

  @Compute<Partner>('DefaultInboundBankAccountId', {
    deps: ['BankAccounts.Id', 'BankAccounts.IsDefaultInbound', 'BankAccounts.AllowInbound'],
  })
  computeDefaultInboundBankAccountId() {
    return pickDefaultBankAccountId(this.BankAccounts, 'inbound');
  }

  /** Derived default outbound bank account. */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => BankAccount },
    indexed: true,
    string: _lt('Default Outbound Bank Account', { scope: 'partner_bank.model.Partner.fields' }),
  })
  readonly DefaultOutboundBankAccountId?: BankAccount;

  @Compute<Partner>('DefaultOutboundBankAccountId', {
    deps: ['BankAccounts.Id', 'BankAccounts.IsDefaultOutbound', 'BankAccounts.AllowOutbound'],
  })
  computeDefaultOutboundBankAccountId() {
    return pickDefaultBankAccountId(this.BankAccounts, 'outbound');
  }
}
