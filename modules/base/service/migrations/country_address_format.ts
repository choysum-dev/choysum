// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Migration } from '@/core/service/api/model';
import Country from '../models/country';
import countries from '../../data/countries.json';

/** Must match modules/base/package.json version for upgrade selection. */
export const COUNTRY_ADDRESS_FORMAT_MIGRATION_VERSION = '0.0.0-20270101124000';

type SeedRecord = {
  name: string;
  values?: { Code?: string; AddressFormat?: string };
};

const seedByCode = new Map<string, string>();
for (const rec of (countries as { records: SeedRecord[] }).records) {
  const code = String(rec.values?.Code || '').trim().toUpperCase();
  const format = String(rec.values?.AddressFormat || '').trim();
  if (code && format) seedByCode.set(code, format);
}

/**
 * Fill empty Country.AddressFormat from the catalog seed.
 * countries.json is noupdate, so upgrades would otherwise leave existing rows blank.
 * Admin-edited formats stay untouched.
 */
export class BaseCountryAddressFormatMigration {
  @Migration({
    version: COUNTRY_ADDRESS_FORMAT_MIGRATION_VERSION,
    phase: 'post',
    order: 0,
    name: 'country_address_format',
  })
  static async backfillEmptyAddressFormat(): Promise<void> {
    const rows = await Country.Search([] as any, {
      fields: ['Id', 'Code', 'AddressFormat'],
    } as any);
    for (const row of rows || []) {
      const current = String((row as any)?.AddressFormat || '').trim();
      if (current) continue;
      const code = String((row as any)?.Code || '').trim().toUpperCase();
      const format = seedByCode.get(code);
      const id = String((row as any)?.Id || '').trim();
      if (!id || !format) continue;
      await Country.UpdateById(id, { AddressFormat: format } as any);
    }
  }
}
