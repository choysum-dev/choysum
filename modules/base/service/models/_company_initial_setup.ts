// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import moment from 'moment-timezone';
import type { ChoysumError } from '@/core/service/error';
import { newBaseError, BaseErrCode, GrpcCode } from '../error';
import { createServiceByModel, getServiceFactory } from '@/core/service/rpc';
import { getContextLang, withContext } from '@/core/service/runtime/context';
import { isIanaTimezone, listIanaTimezoneSelection } from '@/core/service/utils/datetime';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { _t } from '../i18n';
import type Company from './company';
import Country from './country';
import Currency from './currency';
import Language from './language';

/** Seed company the first-run setup writes into. */
export const INITIAL_SETUP_COMPANY_XML_ID = 'base.company_main';

/** Base / fallback language key for translated Company.Name (matches core TRANSLATED_BASE_LANG). */
const ORGANIZATION_NAME_BASE_LANG = 'en_US';

/** BCP 47-style keys used in translated Company.Name maps (e.g. en_US, zh_CN). */
const ORGANIZATION_NAME_LANG_KEY = /^[a-z]{2}_[A-Z]{2}$/;

/** Matches base.Company Name varchar size. */
const ORGANIZATION_NAME_MAX_LEN = 100;

/**
 * Build the Name lang map for first-run setup: always seed en_US, and mirror into
 * the setup UI language when it differs so Chinese input is not stored only under en_US.
 */
export function buildInitialSetupOrganizationNameMap(
  name: string,
  setupLang?: string | null,
): Record<string, string> {
  const trimmed = String(name ?? '').trim();
  const map: Record<string, string> = { [ORGANIZATION_NAME_BASE_LANG]: trimmed };
  const lang = String(setupLang ?? '').trim();
  if (lang && lang !== ORGANIZATION_NAME_BASE_LANG && ORGANIZATION_NAME_LANG_KEY.test(lang)) {
    map[lang] = trimmed;
  }
  return map;
}

/**
 * Pick a single organization name from a translated Name value (lang map or string).
 * Prefer preferredLang, then en_US, then the first non-empty string value.
 */
export function pickOrganizationNameFromLangMap(
  name: unknown,
  preferredLang?: string | null,
): string {
  if (name == null) return '';
  if (typeof name === 'string' || typeof name === 'number' || typeof name === 'boolean') {
    return String(name);
  }
  if (typeof name !== 'object' || Array.isArray(name)) return '';
  const map = name as Record<string, unknown>;
  const prefer = String(preferredLang ?? '').trim();
  if (prefer && Object.prototype.hasOwnProperty.call(map, prefer)) {
    return map[prefer] == null ? '' : String(map[prefer]);
  }
  if (Object.prototype.hasOwnProperty.call(map, ORGANIZATION_NAME_BASE_LANG)) {
    return map[ORGANIZATION_NAME_BASE_LANG] == null ? '' : String(map[ORGANIZATION_NAME_BASE_LANG]);
  }
  for (const value of Object.values(map)) {
    if (value == null) continue;
    const text = String(value).trim();
    if (text) return String(value);
  }
  return '';
}

export type InitialSetupOrganization = {
  Name: string;
  CountryCode?: string;
  CurrencyCode: string;
  /** Business timezone written to Company.Timezone. */
  Timezone: string;
};

export type InitialSetupOrganizationField = keyof InitialSetupOrganization;

export type GetInitialSetupOptionsReq = Record<string, never>;

export type GetInitialSetupOptionsResp = {
  /** Active countries only. */
  Countries: Array<{ Code: string; Name: string; DefaultCurrencyCode?: string }>;
  /** All currencies, including inactive ones (setup activates the chosen one). */
  Currencies: Array<{ Code: string; Name: string; Symbol?: string }>;
  Timezones: Array<{ Value: string; Label: string }>;
  /** Active languages only; the administrator's UI language must be one of them. */
  Languages: Array<{ Code: string; Name: string }>;
  Defaults: {
    OrganizationName: string;
    CountryCode?: string;
    CurrencyCode: string;
    Timezone: string;
    /** Seed company language when it is active; a suitable administrator UI language. */
    LanguageCode?: string;
  };
};

export type ApplyInitialSetupReq = InitialSetupOrganization & {
  /** Target company (the seed main company during first-run setup). */
  CompanyId: string;
};

export type ApplyInitialSetupResp = {
  CompanyId: string;
};

type CompanyCtor = typeof Company;

/** Soft dial of meta.MetaModelData (base does not depend on meta). */
type MetaModelDataRefService = { RefOrNull(xmlId: string): Promise<string | null> };

/**
 * Field-level INVALID_ARGUMENT; metadata `Field` names the offending
 * InitialSetupOrganization key so callers can map it to a form field.
 */
function fieldError(field: InitialSetupOrganizationField | 'CompanyId', message: string): ChoysumError {
  return newBaseError({ code: BaseErrCode.INVALID_ARGUMENT, message })
    .withGrpcCode(GrpcCode.InvalidArgument)
    .withMetadata({ Field: field });
}

