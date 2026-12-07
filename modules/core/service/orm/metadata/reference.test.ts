// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  assertReferenceWritePairs,
  referencePairError,
  normalizeReferenceUpdatePairs,
  validateModelReferenceFields,
} from './reference';

test('validateModelReferenceFields accepts varchar sibling and rejects missing/invalid', () => {
  validateModelReferenceFields({ fields: undefined } as any);
  validateModelReferenceFields({ fields: new Map() } as any);

  expect(() =>
    validateModelReferenceFields({
      fields: new Map([['ResId', { type: 'Reference' }]]),
    } as any),
  ).toThrow('requires modelField');

  expect(() =>
    validateModelReferenceFields({
      fields: new Map([['ResId', { type: 'Reference', modelField: 'Model' }]]),
    } as any),
  ).toThrow('does not exist');

  expect(() =>
    validateModelReferenceFields({
      fields: new Map([
        ['Model', { type: 'int' }],
        ['ResId', { type: 'Reference', modelField: 'Model' }],
      ]),
    } as any),
  ).toThrow('char/varchar/text/selection');

  validateModelReferenceFields({
    fields: new Map([
      ['Model', { type: 'varchar' }],
      ['ResId', { type: 'Reference', modelField: 'Model' }],
    ]),
  } as any);
});

test('referencePairError allows both empty / both present and rejects id-only when model key present', () => {
  const fm = { type: 'Reference', modelField: 'Model' } as any;
  expect(referencePairError('ResId', fm, { Model: '', ResId: '' })).toBeUndefined();
  expect(referencePairError('ResId', fm, { Model: 'audit.RecordEvent', ResId: 'x' })).toBeUndefined();
  expect(referencePairError('ResId', fm, { Model: 'audit.RecordEvent', ResId: '' })).toBeUndefined();
  expect(referencePairError('ResId', fm, { ResId: 'x' })).toBeUndefined();
  expect(referencePairError('ResId', fm, { Model: '', ResId: 'x' })).toMatch(/requires Model/);
  // Create: nonblank id without model key is rejected (no stored sibling).
  expect(referencePairError('ResId', fm, { ResId: 'x' }, 'create')).toMatch(/requires Model/);
  expect(referencePairError('ResId', fm, { ResId: 'x', Model: 'a.b' }, 'create')).toBeUndefined();
});

test('referencePairError enforces selectionModels allowlist', () => {
  const fm = {
    type: 'Reference',
    modelField: 'Model',
    selectionModels: ['sandbox.A', 'sandbox.B'],
  } as any;
  expect(referencePairError('ResId', fm, { Model: 'sandbox.A', ResId: 'x' })).toBeUndefined();
  expect(referencePairError('ResId', fm, { Model: 'sandbox.Z', ResId: 'x' })).toMatch(/one of/);
});

test('assertReferenceWritePairs skips untouched fields on partial update', () => {
  const meta = {
    fields: new Map([
      ['Model', { type: 'varchar' }],
      ['ResId', { type: 'Reference', modelField: 'Model' }],
    ]),
  } as any;
  assertReferenceWritePairs(meta, { Name: 'only-other' });
  assertReferenceWritePairs(meta, { ResId: 'x' });
  expect(() => assertReferenceWritePairs(meta, { ResId: 'x', Model: '' })).toThrow(/requires Model/);
  assertReferenceWritePairs(meta, { ResId: 'x', Model: 'a.b' });
});

test('normalizeReferenceUpdatePairs clears id when model is blanked alone', () => {
  const meta = {
    fields: new Map([
      ['Model', { type: 'varchar' }],
      ['ResId', { type: 'Reference', modelField: 'Model' }],
    ]),
  } as any;
  expect(normalizeReferenceUpdatePairs(meta, { Name: 'x' })).toEqual({ Name: 'x' });
  expect(normalizeReferenceUpdatePairs(meta, { Model: '' })).toEqual({ Model: '', ResId: '' });
  expect(normalizeReferenceUpdatePairs(meta, { Model: '', ResId: undefined })).toEqual({
    Model: '',
    ResId: '',
  });
  expect(normalizeReferenceUpdatePairs(meta, { Model: '', ResId: 'keep' })).toEqual({
    Model: '',
    ResId: 'keep',
  });
});

test('assertReferenceWritePairs create mode rejects omitted model with id', () => {
  const meta = {
    fields: new Map([
      ['Model', { type: 'varchar' }],
      ['ResId', { type: 'Reference', modelField: 'Model' }],
    ]),
  } as any;
  expect(() => assertReferenceWritePairs(meta, { ResId: 'x' }, 'create')).toThrow(/requires Model/);
  assertReferenceWritePairs(meta, { ResId: 'x', Model: 'a.b' }, 'create');
});
