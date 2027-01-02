// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import City from '@/base/service/models/city';
import Country from '@/base/service/models/country';
import Sequence from '@/base/service/models/sequence';
import State from '@/base/service/models/state';
import UoM from '@/base/service/models/uom';
import UoMCategory from '@/base/service/models/uom_category';
import states from '../../data/states.json';
import cities from '../../data/cities.json';
import uoms from '../../data/uoms.json';
import uomUnits from '../../data/uom_units.json';
import sequences from '../../data/sequences.json';
import countries from '../../data/countries.json';

type SeedRecord = { name: string; model: string; noupdate?: boolean; values: Record<string, any> };

const stateRecords = (states as { records: SeedRecord[] }).records;
const cityRecords = (cities as { records: SeedRecord[] }).records;
const uomRecords = [
  ...(uoms as { records: SeedRecord[] }).records,
  ...(uomUnits as { records: SeedRecord[] }).records,
];
const sequenceRecords = (sequences as { records: SeedRecord[] }).records;
const countryRecords = (countries as { records: SeedRecord[] }).records;

const ADDRESS_TOKENS = new Set(['street1', 'street2', 'zip', 'cityname', 'statename', 'statecode', 'countryname', 'countrycode']);

function assertFormatTokens(format: string) {
  const tokenPattern = /%\(([A-Za-z][A-Za-z0-9_]*)\)s/g;
  let match: RegExpExecArray | null;
  let found = false;
  while ((match = tokenPattern.exec(format)) !== null) {
    found = true;
    expect(ADDRESS_TOKENS.has(String(match[1] || '').toLowerCase())).toBe(true);
  }
  expect(found).toBe(true);
}

test('seed states: 34 China provincial rows with unique codes', () => {
  expect(stateRecords.length).toBe(34);
  const codes = new Set<string>();
  for (const rec of stateRecords) {
    expect(rec.model).toBe('State');
    expect(rec.noupdate).toBe(true);
    expect(rec.values.CountryId?.ref).toBe('base.country_cn');
    const code = String(rec.values.Code || '');
    expect(code).not.toBe('');
    expect(codes.has(code)).toBe(false);
    codes.add(code);
    expect(rec.name).toBe(`state_cn_${code}`);
  }
});

test('seed cities: prefecture rows point at China states; Beijing uses districts; Guangdong has Guangzhou', () => {
  expect(cityRecords.length).toBeGreaterThan(300);
  const stateNames = new Set(stateRecords.map(r => `base.${r.name}`));
  const codesByState = new Map<string, Set<string>>();
  for (const rec of cityRecords) {
    expect(rec.model).toBe('City');
    expect(rec.noupdate).toBe(true);
    expect(rec.values.CountryId?.ref).toBe('base.country_cn');
    const stateRef = String(rec.values.StateId?.ref || '');
    expect(stateNames.has(stateRef)).toBe(true);
    const code = String(rec.values.Code || '');
    expect(code).not.toBe('');
    const bucket = codesByState.get(stateRef) || new Set<string>();
    expect(bucket.has(code)).toBe(false);
    bucket.add(code);
    codesByState.set(stateRef, bucket);
  }
  const guangzhou = cityRecords.find(r => r.name === 'city_cn_4401');
  expect(guangzhou?.values.StateId?.ref).toBe('base.state_cn_44');
  const dongcheng = cityRecords.find(r => r.name === 'city_cn_110101');
  expect(dongcheng?.values.StateId?.ref).toBe('base.state_cn_11');
});

test('seed address formats: CN is large-to-small and US is small-to-large', () => {
  const cn = countryRecords.find(r => r.values.Code === 'CN');
  const us = countryRecords.find(r => r.values.Code === 'US');
  expect(String(cn?.values.AddressFormat || '')).toContain('%(countryname)s');
  expect(String(cn?.values.AddressFormat || '').indexOf('%(countryname)s')).toBeLessThan(
    String(cn?.values.AddressFormat || '').indexOf('%(street1)s'),
  );
  expect(String(us?.values.AddressFormat || '').indexOf('%(street1)s')).toBeLessThan(
    String(us?.values.AddressFormat || '').indexOf('%(countryname)s'),
  );
  assertFormatTokens(String(cn?.values.AddressFormat || ''));
  assertFormatTokens(String(us?.values.AddressFormat || ''));
});

test('seed uoms: five categories each have one reference unit', () => {
  const categories = uomRecords.filter(r => r.model === 'UoMCategory');
  const units = uomRecords.filter(r => r.model === 'UoM');
  expect(categories.length).toBe(5);
  for (const cat of categories) {
    const refs = units.filter(u => u.values.CategoryId?.ref === `base.${cat.name}` && u.values.IsReference === true);
    expect(refs.length).toBe(1);
    expect(String(refs[0]?.values.Factor)).toBe('1');
  }
});

test('seed sequence: main company DOC rule exists', () => {
  expect(sequenceRecords.length).toBe(1);
  expect(sequenceRecords[0]?.values.Code).toBe('DOC');
  expect(sequenceRecords[0]?.values.CompanyId?.ref).toBe('base.company_main');
});

test('seed data installed: China states/cities, UoM catalog, DOC sequence, address formats', async () => {
  const cnStates = await State.Search({ And: [['CountryId.Code', '=', 'CN']] } as any, { fields: ['Id', 'Code'] } as any);
  expect((cnStates || []).length).toBe(34);

  const guangzhou = await City.Search({ And: [['Code', '=', '4401']] } as any, { fields: ['Id', 'Name', 'StateId'] } as any);
  expect(Boolean(guangzhou?.[0])).toBe(true);

  const beijingDistrict = await City.Search({ And: [['Code', '=', '110101']] } as any, { fields: ['Id', 'Code'] } as any);
  expect(Boolean(beijingDistrict?.[0])).toBe(true);

  const categories = await UoMCategory.Search([] as any, { fields: ['Id', 'Code'] } as any);
  expect((categories || []).length).toBeGreaterThanOrEqual(5);
  const units = await UoM.Search([] as any, { fields: ['Id'] } as any);
  expect((units || []).length).toBeGreaterThanOrEqual(10);

  const seq = await Sequence.Search({ And: [['Code', '=', 'DOC']] } as any, { fields: ['Id', 'Code'] } as any);
  expect(Boolean(seq?.[0])).toBe(true);

  const [cn] = await Country.Search({ And: [['Code', '=', 'CN']] } as any, { fields: ['Id', 'AddressFormat'] } as any);
  expect(String((cn as any)?.AddressFormat || '')).toContain('%(countryname)s');
});
