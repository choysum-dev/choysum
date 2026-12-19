// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { RouteLocationNormalized } from 'vue-router';

/** Nav chrome settle policy for a destination route. */
export type NavLoadingPolicy = 'content' | 'route' | 'none';

type LocationLike = {
  path?: unknown;
  fullPath?: unknown;
  matched?: unknown;
};

/**
 * Resolves meta.navLoading for the destination. Omit defaults to content
 * (idle grace until first surface owns chrome).
 */
export function resolveNavLoadingPolicy(
  to: Pick<RouteLocationNormalized, 'meta'>
): NavLoadingPolicy {
  const value = to.meta?.navLoading;
  if (value === 'route' || value === 'none' || value === 'content') return value;
  return 'content';
}

/**
 * True when `to` stays on the current path and only query/hash change.
 * Those updates keep the mounted page; view surfaces own any reload chrome.
 */
export function isSamePathLocationUpdate(
  to: LocationLike | null | undefined,
  from: LocationLike | null | undefined,
): boolean {
  if (to == null || from == null) return false;
  const toPath = String(to.path || '');
  const fromPath = String(from.path || '');
  if (!toPath || toPath !== fromPath) return false;
  const fromMatched = from.matched;
  const unmatched = !Array.isArray(fromMatched) || fromMatched.length === 0;
  if (unmatched) {
    // vue-router START_LOCATION is `/` with no matched records. First land is a
    // real navigation even when the destination path is also `/`.
    const fromFull = String(from.fullPath || fromPath);
    if (fromPath === '/' && (fromFull === '/' || fromFull === '')) return false;
  }
  return true;
}
