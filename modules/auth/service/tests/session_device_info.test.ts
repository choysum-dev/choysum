// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { coerceStoredDeviceInfo } from '@/auth/service/migrations/session_device_info';
import { normalizeDeviceInfoInput } from '@/auth/service/models/user/_session_envelopes';

test('normalizeDeviceInfoInput accepts objects and JSON object strings', () => {
  expect(normalizeDeviceInfoInput(undefined)).toBeUndefined();
  expect(normalizeDeviceInfoInput(null)).toBeUndefined();
  expect(normalizeDeviceInfoInput({ ua: 'x' })).toEqual({ ua: 'x' });
  expect(normalizeDeviceInfoInput('{"ua":"x"}')).toEqual({ ua: 'x' });
  expect(normalizeDeviceInfoInput('')).toBeUndefined();
  expect(normalizeDeviceInfoInput('test')).toBeNull();
  expect(normalizeDeviceInfoInput(1)).toBeNull();
  expect(normalizeDeviceInfoInput(['ua'])).toBeNull();
});

test('coerceStoredDeviceInfo keeps JSON objects and wraps leftovers', () => {
  expect(coerceStoredDeviceInfo(null)).toEqual({});
  expect(coerceStoredDeviceInfo('')).toEqual({});
  expect(coerceStoredDeviceInfo('{"userAgent":"a"}')).toEqual({ userAgent: 'a' });
  expect(coerceStoredDeviceInfo({ userAgent: 'a' })).toEqual({ userAgent: 'a' });
  expect(coerceStoredDeviceInfo('plain-text')).toEqual({ raw: 'plain-text' });
  expect(coerceStoredDeviceInfo('[1]')).toEqual({ value: [1] });
});
