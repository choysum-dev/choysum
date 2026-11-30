// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { companyActions } from './company_actions';
import { currencyActions } from './currency_actions';
import { languageActions } from './language_actions';
import { uomActions } from './uom_actions';

test('base view action wiring: defineModelActions yields ids for Company', () => {
  expect(companyActions.create).toBeTruthy();
  expect(companyActions.delete).toBeTruthy();
  expect(companyActions.edit).toBeTruthy();
});

test('base view action wiring: defineModelActions yields ids for Language', () => {
  expect(languageActions.create).toBeTruthy();
  expect(languageActions.delete).toBeTruthy();
  expect(languageActions.edit).toBeTruthy();
});

test('base view action wiring: defineModelActions yields ids for Currency', () => {
  expect(currencyActions.create).toBeTruthy();
  expect(currencyActions.delete).toBeTruthy();
  expect(currencyActions.edit).toBeTruthy();
});

test('base view action wiring: defineModelActions yields ids for UoM', () => {
  expect(uomActions.create).toBeTruthy();
  expect(uomActions.delete).toBeTruthy();
  expect(uomActions.edit).toBeTruthy();
});