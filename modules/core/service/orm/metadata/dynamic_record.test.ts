// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  assertDynamicRecordWritePairs,
  dynamicRecordPairError,
  normalizeDynamicRecordUpdatePairs,
  validateModelDynamicRecordFields,
} from './dynamic_record';

test('validateModelDynamicRecordFields accepts varchar sibling and rejects missing/invalid', () => {
  validateModelDynamicRecordFields({ fields: undefined } as any);
  validateModelDynamicRecordFields({ fields: new Map() } as any);

  expect(() =>
    validateModelDynamicRecordFields({
      fields: new Map([['ResId', { type: 'DynamicRecord' }]]),
    } as any),
  ).toThrow('requires modelField');

  expect(() =>
    validateModelDynamicRecordFields({
      fields: new Map([['ResId', { type: 'DynamicRecord', modelField: 'Model' }]]),
    } as any),
  ).toThrow('does not exist');

  expect(() =>
    validateModelDynamicRecordFields({
      fields: new Map([
        ['Model', { type: 'int' }],
        ['ResId', { type: 'DynamicRecord', modelField: 'Model' }],
      ]),
    } as any),
  ).toThrow('char/varchar/text/selection');

  validateModelDynamicRecordFields({
    fields: new Map([
      ['Model', { type: 'varchar' }],
      ['ResId', { type: 'DynamicRecord', modelField: 'Model' }],
    ]),
  } as any);
});

test('dynamicRecordPairError allows both empty / both present and rejects id-only when model key present', () => {
  const fm = { type: 'DynamicRecord', modelField: 'Model' } as any;
  expect(dynamicRecordPairError('ResId', fm, { Model: '', ResId: '' })).toBeUndefined();
  expect(dynamicRecordPairError('ResId', fm, { Model: 'audit.RecordEvent', ResId: 'x' })).toBeUndefined();
  expect(dynamicRecordPairError('ResId', fm, { Model: 'audit.RecordEvent', ResId: '' })).toBeUndefined();
  expect(dynamicRecordPairError('ResId', fm, { ResId: 'x' })).toBeUndefined();
  expect(dynamicRecordPairError('ResId', fm, { Model: '', ResId: 'x' })).toMatch(/requires Model/);
  // Create: nonblank id without model key is rejected (no stored sibling).
  expect(dynamicRecordPairError('ResId', fm, { ResId: 'x' }, 'create')).toMatch(/requires Model/);
  expect(dynamicRecordPairError('ResId', fm, { ResId: 'x', Model: 'a.b' }, 'create')).toBeUndefined();
});

test('dynamicRecordPairError enforces selectionModels allowlist', () => {
  const fm = {
    type: 'DynamicRecord',
    modelField: 'Model',
    selectionModels: ['sandbox.A', 'sandbox.B'],
  } as any;
  expect(dynamicRecordPairError('ResId', fm, { Model: 'sandbox.A', ResId: 'x' })).toBeUndefined();
  expect(dynamicRecordPairError('ResId', fm, { Model: 'sandbox.Z', ResId: 'x' })).toMatch(/one of/);
});

test('assertDynamicRecordWritePairs skips untouched fields on partial update', () => {
  const meta = {
    fields: new Map([
      ['Model', { type: 'varchar' }],
      ['ResId', { type: 'DynamicRecord', modelField: 'Model' }],
    ]),
  } as any;
  assertDynamicRecordWritePairs(meta, { Name: 'only-other' });
  assertDynamicRecordWritePairs(meta, { ResId: 'x' });
  expect(() => assertDynamicRecordWritePairs(meta, { ResId: 'x', Model: '' })).toThrow(/requires Model/);
  assertDynamicRecordWritePairs(meta, { ResId: 'x', Model: 'a.b' });
});

test('normalizeDynamicRecordUpdatePairs clears id when model is blanked alone', () => {
  const meta = {
    fields: new Map([
      ['Model', { type: 'varchar' }],
      ['ResId', { type: 'DynamicRecord', modelField: 'Model' }],
    ]),
  } as any;
  expect(normalizeDynamicRecordUpdatePairs(meta, { Name: 'x' })).toEqual({ Name: 'x' });
  expect(normalizeDynamicRecordUpdatePairs(meta, { Model: '' })).toEqual({ Model: '', ResId: '' });
  expect(normalizeDynamicRecordUpdatePairs(meta, { Model: '', ResId: undefined })).toEqual({
    Model: '',
    ResId: '',
  });
  expect(normalizeDynamicRecordUpdatePairs(meta, { Model: '', ResId: 'keep' })).toEqual({
    Model: '',
    ResId: 'keep',
  });
});

test('assertDynamicRecordWritePairs create mode rejects omitted model with id', () => {
  const meta = {
    fields: new Map([
      ['Model', { type: 'varchar' }],
      ['ResId', { type: 'DynamicRecord', modelField: 'Model' }],
    ]),
  } as any;
  expect(() => assertDynamicRecordWritePairs(meta, { ResId: 'x' }, 'create')).toThrow(/requires Model/);
  assertDynamicRecordWritePairs(meta, { ResId: 'x', Model: 'a.b' }, 'create');
});
