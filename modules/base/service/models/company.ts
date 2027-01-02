// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, lockRowsById } from '@/core/service';
import type { ModelCtor, RowOf } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import { Onchange } from '@/core/service/api/onchange';
import { condition, type QueryCondition, type SoftDeleteOptions } from '@/core/service/api/query';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection } from '@/core/service/api/selection';
import { normalizeRefId, assertRequiredText as assertRequiredTextCore, normalizeOptionalText } from '@/core/service/utils/normalization';
import { isIanaTimezone, listIanaTimezoneSelection } from '@/core/service/utils/datetime';
import { raiseDomainError } from '@/core/service/error';
import { BaseErrCode } from '../error';
import { _t, _lt } from '../i18n';
import Address from './address';
import Country from './country';
import Currency from './currency';
import Language from './language';
import CompanyBankAccount from './company_bank_account';
import { fail, mapNormalizationToBase, assertRequiredTranslatedText } from './_base_bridge';
import { lockCompanyTreeWrite } from './_company_tree_lock';
import { ensureCurrencyActive } from './_ensure_currency_active';
import {
  assertCompaniesCanActivate,
  assertCompaniesCanDeactivate,
  assertCompanyCanDeactivate,
  assertCompanyParentActiveOnActivate,
  isCompanyIsActiveInternalWrite,
  loadCompanyActiveRows,
  normalizeCompanyIds,
  sortCompanyIdsByTreeDepth,
  withCompanyIsActiveInternalWrite,
} from './_company_activate';
import {
  applyInitialSetup,
  getInitialSetupOptions,
  type ApplyInitialSetupReq,
  type ApplyInitialSetupResp,
  type GetInitialSetupOptionsReq,
  type GetInitialSetupOptionsResp,
} from './_company_initial_setup';

export type {
  ApplyInitialSetupReq,
  ApplyInitialSetupResp,
  GetInitialSetupOptionsReq,
  GetInitialSetupOptionsResp,
  InitialSetupOrganization,
} from './_company_initial_setup';

/** Activate command envelope (gRPC: base.Company/Activate). */
export type CompanyActivateReq = {
  Ids: string[];
};

/** One company after Activate: it can be chosen as a working company again. */
export type CompanyActivateRecord = {
  Id: string;
  Code: string;
  IsActive: true;
};

/** Activate result in the same order as the request Ids. */
export type CompanyActivateResp = {
  Records: CompanyActivateRecord[];
};

/** Deactivate command envelope (gRPC: base.Company/Deactivate). */
export type CompanyDeactivateReq = {
  Ids: string[];
};

/** One company after Deactivate: it stays on file but cannot be chosen as a working company. */
export type CompanyDeactivateRecord = {
  Id: string;
  Code: string;
  IsActive: false;
};

/** Deactivate result in the same order as the request Ids. */
export type CompanyDeactivateResp = {
  Records: CompanyDeactivateRecord[];
};

@Model('Company', {
  parentField: 'ParentId',
  orderBy: [
    { field: 'IsActive', order: 'desc' },
    { field: 'Name', order: 'asc' },
  ],
})
export default class Company extends BaseModel {
  @Field({
    type: 'varchar',
    size: 100,
    notNull: true,
    translate: true,
    index: 'trigram',
    string: _lt('Name', { scope: 'base.model.Company.fields' }),
  })
  Name: string;

  @Field({
    type: 'varchar',
    size: 40,
    unique: true,
    notNull: true,
    index: true,
    string: _lt('Code', { scope: 'base.model.Company.fields' }),
    help: _lt('Short unique code used in references and integrations.', { scope: 'base.model.Company.fields' }),
  })
  Code: string;