function refId(value: unknown): string {
  if (value && typeof value === 'object' && 'Id' in (value as Record<string, unknown>)) {
    return normalizeRefId((value as { Id?: unknown }).Id) ?? '';
  }
  return normalizeRefId(value) ?? '';
}

function formatUtcOffset(minutes: number): string {
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `UTC${sign}${hh}:${mm}`;
}

/**
 * IANA zones labelled `(UTC±HH:MM) Name` with the offset in effect at `at`,
 * ordered by that offset and then by name.
 */
export function listSetupTimezones(at: Date = new Date()): GetInitialSetupOptionsResp['Timezones'] {
  return listIanaTimezoneSelection()
    .map(item => ({ name: item.value, offset: moment.tz(at, item.value).utcOffset() }))
    .sort((a, b) => a.offset - b.offset || a.name.localeCompare(b.name))
    .map(z => ({ Value: z.name, Label: `(${formatUtcOffset(z.offset)}) ${z.name}` }));
}

function upperCode(value: unknown): string {
  return String(value ?? '').trim().toUpperCase();
}

/**
 * Resolve the seed main company: the xml_id mapping when meta is installed,
 * otherwise the earliest-created active company.
 */
async function resolveSetupCompanyId(CompanyModel: CompanyCtor): Promise<string> {
  if (getServiceFactory('meta.MetaModelData')) {
    const MetaModelDataService = createServiceByModel<any>('meta.MetaModelData') as unknown as MetaModelDataRefService;
    const id = String((await MetaModelDataService.RefOrNull(INITIAL_SETUP_COMPANY_XML_ID)) || '').trim();
    if (id) return id;
  }
  const rows = await CompanyModel.Search(['IsActive', '=', true] as any, {
    fields: ['Id'],
    orderBy: { field: 'CreatedAt', order: 'asc' },
    limit: 1,
  } as any);
  return String((rows?.[0] as { Id?: string } | undefined)?.Id || '').trim();
}

/** Read-only choices and defaults for the first-run organization step. */
export async function getInitialSetupOptions(CompanyModel: CompanyCtor): Promise<GetInitialSetupOptionsResp> {
  const [currencyRows, countryRows, languageRows] = await Promise.all([
    Currency.Search([] as any, { fields: ['Id', 'Code', 'Name', 'Symbol'], orderBy: { field: 'Code', order: 'asc' } } as any),
    Country.Search(['IsActive', '=', true] as any, {
      fields: ['Id', 'Code', 'Name', 'DefaultCurrencyId'],
      orderBy: { field: 'Name', order: 'asc' },
    } as any),
    Language.Search(['IsActive', '=', true] as any, { fields: ['Id', 'Code', 'Name'], orderBy: { field: 'Name', order: 'asc' } } as any),
  ]);

  const currencyCodeById = new Map<string, string>();
  const currencies: GetInitialSetupOptionsResp['Currencies'] = [];
  for (const row of (currencyRows || []) as unknown as Array<Record<string, unknown>>) {
    const code = String(row.Code || '');
    currencyCodeById.set(String(row.Id || ''), code);
    const symbol = String(row.Symbol ?? '').trim();
    currencies.push({ Code: code, Name: String(row.Name || code), ...(symbol ? { Symbol: symbol } : {}) });
  }

  const countryCodeById = new Map<string, string>();
  const countries: GetInitialSetupOptionsResp['Countries'] = [];
  for (const row of (countryRows || []) as unknown as Array<Record<string, unknown>>) {
    const code = String(row.Code || '');
    countryCodeById.set(String(row.Id || ''), code);
    const defaultCurrency = currencyCodeById.get(refId(row.DefaultCurrencyId));
    countries.push({
      Code: code,
      Name: String(row.Name || code),
      ...(defaultCurrency ? { DefaultCurrencyCode: defaultCurrency } : {}),
    });
  }

  const languageCodeById = new Map<string, string>();
  const languages: GetInitialSetupOptionsResp['Languages'] = [];
  for (const row of (languageRows || []) as unknown as Array<Record<string, unknown>>) {
    const code = String(row.Code || '');
    languageCodeById.set(String(row.Id || ''), code);
    languages.push({ Code: code, Name: String(row.Name || code) });
  }

  const defaults: GetInitialSetupOptionsResp['Defaults'] = {
    OrganizationName: '',
    CurrencyCode: '',
    Timezone: '',
  };
  const companyId = await resolveSetupCompanyId(CompanyModel);
  if (companyId) {
    // Prefetch the full Name lang map so defaults are not tied to accidental unwrap lang.
    const company = (await withContext({ prefetch_langs: true }, () =>
      CompanyModel.Browse(companyId, [
        'Id',
        'Name',
        'CurrencyId',
        'Timezone',
        'CountryId',
        'LanguageId',
      ] as any)
    )) as unknown as Record<string, unknown> | null;
    if (company) {
      const languageCode = languageCodeById.get(refId(company.LanguageId));
      if (languageCode) defaults.LanguageCode = languageCode;
      const preferredNameLang = String(getContextLang() || languageCode || ORGANIZATION_NAME_BASE_LANG).trim();
      defaults.OrganizationName = pickOrganizationNameFromLangMap(company.Name, preferredNameLang);
      defaults.CurrencyCode = currencyCodeById.get(refId(company.CurrencyId)) || '';
      defaults.Timezone = String(company.Timezone || '');
      const countryCode = countryCodeById.get(refId(company.CountryId));
      if (countryCode) defaults.CountryCode = countryCode;
    }
  }

  return {
    Countries: countries,
    Currencies: currencies,
    Timezones: listSetupTimezones(),
    Languages: languages,
    Defaults: defaults,
  };
}

