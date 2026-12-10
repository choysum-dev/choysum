// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { resolveUserMenuAvatarDisplaySrc as defaultResolve } from '@/auth/web/components/layout/user_menu_avatar';

/** Resolves a displayable <img> src for Comments author avatars. */
export type CommentsAvatarDisplaySrcResolver = (avatar: unknown) => Promise<string | undefined>;

let resolveImpl: CommentsAvatarDisplaySrcResolver = defaultResolve;

/** Resolve avatar display src (auth-fetch for internal document bindings). */
export function resolveCommentsAvatarDisplaySrc(avatar: unknown): Promise<string | undefined> {
  return resolveImpl(avatar);
}

/** Test-only override for resolveCommentsAvatarDisplaySrc; pass null to restore. */
export function setCommentsAvatarDisplaySrcResolverForTest(
  resolver: CommentsAvatarDisplaySrcResolver | null,
): void {
  resolveImpl = resolver || defaultResolve;
}
