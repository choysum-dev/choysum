// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { resolveUserMenuAvatarDisplaySrc as defaultResolve } from '@/auth/web/components/layout/user_menu_avatar';

/** Resolves a displayable <img> src for Chatter author avatars. */
export type ChatterAvatarDisplaySrcResolver = (avatar: unknown) => Promise<string | undefined>;

let resolveImpl: ChatterAvatarDisplaySrcResolver = defaultResolve;

/** Resolve avatar display src (auth-fetch for internal document bindings). */
export function resolveChatterAvatarDisplaySrc(avatar: unknown): Promise<string | undefined> {
  return resolveImpl(avatar);
}

/** Test-only override for resolveChatterAvatarDisplaySrc; pass null to restore. */
export function setChatterAvatarDisplaySrcResolverForTest(
  resolver: ChatterAvatarDisplaySrcResolver | null,
): void {
  resolveImpl = resolver || defaultResolve;
}
