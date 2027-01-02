// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { selectedCurrencyIds } from './currency_list_selection';

describe('currency_list_selection', () => {
  test('reads Id from wrapped list selection rows', () => {
    expect(
      selectedCurrencyIds([
        { kind: 'record', key: 'cur-aed', payload: { Id: 'cur-aed', Code: 'AED' } },
        { Id: 'cur-usd', Code: 'USD' },
      ]),
    ).toEqual(['cur-aed', 'cur-usd']);
  });

  test('falls back to the wrapped row key when payload has no Id', () => {
    expect(selectedCurrencyIds([{ kind: 'record', key: 'cur-eur', payload: { Code: 'EUR' } }])).toEqual([
      'cur-eur',
    ]);
  });
});
