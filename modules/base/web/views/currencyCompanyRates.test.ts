// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { activeCompanyIdFrom, currencyFormRecordId } from './currencyCompanyRates';

test('currencyFormRecordId prefers the prop, then the route id', () => {
  expect(currencyFormRecordId('cny-1', { id: 'route-1' })).toBe('cny-1');
  expect(currencyFormRecordId('', { id: 'cny-1' })).toBe('cny-1');
  expect(currencyFormRecordId(undefined, { Id: 'cny-2' })).toBe('cny-2');
  expect(currencyFormRecordId('', { id: 'new' })).toBe('');
  expect(currencyFormRecordId('', {})).toBe('');
});

test('activeCompanyIdFrom reads request context before identity metadata', () => {
  expect(activeCompanyIdFrom({ activeCompanyId: 'cmp-ctx' }, { metadata: { activeCompanyId: 'cmp-auth' } })).toBe(
    'cmp-ctx',
  );
  expect(activeCompanyIdFrom({ companyId: 'cmp-scope' }, null)).toBe('cmp-scope');
  expect(activeCompanyIdFrom({}, { metadata: { activeCompanyId: 'cmp-auth' } })).toBe('cmp-auth');
  expect(activeCompanyIdFrom({}, null)).toBe('');
});