type ResolvedOrganization = {
  name: string;
  currency: { id: string; isActive: boolean };
  countryId: string | null;
  timezone: string;
};

/** Validate organization input and resolve codes to row ids; read-only. */
export async function resolveInitialSetupOrganization(input: InitialSetupOrganization): Promise<ResolvedOrganization> {
  const name = String(input?.Name ?? '').trim();
  if (!name) {
    throw fieldError('Name', _t('Organization name is required', { scope: 'service/models/company' }));
  }
  if (name.length > ORGANIZATION_NAME_MAX_LEN) {
    throw fieldError('Name', _t('Organization name is too long', { scope: 'service/models/company' }));
  }

  const currencyCode = upperCode(input?.CurrencyCode);
  if (!currencyCode) {
    throw fieldError('CurrencyCode', _t('Base currency is required', { scope: 'service/models/company' }));
  }
  const [currency] = (await Currency.Search(['Code', '=', currencyCode] as any, {
    fields: ['Id', 'IsActive'],
    limit: 1,
  } as any)) as Array<{ Id?: string; IsActive?: boolean }>;
  if (!currency?.Id) {
    throw fieldError('CurrencyCode', _t('Unknown currency: %s', { scope: 'service/models/company' }, currencyCode));
  }

  let countryId: string | null = null;
  const countryCode = upperCode(input?.CountryCode);
  if (countryCode) {
    const [country] = (await Country.Search(
      { And: [['Code', '=', countryCode], ['IsActive', '=', true]] } as any,
      { fields: ['Id'], limit: 1 } as any
    )) as Array<{ Id?: string }>;
    if (!country?.Id) {
      throw fieldError('CountryCode', _t('Unknown or inactive country: %s', { scope: 'service/models/company' }, countryCode));
    }
    countryId = String(country.Id);
  }

  const timezone = String(input?.Timezone ?? '').trim();
  if (!isIanaTimezone(timezone)) {
    throw fieldError('Timezone', _t('Invalid IANA timezone: %s', { scope: 'service/models/company' }, timezone));
  }

  return {
    name,
    currency: { id: String(currency.Id), isActive: currency.IsActive !== false },
    countryId,
    timezone,
  };
}

/**
 * Write the first-run organization onto CompanyId: activate the chosen currency
 * when inactive, then replace Name translations and set currency, timezone,
 * and country. Company.LanguageId is left unchanged. Idempotent for identical input.
 */
export async function applyInitialSetup(CompanyModel: CompanyCtor, req: ApplyInitialSetupReq): Promise<ApplyInitialSetupResp> {
  const companyId = normalizeRefId(req?.CompanyId);
  if (!companyId) {
    throw fieldError('CompanyId', _t('CompanyId is required', { scope: 'service/models/company' }));
  }
  const org = await resolveInitialSetupOrganization(req);
  const existing = await CompanyModel.Search(['Id', '=', companyId] as any, { fields: ['Id'], limit: 1 } as any);
  if (!existing?.length) {
    throw newBaseError({
      code: BaseErrCode.NOT_FOUND,
      message: _t('Company not found: %s', { scope: 'service/models/company' }, companyId),
    })
      .withGrpcCode(GrpcCode.NotFound)
      .withMetadata({ Field: 'CompanyId' });
  }

  await CompanyModel.withSavepoint(async () => {
    if (!org.currency.isActive) {
      await Currency.UpdateById(org.currency.id, { IsActive: true } as any, ['Id'] as any);
    }
    // Replace mode drops seed placeholders. Seed en_US always; also write the setup
    // UI language key so a Chinese org name is not stored only under en_US.
    const setupLang = String(getContextLang() || ORGANIZATION_NAME_BASE_LANG).trim();
    const nameMap = buildInitialSetupOrganizationNameMap(org.name, setupLang);
    await withContext({ translated_write_replace: true }, () =>
      CompanyModel.UpdateById(
        companyId,
        {
          Name: nameMap,
          CurrencyId: org.currency.id,
          Timezone: org.timezone,
          CountryId: org.countryId,
        } as any,
        ['Id'] as any
      )
    );
  });

  return { CompanyId: companyId };
}
