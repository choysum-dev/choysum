// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { relationId, uomFactorPreviewText } from './uomFormHelpers';

test('uomFactorPreviewText asks for a category before conversion copy', () => {
  expect(uomFactorPreviewText({ unitName: 'Dozen', factor: '12', hasCategory: false }).kind).toBe('need-category');
});

test('uomFactorPreviewText asks for a reference unit when the category has none', () => {
  expect(
    uomFactorPreviewText({
      unitName: 'Dozen',
      factor: '12',
      hasCategory: true,
      isReference: false,
    }).kind,
  ).toBe('need-reference');
});

test('uomFactorPreviewText describes the category reference and a dozen factor', () => {
  expect(
    uomFactorPreviewText({
      unitName: 'Units',
      factor: '1',
      isReference: true,
      referenceName: 'Units',
      hasCategory: true,
    }),
  ).toEqual({ kind: 'reference', unitName: 'Units', factor: '1', referenceName: 'Units' });

  expect(
    uomFactorPreviewText({
      unitName: 'Dozen',
      factor: '12',
      isReference: false,
      referenceName: 'Units',
      hasCategory: true,
    }),
  ).toEqual({ kind: 'factor', unitName: 'Dozen', factor: '12', referenceName: 'Units' });
});

test('uomFormHelpers relationId reads strings and Id objects', () => {
  expect(relationId('cat-1')).toBe('cat-1');
  expect(relationId({ Id: 'cat-2' })).toBe('cat-2');
  expect(relationId({})).toBe('');
});
