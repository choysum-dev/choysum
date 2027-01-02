// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, ref } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import {
  DEFAULT_ADDRESS_FORMAT,
  addressFormatValues,
  clearAddressFormatCache,
  fieldSpan,
  overrideAddressFormatLoader,
  parseAddressFormat,
  renderAddressFormat,
  useCountryAddressFormat,
} from './addressFormat';

const CN_FORMAT = '%(countryname)s %(statename)s %(cityname)s\n%(street1)s\n%(street2)s\n%(zip)s';
const US_FORMAT = '%(street1)s\n%(street2)s\n%(cityname)s %(statename)s %(zip)s\n%(countryname)s';

test('parseAddressFormat follows CN and US seed templates', () => {
  expect(parseAddressFormat(CN_FORMAT)).toEqual([
    ['CountryId', 'StateId', 'CityId'],
    ['Street1'],
    ['Street2'],
    ['Zip'],
  ]);
  expect(parseAddressFormat(US_FORMAT)).toEqual([
    ['Street1'],
    ['Street2'],
    ['CityId', 'StateId', 'Zip'],
    ['CountryId'],
  ]);
  expect(parseAddressFormat('')).toEqual(parseAddressFormat(DEFAULT_ADDRESS_FORMAT));
});

test('parseAddressFormat ignores unknown tokens and keeps missing fields editable', () => {
  expect(parseAddressFormat('%(street1)s %(unknown)s')).toEqual([
    ['Street1'],
    ['CountryId'],
    ['StateId'],
    ['CityId'],
    ['Zip'],
    ['Street2'],
  ]);
});

test('fieldSpan keeps streets full width and packs region rows', () => {
  expect(fieldSpan(['Street1'], 'Street1')).toBe(12);
  expect(fieldSpan(['CountryId', 'StateId', 'CityId'], 'CountryId')).toBe(4);
  expect(fieldSpan(['Zip'], 'Zip')).toBe(4);
  expect(fieldSpan(['CountryId', 'StateId', 'CityId'], 'CountryId', 9)).toBe(3);
  expect(fieldSpan(['Street1'], 'Street1', 9)).toBe(9);
  expect(fieldSpan(['CountryId', 'StateId', 'CityId', 'Zip'], 'Zip')).toBe(3);
});

test('renderAddressFormat drops empty street2 and blank lines', () => {
  const values = addressFormatValues({
    Street1: '天河路 2 号',
    Street2: '',
    Zip: '510000',
    CityId: { Name: '广州市' },
    StateId: { Name: '广东省' },
    CountryId: { Name: '中国' },
  });
  expect(renderAddressFormat(CN_FORMAT, values)).toBe('中国 广东省 广州市\n天河路 2 号\n510000');
  expect(renderAddressFormat(US_FORMAT, values)).toBe('天河路 2 号\n广州市 广东省 510000\n中国');
});

test('useCountryAddressFormat ignores a stale country lookup', async () => {
  clearAddressFormatCache();
  let resolveFirst!: (value: string) => void;
  const first = new Promise<string>(resolve => {
    resolveFirst = resolve;
  });
  overrideAddressFormatLoader(async id => {
    if (id === 'c-cn') return first;
    return US_FORMAT;
  });
  const countryId = ref('c-cn');
  const Host = defineComponent({
    setup() {
      const addressFormat = useCountryAddressFormat(countryId);
      return () => h('div', { 'data-testid': 'fmt' }, addressFormat.value);
    },
  });
  const mounted = mountApp(Host as any);
  try {
    countryId.value = 'c-us';
    await flushPromises();
    resolveFirst(CN_FORMAT);
    await flushPromises();
    expect(mounted.q('[data-testid=fmt]')?.textContent || '').toBe(US_FORMAT);
  } finally {
    mounted.unmount();
    overrideAddressFormatLoader(null);
    clearAddressFormatCache();
  }
});
