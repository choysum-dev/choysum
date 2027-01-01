// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ormGenericErrorCode } from './domain_error_code';

test('ormGenericErrorCode maps base domain to SCREAMING_SNAKE', () => {
  expect(ormGenericErrorCode('base', 'NotFound')).toBe('NOT_FOUND');
  expect(ormGenericErrorCode('base', 'InvalidArgument')).toBe('INVALID_ARGUMENT');
});

test('ormGenericErrorCode keeps PascalCase for other domains', () => {
  expect(ormGenericErrorCode('auth', 'NotFound')).toBe('NotFound');
  expect(ormGenericErrorCode('test', 'InvalidArgument')).toBe('InvalidArgument');
  expect(ormGenericErrorCode('core', 'NotFound')).toBe('NotFound');
});
