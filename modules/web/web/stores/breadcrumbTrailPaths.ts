// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Non-Pinia mirror of navigable breadcrumb paths.
 * menuStore reads this during noteRoutePath so a locked related-record tour
 * can stay pinned when the next URL is still on the trail, without importing
 * breadcrumbStore (avoids a menu ↔ breadcrumb cycle).
 */
const trailPaths = new Set<string>();

/**
 * Replaces the mirrored path set from the current breadcrumb stack.
 * Empty paths (app / pathless folders) are skipped.
 */
export function syncBreadcrumbTrailPaths(paths: Iterable<string>): void {
  trailPaths.clear();
  for (const path of paths) {
    if (path) trailPaths.add(path);
  }
}

/**
 * True when `path` is a non-empty trail entry (exact match).
 */
export function breadcrumbTrailContainsPath(path: string): boolean {
  return path !== '' && trailPaths.has(path);
}
