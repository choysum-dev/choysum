// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { addressActions } from './address_actions';
import { bankActions } from './bank_actions';
import { cityActions } from './city_actions';
import { companyActions } from './company_actions';
import { countryActions } from './country_actions';
import { currencyActions } from './currency_actions';
import { exchangeRateActions } from './exchange_rate_actions';
import { languageActions } from './language_actions';
import { sequenceActions } from './sequence_actions';
import { sequenceIdempotencyActions } from './sequence_idempotency_actions';
import { stateActions } from './state_actions';
import { uomActions } from './uom_actions';
import { uomCategoryActions } from './uom_category_actions';

const crudBundles: Array<[string, { create?: string; edit?: string; delete?: string; restore?: string; copy?: string }]> = [
  ['Company', companyActions],
  ['Address', addressActions],
  ['Bank', bankActions],
  ['Country', countryActions],
  ['State', stateActions],
  ['City', cityActions],
  ['Language', languageActions],
  ['Currency', currencyActions],
  ['ExchangeRate', exchangeRateActions],
  ['UoMCategory', uomCategoryActions],
  ['UoM', uomActions],
  ['Sequence', sequenceActions],
];

for (const [name, actions] of crudBundles) {
  test(`base view action wiring: defineModelActions yields CRUD and restore ids for ${name}`, () => {
    expect(actions.create).toBeTruthy();
    expect(actions.edit).toBeTruthy();
    expect(actions.delete).toBeTruthy();
    expect(actions.restore).toBeTruthy();
    expect(actions.copy).toBeTruthy();
  });
}

test('base view action wiring: Issued Numbers stay read-only without create or delete', () => {
  expect(sequenceIdempotencyActions.create).toBeUndefined();
  expect(sequenceIdempotencyActions.edit).toBeUndefined();
  expect(sequenceIdempotencyActions.copy).toBeUndefined();
  expect(sequenceIdempotencyActions.delete).toBeUndefined();
  expect(sequenceIdempotencyActions.restore).toBeUndefined();
});
