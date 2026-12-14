// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { RouteRecordRaw } from 'vue-router';
import { defineRoute } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';
import {
  appSettingListComponent,
  fieldDefaultListComponent,
  propertyDefinitionListComponent,
  terminologyListComponent,
} from '@/web/web/route';

const { _lt } = createTranslate('base', { scope: 'web/route/routes' });

export const companyRoutes: RouteRecordRaw[] = [
  defineRoute('base.route.company_list', {
    sequence: 10,
    title: _lt('Company List'),
    path: 'base/companies',
    name: 'CompanyList',
    component: () => import('../pages/CompanyList.vue'),
    actions: ['base.action.company_create', 'base.action.company_edit', 'base.action.company_delete', 'base.action.company_restore', 'base.action.company_copy'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'base.Company', viewKind: 'list',},
  }),
  defineRoute('base.route.company_detail', {
    sequence: 20,
    title: _lt('Company Details'),
    path: 'base/companies/:id',
    name: 'CompanyDetail',
    component: () => import('../pages/Company.vue'),
    actions: ['base.action.company_create', 'base.action.company_edit', 'base.action.company_delete', 'base.action.company_restore', 'base.action.company_copy'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'base.Company',},
  }),
  defineRoute('base.route.company_create', {
    sequence: 30,
    title: _lt('Create Company'),
    path: 'base/companies/new',
    name: 'CompanyCreate',
    component: () => import('../pages/Company.vue'),
    actions: ['base.action.company_create', 'base.action.company_edit', 'base.action.company_delete', 'base.action.company_restore', 'base.action.company_copy'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'base.Company',},
  }),
];

export const addressRoutes: RouteRecordRaw[] = [
  defineRoute('base.route.address_list', {
    sequence: 10,
    title: _lt('Address List'),
    path: 'base/addresses',
    name: 'AddressList',
    component: () => import('../pages/AddressList.vue'),
    actions: ['base.action.address_create', 'base.action.address_edit', 'base.action.address_delete', 'base.action.address_restore', 'base.action.address_copy'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'base.Address', viewKind: 'list',},
  }),
  defineRoute('base.route.address_detail', {
    sequence: 20,
    title: _lt('Address Details'),
    path: 'base/addresses/:id',
    name: 'AddressDetail',
    component: () => import('../pages/Address.vue'),
    actions: ['base.action.address_create', 'base.action.address_edit', 'base.action.address_delete', 'base.action.address_restore', 'base.action.address_copy'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'base.Address',},
  }),
  defineRoute('base.route.address_create', {
    sequence: 30,
    title: _lt('Create Address'),
    path: 'base/addresses/new',
    name: 'AddressCreate',
    component: () => import('../pages/Address.vue'),
    actions: ['base.action.address_create', 'base.action.address_edit', 'base.action.address_delete', 'base.action.address_restore', 'base.action.address_copy'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'base.Address',},
  }),
];

export const bankRoutes: RouteRecordRaw[] = [
  defineRoute('base.route.bank_list', {
    sequence: 10,
    title: _lt('Bank List'),
    path: 'base/banks',
    name: 'BankList',
    component: () => import('../pages/BankList.vue'),
    actions: ['base.action.bank_create', 'base.action.bank_edit', 'base.action.bank_delete', 'base.action.bank_restore', 'base.action.bank_copy'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'base.Bank', viewKind: 'list',},
  }),
  defineRoute('base.route.bank_detail', {
    sequence: 20,
    title: _lt('Bank Details'),
    path: 'base/banks/:id',
    name: 'BankDetail',
    component: () => import('../pages/Bank.vue'),
    actions: ['base.action.bank_create', 'base.action.bank_edit', 'base.action.bank_delete', 'base.action.bank_restore', 'base.action.bank_copy'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'base.Bank',},
  }),
  defineRoute('base.route.bank_create', {
    sequence: 30,
    title: _lt('Create Bank'),
    path: 'base/banks/new',
    name: 'BankCreate',
    component: () => import('../pages/Bank.vue'),
    actions: ['base.action.bank_create', 'base.action.bank_edit', 'base.action.bank_delete', 'base.action.bank_restore', 'base.action.bank_copy'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'base.Bank',},
  }),
];

