// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { MetadataStorage } from '@/core/service/api/metadata';
import Address from '@/base/service/models/address';
import Bank from '@/base/service/models/bank';
import City from '@/base/service/models/city';
import Company from '@/base/service/models/company';
import Country from '@/base/service/models/country';
import Currency from '@/base/service/models/currency';
import ExchangeRate from '@/base/service/models/exchange_rate';
import Language from '@/base/service/models/language';
import Sequence from '@/base/service/models/sequence';
import SequenceIdempotency from '@/base/service/models/sequence_idempotency';
import State from '@/base/service/models/state';
import UoM from '@/base/service/models/uom';
import UoMCategory from '@/base/service/models/uom_category';

function orderByOf(ctor: unknown) {
  return MetadataStorage.instance.getModelMetadata(ctor as any).orderBy;
}

test('base catalog models: active rows sort first, then the catalog key', () => {
  expect(orderByOf(Company)).toEqual([
    { field: 'IsActive', order: 'desc' },
    { field: 'Name', order: 'asc' },
  ]);
  expect(orderByOf(Country)).toEqual([
    { field: 'IsActive', order: 'desc' },
    { field: 'Code', order: 'asc' },
  ]);
  expect(orderByOf(Currency)).toEqual([
    { field: 'IsActive', order: 'desc' },
    { field: 'Code', order: 'asc' },
  ]);
  expect(orderByOf(Language)).toEqual([
    { field: 'IsActive', order: 'desc' },
    { field: 'Code', order: 'asc' },
  ]);
  expect(orderByOf(State)).toEqual([
    { field: 'IsActive', order: 'desc' },
    { field: 'Name', order: 'asc' },
  ]);
  expect(orderByOf(City)).toEqual([
    { field: 'IsActive', order: 'desc' },
    { field: 'Name', order: 'asc' },
  ]);
  expect(orderByOf(Bank)).toEqual([
    { field: 'IsActive', order: 'desc' },
    { field: 'Name', order: 'asc' },
  ]);
  expect(orderByOf(UoM)).toEqual([
    { field: 'IsActive', order: 'desc' },
    { field: 'Name', order: 'asc' },
  ]);
  expect(orderByOf(UoMCategory)).toEqual([
    { field: 'IsActive', order: 'desc' },
    { field: 'Name', order: 'asc' },
  ]);
  expect(orderByOf(Sequence)).toEqual([
    { field: 'IsActive', order: 'desc' },
    { field: 'Name', order: 'asc' },
  ]);
});

test('base catalog models: address, rate, and issued-number lists keep a readable default order', () => {
  expect(orderByOf(Address)).toEqual([
    { field: 'Label', order: 'asc' },
    { field: 'Street1', order: 'asc' },
  ]);
  expect(orderByOf(ExchangeRate)).toEqual([{ field: 'Date', order: 'desc' }]);
  expect(orderByOf(SequenceIdempotency)).toEqual([{ field: 'CreatedAt', order: 'desc' }]);
});
