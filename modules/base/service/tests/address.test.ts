// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Address from '@/base/service/models/address';
import City from '@/base/service/models/city';
import Country from '@/base/service/models/country';
import State from '@/base/service/models/state';

import { countryCode8, expectRepoValidationFailed, uid } from './_helpers';

test('base.address: enforce country/state/city consistency', async () => {
  const countryA = await Country.Create(
    {
      Name: uid('CountryA'),
      Code: countryCode8(),
      ZipRequired: true,
      StateRequired: true,
    } as any,
    ['Id'] as any
  );

  const countryB = await Country.Create(
    {
      Name: uid('CountryB'),
      Code: countryCode8(),
      ZipRequired: false,
      StateRequired: false,
    } as any,
    ['Id'] as any
  );

  const stateA = await State.Create(
    {
      Name: uid('StateA'),
      CountryId: (countryA as any).Id,
    } as any,
    ['Id'] as any
  );

  const stateB = await State.Create(
    {
      Name: uid('StateB'),
      CountryId: (countryB as any).Id,
    } as any,
    ['Id'] as any
  );

  const cityA = await City.Create(
    {
      Name: uid('CityA'),
      CountryId: (countryA as any).Id,
      StateId: (stateA as any).Id,
    } as any,
    ['Id'] as any
  );

  const stateA2 = await State.Create(
    {
      Name: uid('StateA2'),
      CountryId: (countryA as any).Id,
    } as any,
    ['Id'] as any
  );

  const cityA2 = await City.Create(
    {
      Name: uid('CityA2'),
      CountryId: (countryA as any).Id,
      StateId: (stateA2 as any).Id,
    } as any,
    ['Id'] as any
  );

  const cityB = await City.Create(
    {
      Name: uid('CityB'),
      CountryId: (countryB as any).Id,
    } as any,
    ['Id'] as any
  );

  await expectRepoValidationFailed(async () => {
    await Address.Create(
      {
        CountryId: (countryA as any).Id,
        StateId: (stateB as any).Id,
        Zip: '100000',
      } as any,
      ['Id'] as any
    );
  }, 'State.CountryId must equal Address.CountryId');

  await expectRepoValidationFailed(async () => {
    await Address.Create(
      {
        CountryId: (countryA as any).Id,
        Zip: '100000',
      } as any,
      ['Id'] as any
    );
  });

  await expectRepoValidationFailed(async () => {
    await Address.Create(
      {
        CountryId: (countryA as any).Id,
        StateId: (stateA as any).Id,
      } as any,
      ['Id'] as any
    );
  });

  await expectRepoValidationFailed(async () => {
    await Address.Create(
      {
        CountryId: (countryA as any).Id,
        StateId: (stateA as any).Id,
        CityId: (cityA2 as any).Id,
        Zip: '100000',
      } as any,
      ['Id'] as any
    );
  });

  const ok = await Address.Create(
    {
      CountryId: (countryA as any).Id,
      StateId: (stateA as any).Id,
      CityId: (cityA as any).Id,
      Zip: '100000',
    } as any,
    ['Id'] as any
  );

  expect(Boolean((ok as any).Id)).toBe(true);

  const okNoStateRequired = await Address.Create(
    {
      CountryId: (countryB as any).Id,
      CityId: (cityB as any).Id,
    } as any,
    ['Id'] as any
  );
  expect(Boolean((okNoStateRequired as any).Id)).toBe(true);

  const labeled = await Address.Create(
    {
      CountryId: (countryB as any).Id,
      Label: 'HQ',
      Street1: '1 Main',
      Zip: '200000',
    } as any,
    ['Id', 'DisplayName'] as any
  );
  expect(String((labeled as any).DisplayName)).toContain('HQ');

  const unlabeled = await Address.Create(
    {
      CountryId: (countryB as any).Id,
      Street1: '天河路 2 号',
      Zip: '510000',
    } as any,
    ['Id', 'DisplayName'] as any
  );
  expect(String((unlabeled as any).DisplayName)).toBe('天河路 2 号 · 510000');
});