export const cityRoutes: RouteRecordRaw[] = [
  defineRoute('base.route.city_list', {
    sequence: 10,
    title: _lt('City List'),
    path: 'base/cities',
    name: 'CityList',
    component: () => import('../pages/CityList.vue'),
    actions: ['base.action.city_create', 'base.action.city_edit', 'base.action.city_delete', 'base.action.city_restore', 'base.action.city_copy'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'base.City', viewKind: 'list',},
  }),
  defineRoute('base.route.city_detail', {
    sequence: 20,
    title: _lt('City Details'),
    path: 'base/cities/:id',
    name: 'CityDetail',
    component: () => import('../pages/City.vue'),
    actions: ['base.action.city_create', 'base.action.city_edit', 'base.action.city_delete', 'base.action.city_restore', 'base.action.city_copy'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'base.City',},
  }),
  defineRoute('base.route.city_create', {
    sequence: 30,
    title: _lt('Create City'),
    path: 'base/cities/new',
    name: 'CityCreate',
    component: () => import('../pages/City.vue'),
    actions: ['base.action.city_create', 'base.action.city_edit', 'base.action.city_delete', 'base.action.city_restore', 'base.action.city_copy'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'base.City',},
  }),
];

export const countryRoutes: RouteRecordRaw[] = [
  defineRoute('base.route.country_list', {
    sequence: 10,
    title: _lt('Country List'),
    path: 'base/countries',
    name: 'CountryList',
    component: () => import('../pages/CountryList.vue'),
    actions: ['base.action.country_create', 'base.action.country_edit', 'base.action.country_delete', 'base.action.country_restore', 'base.action.country_copy'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'base.Country', viewKind: 'list',},
  }),
  defineRoute('base.route.country_detail', {
    sequence: 20,
    title: _lt('Country Details'),
    path: 'base/countries/:id',
    name: 'CountryDetail',
    component: () => import('../pages/Country.vue'),
    actions: ['base.action.country_create', 'base.action.country_edit', 'base.action.country_delete', 'base.action.country_restore', 'base.action.country_copy'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'base.Country',},
  }),
  defineRoute('base.route.country_create', {
    sequence: 30,
    title: _lt('Create Country'),
    path: 'base/countries/new',
    name: 'CountryCreate',
    component: () => import('../pages/Country.vue'),
    actions: ['base.action.country_create', 'base.action.country_edit', 'base.action.country_delete', 'base.action.country_restore', 'base.action.country_copy'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'base.Country',},
  }),
];

export const currencyRoutes: RouteRecordRaw[] = [
  defineRoute('base.route.currency_list', {
    sequence: 10,
    title: _lt('Currency List'),
    path: 'base/currencies',
    name: 'CurrencyList',
    component: () => import('../pages/CurrencyList.vue'),
    actions: ['base.action.currency_create', 'base.action.currency_edit', 'base.action.currency_delete', 'base.action.currency_restore', 'base.action.currency_copy'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'base.Currency', viewKind: 'list',},
  }),
  defineRoute('base.route.currency_detail', {
    sequence: 20,
    title: _lt('Currency Details'),
    path: 'base/currencies/:id',
    name: 'CurrencyDetail',
    component: () => import('../pages/Currency.vue'),
    actions: ['base.action.currency_create', 'base.action.currency_edit', 'base.action.currency_delete', 'base.action.currency_restore', 'base.action.currency_copy'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'base.Currency',},
  }),
  defineRoute('base.route.currency_create', {
    sequence: 30,
    title: _lt('Create Currency'),
    path: 'base/currencies/new',
    name: 'CurrencyCreate',
    component: () => import('../pages/Currency.vue'),
    actions: ['base.action.currency_create', 'base.action.currency_edit', 'base.action.currency_delete', 'base.action.currency_restore', 'base.action.currency_copy'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'base.Currency',},
  }),
];

