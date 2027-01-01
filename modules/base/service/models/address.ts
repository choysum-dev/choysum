// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { sql } from 'kysely';
import { BaseModel, Field, Model, SqlCompute } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import { Onchange } from '@/core/service/api/onchange';
import City from './city';
import Country from './country';
import State from './state';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { _t, _lt } from '../i18n';
import { fail, normalizeNullableString, assertRefId } from './_base_bridge';

@Model('Address', {
  orderBy: [
    { field: 'Label', order: 'asc' },
    { field: 'Street1', order: 'asc' },
  ],
})
export default class Address extends BaseModel {
  /**
   * Chrome title: Label, else street and ZIP. Address has no Name column.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'base.model.Address.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<Address>('DisplayName')
  sqlDisplayName() {
    const label = sql`nullif(trim(coalesce(${this.$sql.field('Label')}, '')), '')`;
    const street = sql`nullif(trim(coalesce(${this.$sql.field('Street1')}, '')), '')`;
    const zip = sql`nullif(trim(coalesce(${this.$sql.field('Zip')}, '')), '')`;
    return sql<unknown>`
      CASE
        WHEN ${label} IS NOT NULL AND ${street} IS NOT NULL AND ${zip} IS NOT NULL
          THEN ${label} || ' · ' || ${street} || ' · ' || ${zip}
        WHEN ${label} IS NOT NULL AND ${street} IS NOT NULL
          THEN ${label} || ' · ' || ${street}
        WHEN ${label} IS NOT NULL AND ${zip} IS NOT NULL
          THEN ${label} || ' · ' || ${zip}
        WHEN ${street} IS NOT NULL AND ${zip} IS NOT NULL
          THEN ${street} || ' · ' || ${zip}
        ELSE coalesce(${label}, ${street}, ${zip}, '')
      END
    `;
  }

  @Field({
    type: 'varchar',
    size: 120,
    translate: true,
    index: 'trigram',
    string: _lt('Label', { scope: 'base.model.Address.fields' }),
  })
  Label?: string;

  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Address Line 1', { scope: 'base.model.Address.fields' }),
  })
  Street1?: string;

  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Address Line 2', { scope: 'base.model.Address.fields' }),
  })
  Street2?: string;

  @Field({
    type: 'varchar',
    size: 32,
    string: _lt('ZIP', { scope: 'base.model.Address.fields' }),
    help: _lt('Required when the selected country marks ZIP as required.', {
      scope: 'base.model.Address.fields',
    }),
  })
  Zip?: string;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Country, onDelete: 'RESTRICT' },
    condition: ['IsActive', '=', true],
    notNull: true,
    index: true,
    string: _lt('Country', { scope: 'base.model.Address.fields' }),
    help: _lt('Shared postal address used by companies, banks, and contacts. Changing country clears state and city.', {
      scope: 'base.model.Address.fields',
    }),
  })
  CountryId: Country;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => State, onDelete: 'RESTRICT' },
    condition: ['IsActive', '=', true],
    index: true,
    string: _lt('State/Province', { scope: 'base.model.Address.fields' }),
    help: _lt('Must belong to the selected country. Required when that country marks state as required.', {
      scope: 'base.model.Address.fields',
    }),
  })
  StateId?: State;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => City, onDelete: 'RESTRICT' },
    condition: ['IsActive', '=', true],
    index: true,
    string: _lt('City', { scope: 'base.model.Address.fields' }),
    help: _lt('Must belong to the selected country and, when set, the selected state.', {
      scope: 'base.model.Address.fields',
    }),
  })
  CityId?: City;

  private static async getCountry(countryId: string) {
    const { default: CountryModel } = await import('./country');
    return await CountryModel.Browse(countryId, ['Id', 'ZipRequired', 'StateRequired']);
  }

  private static async getState(stateId: string) {
    const { default: StateModel } = await import('./state');
    return await StateModel.Browse(stateId, ['Id', 'CountryId']);
  }

  private static async getCity(cityId: string) {
    const { default: CityModel } = await import('./city');
    return await CityModel.Browse(cityId, ['Id', 'CountryId', 'StateId']);
  }

  private static async validateEntity(values: Address): Promise<void> {
    const countryId = assertRefId(values.CountryId, 'CountryId');
    const stateId = normalizeRefId(values.StateId);
    const cityId = normalizeRefId(values.CityId);
    const zip = normalizeNullableString(values.Zip);
    const country = await this.getCountry(countryId);
    if (!country?.Id) fail(_t('Country not found', { scope: 'service/models/address' }));

    if (country.StateRequired === true && !stateId) {
      fail(_t('StateId is required for this country', { scope: 'service/models/address' }));
    }

    if (country.ZipRequired === true && !zip) {
      fail(_t('Zip is required for this country', { scope: 'service/models/address' }));
    }

    if (stateId) {
      const state = await this.getState(stateId);
      const stateCountryId = normalizeRefId(state?.CountryId);
      if (!state?.Id || !stateCountryId) fail(_t('State not found', { scope: 'service/models/address' }));
      if (stateCountryId !== countryId) {
        fail(_t('State.CountryId must equal Address.CountryId', { scope: 'service/models/address' }));
      }
    }

    if (cityId) {
      const city = await this.getCity(cityId);
      const cityCountryId = normalizeRefId(city?.CountryId);
      const cityStateId = normalizeRefId(city?.StateId);
      if (!city?.Id || !cityCountryId) fail(_t('City not found', { scope: 'service/models/address' }));
      if (cityCountryId !== countryId) {
        fail(_t('City.CountryId must equal Address.CountryId', { scope: 'service/models/address' }));
      }
      if (stateId && cityStateId && cityStateId !== stateId) {
        fail(_t('City.StateId must equal Address.StateId', { scope: 'service/models/address' }));
      }
    }
  }

  @Constraint<Address>(['CountryId', 'StateId', 'CityId', 'Zip'])
  async validateAddressConstraint(): Promise<void> {
    await Address.validateEntity(this);
  }

  /** Changing country invalidates the previous state and city. */
  @Onchange<Address>('CountryId')
  onchangeCountryId() {
    this.StateId = null as unknown as State;
    this.CityId = null as unknown as City;
    return { condition: addressPickerConditions(this.CountryId, this.StateId) };
  }

  /** Changing state invalidates the previous city. */
  @Onchange<Address>('StateId')
  onchangeStateId() {
    this.CityId = null as unknown as City;
    return { condition: addressPickerConditions(this.CountryId, this.StateId) };
  }
}

/** Empty country/state pickers match no rows until a parent is chosen. */
const NO_PARENT_CONDITION = ['CountryId', '=', ''] as const;

/**
 * State options follow the selected country; city options follow country and, when set, state.
 */
function addressPickerConditions(countryValue: unknown, stateValue: unknown) {
  const countryId = normalizeRefId(countryValue);
  const stateId = normalizeRefId(stateValue);
  const stateCondition = countryId
    ? { And: [['IsActive', '=', true], ['CountryId', '=', countryId]] }
    : [...NO_PARENT_CONDITION];
  const cityParts: Array<[string, '=', unknown]> = [['IsActive', '=', true]];
  if (countryId) cityParts.push(['CountryId', '=', countryId]);
  else cityParts.push(['CountryId', '=', '']);
  if (stateId) cityParts.push(['StateId', '=', stateId]);
  return [
    { field: 'StateId' as const, condition: stateCondition },
    { field: 'CityId' as const, condition: cityParts.length === 1 ? cityParts[0] : { And: cityParts } },
  ];
}