  @Field({
    type: 'image',
    string: _lt('Logo', { scope: 'base.model.Company.fields' }),
  })
  Logo?: string;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Company, onDelete: 'RESTRICT' },
    condition: ['IsActive', '=', true],
    index: true,
    checkEnabledCompany: false,
    string: _lt('Parent Company', { scope: 'base.model.Company.fields' }),
    help: _lt('Parent in the company tree; cannot be self or a descendant.', {
      scope: 'base.model.Company.fields',
    }),
  })
  ParentId?: Company;

  @Field({
    type: 'selection',
    selection: () => listIanaTimezoneSelection(),
    size: 64,
    notNull: true,
    tracking: true,
    string: _lt('Time Zone', { scope: 'base.model.Company.fields' }),
    help: _lt('IANA timezone for business dates and scheduled jobs in this company.', {
      scope: 'base.model.Company.fields',
    }),
  })
  Timezone: string;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Currency, onDelete: 'RESTRICT' },
    notNull: true,
    index: true,
    tracking: true,
    string: _lt('Base Currency', { scope: 'base.model.Company.fields' }),
    help: _lt('Reporting currency; foreign amounts convert to this currency.', {
      scope: 'base.model.Company.fields',
    }),
  })
  CurrencyId: Currency;

  @Field({
    type: 'boolean',
    notNull: true,
    default: () => true,
    index: true,
    tracking: true,
    string: _lt('Active', { scope: 'base.model.Company.fields' }),
    help: _lt('Inactive companies stay on file but cannot be chosen as a working company. After create, change this with Activate or Deactivate.', {
      scope: 'base.model.Company.fields',
    }),
  })
  IsActive: boolean;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Language, onDelete: 'RESTRICT' },
    condition: ['IsActive', '=', true],
    index: true,
    string: _lt('Language', { scope: 'base.model.Company.fields' }),
    help: _lt('Default language for this company. Empty uses the session language.', {
      scope: 'base.model.Company.fields',
    }),
  })
  LanguageId?: Language;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Country, onDelete: 'RESTRICT' },
    index: true,
    string: _lt('Company Country', { scope: 'base.model.Company.fields' }),
    help: _lt('Used for localization and the default currency. It can differ from the address country.', {
      scope: 'base.model.Company.fields',
    }),
  })
  CountryId?: Country;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Address, onDelete: 'RESTRICT' },
    index: true,
    string: _lt('Address', { scope: 'base.model.Company.fields' }),
  })
  AddressId?: Address;

  @Field({
    type: 'varchar',
    size: 40,
    index: true,
    string: _lt('Phone', { scope: 'base.model.Company.fields' }),
  })
  Phone?: string;

  @Field({
    type: 'varchar',
    size: 120,
    index: true,
    string: _lt('Email', { scope: 'base.model.Company.fields' }),
  })
  Email?: string;

  @Field({
    type: 'varchar',
    size: 200,
    string: _lt('Website', { scope: 'base.model.Company.fields' }),
  })
  Website?: string;

  @Field({
    type: 'varchar',
    size: 40,
    index: true,
    string: _lt('Tax ID', { scope: 'base.model.Company.fields' }),
    help: _lt('Company tax / VAT identifier.', { scope: 'base.model.Company.fields' }),
  })
  Vat?: string;

  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => Company, inverseField: 'ParentId' },
    string: _lt('Branches', { scope: 'base.model.Company.fields' }),
  })
  ChildCompanies?: Company[];

  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => CompanyBankAccount, inverseField: 'CompanyId' },
    string: _lt('Bank Accounts', { scope: 'base.model.Company.fields' }),
  })
  BankAccounts?: CompanyBankAccount[];

  private static assertRequiredText(value: unknown, fieldName: string): string {
    return mapNormalizationToBase(
      () => assertRequiredTextCore(value),
      () => _t('%s is required', { scope: 'service/models/company' }, fieldName)
    );
  }

  private static async ensureUnique(values: {
    Name?: unknown;
    Code?: unknown;
  }, currentId?: string): Promise<void> {
    const name = assertRequiredTranslatedText(values.Name, 'Name');
    const code = this.assertRequiredText(values.Code, 'Code');

    const byCode = await this.Search(condition<Company>({ And: [['Code', '=', code]] }), { fields: ['Id'], limit: 2 });
    const codeConflict = (byCode || []).some(item => String(item?.Id || '') !== String(currentId || ''));
    if (codeConflict) fail(_t('Company Code must be unique', { scope: 'service/models/company' }));

    values.Name = name;
    values.Code = code;
  }

  private static assertCurrencyId(value: unknown): string {
    const id = normalizeRefId(value);
    if (!id) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('CurrencyId is required', { scope: 'service/models/company' }));
    }
    return id;
  }

  private static assertTimezone(value: unknown): string {
    const timezone = String(value ?? '').trim();
    if (!timezone) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('Timezone is required', { scope: 'service/models/company' }));
    }
    if (!isIanaTimezone(timezone)) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('Invalid IANA timezone: %s', { scope: 'service/models/company' }, timezone));
    }
    return timezone;
  }

  private static async validateParentUpdate(targetId: string, parentIdRaw: unknown): Promise<void> {
    const parentId = normalizeRefId(parentIdRaw);
    if (!parentId) return;

    if (parentId === targetId) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('ParentId cannot be self', { scope: 'service/models/company' }));
    }

    const found = await this.Search(
      condition<Company>({
        And: [
          ['Id', 'child_of', targetId],
          ['Id', '=', parentId],
        ],
      }),
      { limit: 1, fields: ['Id'], withDeleted: true }
    );
    if (found?.[0]) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('ParentId cannot be a descendant of the company', { scope: 'service/models/company' }));
    }
  }

  @Constraint<Company>(['Name', 'Code', 'Timezone', 'CurrencyId', 'ParentId', 'Phone', 'Email', 'Website', 'Vat', 'IsActive'])
  async validateCompanyConstraint(): Promise<void> {
    const currentId = String(this.Id || '').trim() || undefined;

    // Timezone and CurrencyId are always required; normalize on `this`
    // so the draft proxy auto-collects the writeback.
    this.Timezone = Company.assertTimezone(this.Timezone);
    this.CurrencyId = Company.assertCurrencyId(this.CurrencyId) as unknown as Currency;
    this.Phone = normalizeOptionalText(this.Phone) ?? undefined;
    this.Email = normalizeOptionalText(this.Email, { lower: true }) ?? undefined;
    this.Website = normalizeOptionalText(this.Website) ?? undefined;
    this.Vat = normalizeOptionalText(this.Vat) ?? undefined;

    await Company.ensureUnique(this, currentId);

    if (currentId) {
      await Company.validateParentUpdate(currentId, this.ParentId);
    }

    const nextActive = this.IsActive !== false;
    if (nextActive) {
      await assertCompanyParentActiveOnActivate(this.ParentId);
    }

    // After create, IsActive flips only via Activate/Deactivate.
    if (currentId) {
      const existingRows = await Company.Search(['Id', '=', currentId], { fields: ['IsActive', 'ParentId'], limit: 1 });
      if (!existingRows?.length) {
        return;
      }
      const prevActive = Boolean(existingRows[0]?.IsActive);
      if (this.IsActive !== undefined && Boolean(this.IsActive) !== prevActive) {
        if (!isCompanyIsActiveInternalWrite(currentId)) {
          raiseDomainError(
            'base',
            BaseErrCode.INVALID_ARGUMENT,
            _t('Use Company.Activate or Company.Deactivate to change active state', {
              scope: 'service/models/company',
            }),
          );
        }
      }
      if (this.IsActive === false && prevActive) {
        await assertCompanyCanDeactivate(currentId);
      }
      if (this.IsActive === true && !prevActive) {
        const parentId = this.ParentId !== undefined ? this.ParentId : existingRows[0]?.ParentId;
        await assertCompanyParentActiveOnActivate(parentId);
      }
    }
  }

  /**
   * Make companies available as working companies (sets IsActive=true).
   * Parents in the same batch are activated before their branches.
   * gRPC: base.Company/Activate
   */
  public static async Activate(req: CompanyActivateReq): Promise<CompanyActivateResp> {
    const ids = normalizeCompanyIds(req?.Ids);
    if (!ids.length) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('Ids is required', { scope: 'service/models/company' }));
    }
    await lockRowsById(this, ids);
    const rows = await loadCompanyActiveRows(ids);
    await assertCompaniesCanActivate(rows);
    const ordered = await sortCompanyIdsByTreeDepth(rows, 'asc');
    const byId = new Map<string, CompanyActivateRecord>();
    for (const id of ordered) {
      byId.set(id, await withCompanyIsActiveInternalWrite(id, async () => {
        const row = await this.Browse(id, ['Id', 'Code', 'IsActive', 'ParentId'] as const);
        if (!row) {
          raiseDomainError('base', BaseErrCode.NOT_FOUND, _t('Company not found', { scope: 'service/models/company' }));
        }
        await assertCompanyParentActiveOnActivate((row as Company).ParentId);
        const updated = await this.UpdateById(id, { IsActive: true } as Partial<Company>, ['Id', 'Code', 'IsActive'] as const);
        return {
          Id: String((updated as Company).Id || id),
          Code: String((updated as Company).Code || (row as Company).Code || ''),
          IsActive: true as const,
        };
      }));
    }
    return { Records: ids.map(id => byId.get(id)!) };
  }

  /**
   * Keep companies on file but stop them from being chosen as a working company (sets IsActive=false).
   * Branches in the same batch are deactivated before their parents.
   * gRPC: base.Company/Deactivate
   */
  public static async Deactivate(req: CompanyDeactivateReq): Promise<CompanyDeactivateResp> {
    const ids = normalizeCompanyIds(req?.Ids);
    if (!ids.length) {
      raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, _t('Ids is required', { scope: 'service/models/company' }));
    }
    await lockRowsById(this, ids);
    const rows = await loadCompanyActiveRows(ids);
    await assertCompaniesCanDeactivate(ids);
    const ordered = await sortCompanyIdsByTreeDepth(rows, 'desc');
    const byId = new Map<string, CompanyDeactivateRecord>();
    for (const id of ordered) {
      byId.set(id, await withCompanyIsActiveInternalWrite(id, async () => {
        const row = await this.Browse(id, ['Id', 'Code', 'IsActive'] as const);
        if (!row) {
          raiseDomainError('base', BaseErrCode.NOT_FOUND, _t('Company not found', { scope: 'service/models/company' }));
        }
        const updated = await this.UpdateById(id, { IsActive: false } as Partial<Company>, ['Id', 'Code', 'IsActive'] as const);
        return {
          Id: String((updated as Company).Id || id),
          Code: String((updated as Company).Code || (row as Company).Code || ''),
          IsActive: false as const,
        };
      }));
    }
    return { Records: ids.map(id => byId.get(id)!) };
  }

  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F,
  ): Promise<any> {
    const parentId = normalizeRefId((value as { ParentId?: unknown }).ParentId);
    if (parentId) await lockCompanyTreeWrite([], [parentId]);
    await ensureCurrencyActive((value as { CurrencyId?: unknown }).CurrencyId);
    return super.Create(value as any, returnFields as any);
  }

  static override async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    query: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    const parentChanged = Object.prototype.hasOwnProperty.call(values || {}, 'ParentId');
    if (parentChanged) {
      const rows = await Company.Search(query as QueryCondition<Company>, {
        fields: ['Id'],
        ...(options || {}),
        withDeleted: true,
      } as any);
      const parentId = normalizeRefId((values as { ParentId?: unknown }).ParentId);
      await lockCompanyTreeWrite(
        (rows || []).map(row => String(row.Id || '')),
        parentId ? [parentId] : [],
      );
    }
    if (Object.prototype.hasOwnProperty.call(values || {}, 'CurrencyId')) {
      await ensureCurrencyActive((values as { CurrencyId?: unknown }).CurrencyId);
    }
    return super.Update(query as any, values as any, returnFields as any, options);
  }

  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    const parentChanged = Object.prototype.hasOwnProperty.call(values || {}, 'ParentId');
    if (parentChanged) {
      const parentId = normalizeRefId((values as { ParentId?: unknown }).ParentId);
      await lockCompanyTreeWrite([String(id || '')], parentId ? [parentId] : []);
    }
    if (Object.prototype.hasOwnProperty.call(values || {}, 'CurrencyId')) {
      await ensureCurrencyActive((values as { CurrencyId?: unknown }).CurrencyId);
    }
    return super.UpdateById(id, values as any, returnFields as any, options);
  }

  /** Fill the reporting currency from the selected country's default when creating or when currency is empty. */
  @Onchange<Company>('CountryId')
  async onchangeCountryId() {
    const countryId = normalizeRefId(this.CountryId);
    if (!countryId) return;
    const country = await Country.Browse(countryId, ['Id', 'DefaultCurrencyId'] as any);
    const next = normalizeRefId((country as any)?.DefaultCurrencyId);
    if (!next) return;
    const current = normalizeRefId(this.CurrencyId);
    if (!current || !this.Id) {
      this.CurrencyId = next as unknown as Currency;
    }
  }

  /**
   * Choices and defaults for the first-run organization step: countries,
   * all currencies (inactive included), IANA timezones, active languages, and
   * the seed main company's current values. Read-only.
   * gRPC: base.Company/GetInitialSetupOptions (setupgate admits it only while setup is pending).
   */
  public static async GetInitialSetupOptions(_req: GetInitialSetupOptionsReq): Promise<GetInitialSetupOptionsResp> {
    return await getInitialSetupOptions(this);
  }

  /**
   * Apply the first-run organization to CompanyId: activates the chosen currency,
   * replaces Name translations, and sets currency, business timezone, and country.
   * Company.LanguageId is left unchanged. Field-level validation errors carry metadata `Field`.
   * gRPC: base.Company/ApplyInitialSetup (regular method access; admins only).
   */
  public static async ApplyInitialSetup(req: ApplyInitialSetupReq): Promise<ApplyInitialSetupResp> {
    return await applyInitialSetup(this, req);
  }
}
