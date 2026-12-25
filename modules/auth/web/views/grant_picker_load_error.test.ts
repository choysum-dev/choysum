// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { mountApp } from '@/web/web/__tests__/mountApp';
import { GrantPickerLoadError } from './grant_picker_load_error';

test('GrantPickerLoadError renders the retry alert', () => {
  const mounted = mountApp(GrantPickerLoadError as any);
  expect(mounted.q('[role=alert]')?.textContent || '').toContain('Unable to load picker');
  mounted.unmount();
});