export const exchangeRateRoutes: RouteRecordRaw[] = [
  defineRoute('base.route.exchange_rate_list', {
    sequence: 10,
    title: _lt('Exchange Rate List'),
    path: 'base/exchange-rates',
    name: 'ExchangeRateList',
    component: () => import('../pages/ExchangeRateList.vue'),
    actions: ['base.action.exchange_rate_create', 'base.action.exchange_rate_edit', 'base.action.exchange_rate_delete', 'base.action.exchange_rate_restore', 'base.action.exchange_rate_copy'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'base.ExchangeRate', viewKind: 'list',},
  }),
  defineRoute('base.route.exchange_rate_detail', {
    sequence: 20,
    title: _lt('Exchange Rate Details'),
    path: 'base/exchange-rates/:id',
    name: 'ExchangeRateDetail',
    component: () => import('../pages/ExchangeRate.vue'),
    actions: ['base.action.exchange_rate_create', 'base.action.exchange_rate_edit', 'base.action.exchange_rate_delete', 'base.action.exchange_rate_restore', 'base.action.exchange_rate_copy'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'base.ExchangeRate',},
  }),
  defineRoute('base.route.exchange_rate_create', {
    sequence: 30,
    title: _lt('Create Exchange Rate'),
    path: 'base/exchange-rates/new',
    name: 'ExchangeRateCreate',
    component: () => import('../pages/ExchangeRate.vue'),
    actions: ['base.action.exchange_rate_create', 'base.action.exchange_rate_edit', 'base.action.exchange_rate_delete', 'base.action.exchange_rate_restore', 'base.action.exchange_rate_copy'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'base.ExchangeRate',},
  }),
];

export const languageRoutes: RouteRecordRaw[] = [
  defineRoute('base.route.language_list', {
    sequence: 10,
    title: _lt('Language List'),
    path: 'base/languages',
    name: 'LanguageList',
    component: () => import('../pages/LanguageList.vue'),
    actions: ['base.action.language_create', 'base.action.language_edit', 'base.action.language_delete', 'base.action.language_restore', 'base.action.language_copy'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'base.Language', viewKind: 'list',},
  }),
  defineRoute('base.route.language_detail', {
    sequence: 20,
    title: _lt('Language Details'),
    path: 'base/languages/:id',
    name: 'LanguageDetail',
    component: () => import('../pages/Language.vue'),
    actions: ['base.action.language_create', 'base.action.language_edit', 'base.action.language_delete', 'base.action.language_restore', 'base.action.language_copy'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'base.Language',},
  }),
  defineRoute('base.route.language_create', {
    sequence: 30,
    title: _lt('Create Language'),
    path: 'base/languages/new',
    name: 'LanguageCreate',
    component: () => import('../pages/Language.vue'),
    actions: ['base.action.language_create', 'base.action.language_edit', 'base.action.language_delete', 'base.action.language_restore', 'base.action.language_copy'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'base.Language',},
  }),
];

export const sequenceRoutes: RouteRecordRaw[] = [
  defineRoute('base.route.sequence_list', {
    sequence: 10,
    title: _lt('Sequence List'),
    path: 'base/sequences',
    name: 'SequenceList',
    component: () => import('../pages/SequenceList.vue'),
    actions: ['base.action.sequence_create', 'base.action.sequence_edit', 'base.action.sequence_delete', 'base.action.sequence_restore', 'base.action.sequence_copy'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'base.Sequence', viewKind: 'list',},
  }),
  defineRoute('base.route.sequence_detail', {
    sequence: 20,
    title: _lt('Sequence Details'),
    path: 'base/sequences/:id',
    name: 'SequenceDetail',
    component: () => import('../pages/Sequence.vue'),
    actions: ['base.action.sequence_create', 'base.action.sequence_edit', 'base.action.sequence_delete', 'base.action.sequence_restore', 'base.action.sequence_copy'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'base.Sequence',},
  }),
  defineRoute('base.route.sequence_create', {
    sequence: 30,
    title: _lt('Create Sequence'),
    path: 'base/sequences/new',
    name: 'SequenceCreate',
    component: () => import('../pages/Sequence.vue'),
    actions: ['base.action.sequence_create', 'base.action.sequence_edit', 'base.action.sequence_delete', 'base.action.sequence_restore', 'base.action.sequence_copy'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'base.Sequence',},
  }),
];

