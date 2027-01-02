// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Country from '@/base/service/models/country';
import { BaseCountryAddressFormatMigration } from '@/base/service/migrations/country_address_format';

test('base.country: address format migration fills empty catalog formats and keeps edits', async () => {
  const cnRows = await Country.Search(['Code', '=', 'CN'] as any, {
    fields: ['Id', 'Code', 'AddressFormat'],
    limit: 1,
  } as any);
  expect(cnRows?.length).toBe(1);
  const cnId = String((cnRows[0] as any).Id);
  const original = String((cnRows[0] as any).AddressFormat || '');

  await Country.UpdateById(cnId, { AddressFormat: '' } as any, ['Id', 'AddressFormat'] as any);
  await BaseCountryAddressFormatMigration.backfillEmptyAddressFormat();
  const filled = await Country.Browse(cnId, ['Id', 'AddressFormat'] as any);
  expect(String((filled as any).AddressFormat || '').trim().length).toBeGreaterThan(0);

  await Country.UpdateById(cnId, { AddressFormat: 'CUSTOM %(zip)s' } as any, ['Id', 'AddressFormat'] as any);
  await BaseCountryAddressFormatMigration.backfillEmptyAddressFormat();
  const kept = await Country.Browse(cnId, ['Id', 'AddressFormat'] as any);
  expect(String((kept as any).AddressFormat || '')).toBe('CUSTOM %(zip)s');

  if (original) {
    await Country.UpdateById(cnId, { AddressFormat: original } as any, ['Id', 'AddressFormat'] as any);
  }
});
