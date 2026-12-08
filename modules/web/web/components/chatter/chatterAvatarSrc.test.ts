// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  resolveChatterAvatarDisplaySrc,
  setChatterAvatarDisplaySrcResolverForTest,
} from './chatterAvatarSrc';

describe('chatterAvatarSrc', () => {
  afterEach(() => {
    setChatterAvatarDisplaySrcResolverForTest(null);
  });

  test('test override replaces and restores the default resolver', async () => {
    setChatterAvatarDisplaySrcResolverForTest(async () => 'data:image/png;base64,test');
    expect(await resolveChatterAvatarDisplaySrc({ kind: 'set' })).toBe('data:image/png;base64,test');
    setChatterAvatarDisplaySrcResolverForTest(null);
    // Default resolver returns undefined for a non-attachment bag.
    expect(await resolveChatterAvatarDisplaySrc({ kind: 'clear' })).toBeUndefined();
  });
});
