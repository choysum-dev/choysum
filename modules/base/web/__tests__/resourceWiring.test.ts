// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getRouteActionsFromMeta, type ModelActions } from '@/core/web/resource';
import { baseMenus, baseSettingsAppMenu } from '../menu/menus';
import { baseRoutes } from '../route/routes';
import { addressActions } from '../views/address_actions';
import { bankActions, bankActivateAction, bankDeactivateAction } from '../views/bank_actions';
import { cityActions } from '../views/city_actions';
import { companyActions, companyActivateAction, companyDeactivateAction } from '../views/company_actions';
import { countryActions } from '../views/country_actions';
import { currencyActions, currencyActivateAction, currencyDeactivateAction } from '../views/currency_actions';
import { exchangeRateActions } from '../views/exchange_rate_actions';
import {
  languageActions,
  languageActivateAction,
  languageDeactivateAction,
  languageReloadTerminologyAction,
} from '../views/language_actions';
import { sequenceActions, sequenceActivateAction, sequenceDeactivateAction } from '../views/sequence_actions';
import { sequenceIdempotencyActions } from '../views/sequence_idempotency_actions';
import { stateActions } from '../views/state_actions';
import { uomActions, uomActivateAction, uomDeactivateAction } from '../views/uom_actions';
import { uomCategoryActions } from '../views/uom_category_actions';
import {
  appSettingActions,
  fieldDefaultActions,
  propertyDefinitionActions,
  translationTermEditAction,
} from '../views/settings_actions';

function crudActions(bundle: ModelActions): string[] {
  return [bundle.create, bundle.edit, bundle.delete, bundle.restore, bundle.copy].map(id => String(id || ''));
}

function flattenMenus(items: typeof baseMenus): typeof baseMenus {
  const out: typeof baseMenus = [];
  for (const item of items) {
    out.push(item);
    if (item.children?.length) out.push(...flattenMenus(item.children));
  }
  return out;
}

const collections = [
  {
    list: 'CompanyList',
    create: 'CompanyCreate',
    detail: 'CompanyDetail',
    path: 'base/companies',
    model: 'base.Company',
    actions: [...crudActions(companyActions), 'base.action.company_activate', 'base.action.company_deactivate'],
  },
  { list: 'AddressList', create: 'AddressCreate', detail: 'AddressDetail', path: 'base/addresses', model: 'base.Address', actions: crudActions(addressActions) },
  {
    list: 'BankList',
    create: 'BankCreate',
    detail: 'BankDetail',
    path: 'base/banks',
    model: 'base.Bank',
    actions: [...crudActions(bankActions), 'base.action.bank_activate', 'base.action.bank_deactivate'],
    createActions: crudActions(bankActions),
  },
  {
    list: 'CountryList',
    create: 'CountryCreate',
    detail: 'CountryDetail',
    path: 'base/countries',
    model: 'base.Country',
    actions: crudActions(countryActions),
    createActions: crudActions(countryActions),
  },
  {
    list: 'StateList',
    create: 'StateCreate',
    detail: 'StateDetail',
    path: 'base/states',
    model: 'base.State',
    actions: crudActions(stateActions),
    createActions: crudActions(stateActions),
  },
  {
    list: 'CityList',
    create: 'CityCreate',
    detail: 'CityDetail',
    path: 'base/cities',
    model: 'base.City',
    actions: crudActions(cityActions),
    createActions: crudActions(cityActions),
  },
  {
    list: 'CurrencyList',
    create: 'CurrencyCreate',
    detail: 'CurrencyDetail',
    path: 'base/currencies',
    model: 'base.Currency',
    actions: [...crudActions(currencyActions), 'base.action.currency_activate', 'base.action.currency_deactivate'],
  },
  { list: 'ExchangeRateList', create: 'ExchangeRateCreate', detail: 'ExchangeRateDetail', path: 'base/exchange-rates', model: 'base.ExchangeRate', actions: crudActions(exchangeRateActions) },
  {
    list: 'LanguageList',
    create: 'LanguageCreate',
    detail: 'LanguageDetail',
    path: 'base/languages',
    model: 'base.Language',
    actions: [
      ...crudActions(languageActions),
      'base.action.language_activate',
      'base.action.language_deactivate',
      'base.action.language_reload_terminology',
    ],
  },
  {
    list: 'SequenceList',
    create: 'SequenceCreate',
    detail: 'SequenceDetail',
    path: 'base/sequences',
    model: 'base.Sequence',
    actions: [...crudActions(sequenceActions), 'base.action.sequence_activate', 'base.action.sequence_deactivate'],
    createActions: crudActions(sequenceActions),
  },
  {
    list: 'UoMCategoryList',
    create: 'UoMCategoryCreate',
    detail: 'UoMCategoryDetail',
    path: 'base/uom-categories',
    model: 'base.UoMCategory',
    actions: crudActions(uomCategoryActions),
    createActions: crudActions(uomCategoryActions),
  },
  {
    list: 'UoMList',
    create: 'UoMCreate',
    detail: 'UoMDetail',
    path: 'base/uoms',
    model: 'base.UoM',
    actions: [...crudActions(uomActions), 'base.action.uo_m_activate', 'base.action.uo_m_deactivate'],
    createActions: crudActions(uomActions),
  },
] as const;

