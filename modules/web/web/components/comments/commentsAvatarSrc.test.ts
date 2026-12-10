// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  resolveCommentsAvatarDisplaySrc,
  setCommentsAvatarDisplaySrcResolverForTest,
} from './commentsAvatarSrc';

describe('commentsAvatarSrc', () => {
  afterEach(() => {
    setCommentsAvatarDisplaySrcResolverForTest(null);
  });

  test('test override replaces and restores the default resolver', async () => {
    setCommentsAvatarDisplaySrcResolverForTest(async () => 'data:image/png;base64,test');
    expect(await resolveCommentsAvatarDisplaySrc({ kind: 'set' })).toBe('data:image/png;base64,test');
    setCommentsAvatarDisplaySrcResolverForTest(null);
    // Default resolver returns undefined for a non-attachment bag.
    expect(await resolveCommentsAvatarDisplaySrc({ kind: 'clear' })).toBeUndefined();
  });
});