test('base.address: CountryId onchange clears state and city', async () => {
  const result = await Address.Onchange(
    {
      CountryId: 'country-next',
      StateId: 'state-prev',
      CityId: 'city-prev',
    } as any,
    ['CountryId'] as any
  );
  const value = (result as any)?.value;
  expect(value && typeof value === 'object').toBe(true);
  expect(Object.prototype.hasOwnProperty.call(value, 'StateId')).toBe(true);
  expect(Object.prototype.hasOwnProperty.call(value, 'CityId')).toBe(true);
  expect(value.StateId == null).toBe(true);
  expect(value.CityId == null).toBe(true);
  const countryConditions = (result as any)?.condition || [];
  expect(countryConditions.length).toBeGreaterThan(0);
  for (const item of countryConditions) {
    expect(['StateId', 'CityId']).toContain(item.field);
    expect(item.condition).toEqual(['CountryId', '=', 'country-next']);
  }
});

test('base.address: StateId onchange clears city', async () => {
  const result = await Address.Onchange(
    {
      CountryId: 'country-keep',
      StateId: 'state-next',
      CityId: 'city-prev',
    } as any,
    ['StateId'] as any
  );
  const value = (result as any)?.value;
  expect(value && typeof value === 'object').toBe(true);
  expect(Object.prototype.hasOwnProperty.call(value, 'CityId')).toBe(true);
  expect(value.CityId == null).toBe(true);
  const stateConditions = (result as any)?.condition || [];
  expect(stateConditions.some((item: any) => item.field === 'StateId')).toBe(true);
  expect(stateConditions.some((item: any) => item.field === 'CityId')).toBe(true);
  for (const item of stateConditions) {
    if (item.field === 'StateId') {
      expect(item.condition).toEqual(['CountryId', '=', 'country-keep']);
    }
    if (item.field === 'CityId') {
      expect(item.condition).toEqual({
        And: [
          ['CountryId', '=', 'country-keep'],
          ['StateId', '=', 'state-next'],
        ],
      });
    }
  }
});

test('base.address: StateId.Id onchange still clears city', async () => {
  const result = await Address.Onchange(
    {
      CountryId: 'country-keep',
      StateId: 'state-next',
      CityId: 'city-prev',
    } as any,
    ['StateId.Id'] as any
  );
  const value = (result as any)?.value;
  expect(value && typeof value === 'object').toBe(true);
  expect(value.CityId == null).toBe(true);
});

test('base.address: StateId onchange scopes city options to country and state', async () => {
  const result = await Address.Onchange(
    {
      CountryId: 'country-keep',
      StateId: { Id: 'state-keep' },
      CityId: 'city-prev',
    } as any,
    ['StateId'] as any,
  );
  const conditions = (result as any)?.condition || [];
  const city = conditions.find((item: any) => item.field === 'CityId');
  expect(city?.condition).toEqual({
    And: [
      ['CountryId', '=', 'country-keep'],
      ['StateId', '=', 'state-keep'],
    ],
  });
});

test('base.address: empty country onchange matches no state or city rows', async () => {
  const result = await Address.Onchange(
    {
      CountryId: '',
      StateId: '',
      CityId: '',
    } as any,
    ['CountryId'] as any,
  );
  const conditions = (result as any)?.condition || [];
  const state = conditions.find((item: any) => item.field === 'StateId');
  const city = conditions.find((item: any) => item.field === 'CityId');
  expect(state?.condition).toEqual(['CountryId', '=', '']);
  expect(city?.condition).toEqual(['CountryId', '=', '']);
});

test('base.address: CountryId onchange clears state and scopes city options to the country', async () => {
  const result = await Address.Onchange(
    {
      CountryId: 'country-keep',
      StateId: 'state-keep',
      CityId: 'city-prev',
    } as any,
    ['CountryId'] as any,
  );
  const value = (result as any)?.value;
  expect(value?.StateId == null).toBe(true);
  expect(value?.CityId == null).toBe(true);
  const conditions = (result as any)?.condition || [];
  const city = conditions.find((item: any) => item.field === 'CityId');
  expect(city?.condition).toEqual(['CountryId', '=', 'country-keep']);
});