export const sequenceIdempotencyRoutes: RouteRecordRaw[] = [
  defineRoute('base.route.sequence_idempotency_list', {
    sequence: 10,
    title: _lt('Sequence Idempotency Record'),
    path: 'base/sequence-idempotencies',
    name: 'SequenceIdempotencyList',
    component: () => import('../pages/SequenceIdempotencyList.vue'),
    actions: [
      'base.action.sequence_idempotency_create',
      'base.action.sequence_idempotency_edit',
      'base.action.sequence_idempotency_delete',
      'base.action.sequence_idempotency_restore',
      'base.action.sequence_idempotency_copy',
    ],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'base.SequenceIdempotency', viewKind: 'list',},
  }),
  defineRoute('base.route.sequence_idempotency_detail', {
    sequence: 20,
    title: _lt('Idempotency Record Details'),
    path: 'base/sequence-idempotencies/:id',
    name: 'SequenceIdempotencyDetail',
    component: () => import('../pages/SequenceIdempotency.vue'),
    actions: [
      'base.action.sequence_idempotency_create',
      'base.action.sequence_idempotency_edit',
      'base.action.sequence_idempotency_delete',
      'base.action.sequence_idempotency_restore',
      'base.action.sequence_idempotency_copy',
    ],
    meta: { requiresAuth: true, pageKind: 'record', model: 'base.SequenceIdempotency',},
  }),
  defineRoute('base.route.sequence_idempotency_create', {
    sequence: 30,
    title: _lt('Create Idempotency Record'),
    path: 'base/sequence-idempotencies/new',
    name: 'SequenceIdempotencyCreate',
    component: () => import('../pages/SequenceIdempotency.vue'),
    actions: [
      'base.action.sequence_idempotency_create',
      'base.action.sequence_idempotency_edit',
      'base.action.sequence_idempotency_delete',
      'base.action.sequence_idempotency_restore',
      'base.action.sequence_idempotency_copy',
    ],
    meta: { requiresAuth: true, pageKind: 'create', model: 'base.SequenceIdempotency',},
  }),
];

export const stateRoutes: RouteRecordRaw[] = [
  defineRoute('base.route.state_list', {
    sequence: 10,
    title: _lt('State List'),
    path: 'base/states',
    name: 'StateList',
    component: () => import('../pages/StateList.vue'),
    actions: ['base.action.state_create', 'base.action.state_edit', 'base.action.state_delete', 'base.action.state_restore', 'base.action.state_copy'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'base.State', viewKind: 'list',},
  }),
  defineRoute('base.route.state_detail', {
    sequence: 20,
    title: _lt('State Details'),
    path: 'base/states/:id',
    name: 'StateDetail',
    component: () => import('../pages/State.vue'),
    actions: ['base.action.state_create', 'base.action.state_edit', 'base.action.state_delete', 'base.action.state_restore', 'base.action.state_copy'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'base.State',},
  }),
  defineRoute('base.route.state_create', {
    sequence: 30,
    title: _lt('Create State'),
    path: 'base/states/new',
    name: 'StateCreate',
    component: () => import('../pages/State.vue'),
    actions: ['base.action.state_create', 'base.action.state_edit', 'base.action.state_delete', 'base.action.state_restore', 'base.action.state_copy'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'base.State',},
  }),
];

export const uomRoutes: RouteRecordRaw[] = [
  defineRoute('base.route.uom_list', {
    sequence: 10,
    title: _lt('Unit of Measure List'),
    path: 'base/uoms',
    name: 'UoMList',
    component: () => import('../pages/UoMList.vue'),
    actions: ['base.action.uo_m_create', 'base.action.uo_m_edit', 'base.action.uo_m_delete', 'base.action.uo_m_restore', 'base.action.uo_m_copy'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'base.UoM', viewKind: 'list',},
  }),
  defineRoute('base.route.uom_detail', {
    sequence: 20,
    title: _lt('Unit of Measure Details'),
    path: 'base/uoms/:id',
    name: 'UoMDetail',
    component: () => import('../pages/UoM.vue'),
    actions: ['base.action.uo_m_create', 'base.action.uo_m_edit', 'base.action.uo_m_delete', 'base.action.uo_m_restore', 'base.action.uo_m_copy'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'base.UoM',},
  }),
  defineRoute('base.route.uom_create', {
    sequence: 30,
    title: _lt('Create Unit of Measure'),
    path: 'base/uoms/new',
    name: 'UoMCreate',
    component: () => import('../pages/UoM.vue'),
    actions: ['base.action.uo_m_create', 'base.action.uo_m_edit', 'base.action.uo_m_delete', 'base.action.uo_m_restore', 'base.action.uo_m_copy'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'base.UoM',},
  }),
];

