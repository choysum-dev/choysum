// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  PLATFORM_APP_MODEL_NAMES,
  isPlatformAppModelName,
} from './platform_models';

test('platform app model catalog lists the four injected short names', () => {
  expect([...PLATFORM_APP_MODEL_NAMES]).toEqual([
    'TranslationTerm',
    'FieldDefault',
    'AppSetting',
    'PropertyDefinition',
  ]);
  expect(isPlatformAppModelName('FieldDefault')).toBe(true);
  expect(isPlatformAppModelName('TranslationTerm')).toBe(true);
  expect(isPlatformAppModelName('Role')).toBe(false);
});
