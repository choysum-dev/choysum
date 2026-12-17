// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/** Count condition for sessions tied to an access-token JTI. */
export function accessTokenSessionCountCondition(tokenId: string): readonly ['AccessTokenId', '=', string] {
  return ['AccessTokenId', '=', tokenId] as const;
}

/** Value shown on the Sessions stat; empty when the count is not a finite number. */
export function sessionCountStatValue(count: number): number | string {
  return Number.isFinite(count) ? count : '';
}

/** Blank the stat before fetching when switching to a different token JTI. */
export function shouldBlankSessionCountBeforeFetch(
  requestedTokenId: string,
  displayedForTokenId: string,
): boolean {
  if (!requestedTokenId) return false;
  return requestedTokenId !== displayedForTokenId;
}