export const uomCategoryRoutes: RouteRecordRaw[] = [
  defineRoute('base.route.uom_category_list', {
    sequence: 10,
    title: _lt('Unit of Measure Category'),
    path: 'base/uom-categories',
    name: 'UoMCategoryList',
    component: () => import('../pages/UoMCategoryList.vue'),
    actions: ['base.action.uo_m_category_create', 'base.action.uo_m_category_edit', 'base.action.uo_m_category_delete', 'base.action.uo_m_category_restore', 'base.action.uo_m_category_copy'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'base.UoMCategory', viewKind: 'list',},
  }),
  defineRoute('base.route.uom_category_detail', {
    sequence: 20,
    title: _lt('Unit of Measure Category Details'),
    path: 'base/uom-categories/:id',
    name: 'UoMCategoryDetail',
    component: () => import('../pages/UoMCategory.vue'),
    actions: ['base.action.uo_m_category_create', 'base.action.uo_m_category_edit', 'base.action.uo_m_category_delete', 'base.action.uo_m_category_restore', 'base.action.uo_m_category_copy'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'base.UoMCategory',},
  }),
  defineRoute('base.route.uom_category_create', {
    sequence: 30,
    title: _lt('Create Unit of Measure Category'),
    path: 'base/uom-categories/new',
    name: 'UoMCategoryCreate',
    component: () => import('../pages/UoMCategory.vue'),
    actions: ['base.action.uo_m_category_create', 'base.action.uo_m_category_edit', 'base.action.uo_m_category_delete', 'base.action.uo_m_category_restore', 'base.action.uo_m_category_copy'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'base.UoMCategory',},
  }),
];

export const baseRoutes: RouteRecordRaw[] = [
  ...companyRoutes,
  ...addressRoutes,
  ...bankRoutes,
  ...cityRoutes,
  ...countryRoutes,
  ...currencyRoutes,
  ...exchangeRateRoutes,
  ...languageRoutes,
  ...sequenceRoutes,
  ...sequenceIdempotencyRoutes,
  ...stateRoutes,
  ...uomRoutes,
  ...uomCategoryRoutes,
  defineRoute('base.route.terminology_list', {
    sequence: 40,
    title: _lt('Translations'),
    path: 'web/terminology/base',
    name: 'TranslationTermList_base',
    component: terminologyListComponent,
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, terminologyApplication: 'base', pageKind: 'collection', model: 'base.TranslationTerm', viewKind: 'list', modelRouteScope: { application: 'base' },},
  }),
  defineRoute('base.route.property_definition_list', {
    sequence: 50,
    title: _lt('Property Definitions'),
    path: 'web/property-definitions/base',
    name: 'PropertyDefinitionList_base',
    component: propertyDefinitionListComponent,
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, propertyDefinitionApplication: 'base', pageKind: 'collection', model: 'base.PropertyDefinition', viewKind: 'list', modelRouteScope: { application: 'base' },},
  }),
  defineRoute('base.route.field_default_list', {
    sequence: 60,
    title: _lt('Field Defaults'),
    path: 'web/field-defaults/base',
    name: 'FieldDefaultList_base',
    component: fieldDefaultListComponent,
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, fieldDefaultApplication: 'base', pageKind: 'collection', model: 'base.FieldDefault', viewKind: 'list', modelRouteScope: { application: 'base' },},
  }),
  defineRoute('base.route.app_setting_list', {
    sequence: 70,
    title: _lt('Parameters'),
    path: 'web/app-settings/base',
    name: 'AppSettingList_base',
    component: appSettingListComponent,
    defaultRoles: ['sys.admin'],
    meta: { requiresAuth: true, appSettingApplication: 'base', pageKind: 'collection', model: 'base.AppSetting', viewKind: 'list', modelRouteScope: { application: 'base' },},
  }),
];
