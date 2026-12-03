// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { stripConnectErrorMessage } from './stripConnectErrorMessage';

describe('stripConnectErrorMessage', () => {
  test('prefers rawMessage when present', () => {
    expect(stripConnectErrorMessage({ rawMessage: '  Human text  ', message: '[code] ignore' })).toBe('Human text');
  });

  test('strips leading [code] from Error.message', () => {
    expect(stripConnectErrorMessage(new Error('[permission_denied] import access denied'))).toBe(
      'import access denied',
    );
  });

  test('returns empty for blank input', () => {
    expect(stripConnectErrorMessage(null)).toBe('');
    expect(stripConnectErrorMessage('')).toBe('');
  });
});