test('base resource wiring: catalog routes declare CRUD actions including restore', () => {
  const byName = Object.fromEntries(baseRoutes.map(route => [String(route.name), route]));

  for (const item of collections) {
    for (const name of [item.list, item.detail]) {
      expect(getRouteActionsFromMeta(byName[name]?.meta as any)).toEqual(item.actions);
    }
    expect(getRouteActionsFromMeta(byName[item.create]?.meta as any)).toEqual(
      'createActions' in item && item.createActions
        ? item.createActions
        : item.list === 'LanguageList'
          ? crudActions(languageActions)
          : item.list === 'CompanyList' || item.list === 'CurrencyList'
            ? crudActions(item.list === 'CompanyList' ? companyActions : currencyActions)
            : item.actions,
    );
    expect(byName[item.list]?.path).toBe(item.path);
    expect(byName[item.list]?.meta).toMatchObject({
      viewKind: 'list',
      pageKind: 'collection',
      model: item.model,
    });
    expect(byName[item.create]?.path).toBe(`${item.path}/new`);
    expect(byName[item.detail]?.path).toBe(`${item.path}/:id`);
  }
});

test('base resource wiring: issued numbers stay an inspection surface', () => {
  const byName = Object.fromEntries(baseRoutes.map(route => [String(route.name), route]));
  expect(getRouteActionsFromMeta(byName.SequenceIdempotencyList?.meta as any)).toEqual([]);
  expect(getRouteActionsFromMeta(byName.SequenceIdempotencyDetail?.meta as any)).toEqual([]);
  expect(byName.SequenceIdempotencyCreate).toBeUndefined();
  expect(byName.SequenceIdempotencyList?.path).toBe('base/sequence-idempotencies');
  expect(byName.SequenceIdempotencyList?.meta).toMatchObject({
    viewKind: 'list',
    pageKind: 'collection',
    model: 'base.SequenceIdempotency',
  });
  expect(sequenceIdempotencyActions.create).toBeUndefined();
  expect(sequenceIdempotencyActions.delete).toBeUndefined();
  expect(sequenceIdempotencyActions.restore).toBeUndefined();
});

test('base resource wiring: shared action bundles match route literals', () => {
  expect(companyActions.restore).toBe('base.action.company_restore');
  expect(companyActivateAction).toBe('base.action.company_activate');
  expect(companyDeactivateAction).toBe('base.action.company_deactivate');
  expect(currencyActivateAction).toBe('base.action.currency_activate');
  expect(currencyDeactivateAction).toBe('base.action.currency_deactivate');
  expect(languageActivateAction).toBe('base.action.language_activate');
  expect(languageDeactivateAction).toBe('base.action.language_deactivate');
  expect(bankActivateAction).toBe('base.action.bank_activate');
  expect(bankDeactivateAction).toBe('base.action.bank_deactivate');
  expect(sequenceActivateAction).toBe('base.action.sequence_activate');
  expect(sequenceDeactivateAction).toBe('base.action.sequence_deactivate');
  expect(uomActivateAction).toBe('base.action.uo_m_activate');
  expect(uomDeactivateAction).toBe('base.action.uo_m_deactivate');
  expect(languageReloadTerminologyAction).toBe('base.action.language_reload_terminology');
  expect(translationTermEditAction).toBe('base.action.translation_term_edit');
  expect(appSettingActions.create).toBe('base.action.app_setting_create');
  expect(fieldDefaultActions.edit).toBe('base.action.field_default_edit');
  expect(propertyDefinitionActions.delete).toBe('base.action.property_definition_delete');
});

test('base resource wiring: master-data menus keep stable collection paths', () => {
  const leaves = flattenMenus(baseMenus).filter(item => item.path);
  expect(leaves.find(item => item.id === 'base.menu.company')?.path).toBe('/base/companies');
  expect(leaves.find(item => item.id === 'base.menu.sequence_idempotency')?.path).toBe('/base/sequence-idempotencies');
  expect(leaves.find(item => item.id === 'base.menu.uom')?.path).toBe('/base/uoms');
  expect(baseSettingsAppMenu.children?.some(child => child.path === '/web/app-settings/base')).toBe(true);
});

test('base resource wiring: Settings lists use shared web host paths', () => {
  const byName = Object.fromEntries(baseRoutes.map(route => [String(route.name), route]));
  expect(byName.AppSettingList_base?.path).toBe('web/app-settings/base');
  expect(byName.FieldDefaultList_base?.path).toBe('web/field-defaults/base');
  expect(byName.PropertyDefinitionList_base?.path).toBe('web/property-definitions/base');
  expect(byName.TranslationTermList_base?.path).toBe('web/terminology/base');
  expect(byName.AppSettingList_base?.meta).toMatchObject({
    requiresAuth: true,
    appSettingApplication: 'base',
    viewKind: 'list',
  });
});
