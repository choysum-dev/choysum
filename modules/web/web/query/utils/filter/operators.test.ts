// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  defaultValueFor,
  getOperatorLabel,
  getOperatorOptions,
  isNullOperator,
  requiresValue,
} from './operators';

test('getOperatorLabel: known operators resolve to msgids when i18n is absent', () => {
  expect(getOperatorLabel('=')).toBe('Equals');
  expect(getOperatorLabel('like')).toBe('Contains');
  expect(getOperatorLabel('child_of')).toBe('Descendants (child_of)');
});

test('getOperatorLabel: unknown operator passes through', () => {
  expect(getOperatorLabel('custom_op')).toBe('custom_op');
});

test('isNullOperator and requiresValue are mutually consistent', () => {
  expect(isNullOperator('is')).toBe(true);
  expect(isNullOperator('is not')).toBe(true);
  expect(isNullOperator('=')).toBe(false);
  expect(requiresValue('is')).toBe(false);
  expect(requiresValue('=')).toBe(true);
  expect(requiresValue(undefined)).toBe(false);
});

test('getOperatorOptions: tree relation includes hierarchy operators', () => {
  const opts = getOperatorOptions(undefined, true);
  const values = opts.map(o => o.value);
  expect(values).toContain('child_of');
  expect(values).toContain('parent_of');
});

test('defaultValueFor: boolean defaults to false', () => {
  expect(defaultValueFor('Boolean')).toBe(false);
  expect(defaultValueFor('string')).toBeUndefined();
});