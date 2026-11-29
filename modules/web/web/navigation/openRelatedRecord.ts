// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { useMenuStore } from '@/web/web/stores/menuStore';
import { useRecordSetStore } from '@/web/web/stores/recordSetStore';

type RouterLike = {
  push: (to: string | Record<string, unknown>) => unknown;
};

export type OpenRelatedRecordArgs = {
  router: RouterLike;
  to: string | Record<string, unknown>;
};

function retainSourceMenu(): void {
  try {
    useMenuStore().retainActiveMenuAcrossNextNavigation();
  } catch {
    // Pinia may be unavailable in unit mounts without an app shell.
  }
}

function cancelRetainSourceMenu(): void {
  try {
    useMenuStore().cancelRetainActiveMenuAcrossNextNavigation();
  } catch {
    // Pinia may be unavailable in unit mounts without an app shell.
  }
}

/**
 * Open a related record (e.g. M2O display click): leave the collection pager and push.
 * The source menu leaf stays selected across this navigation so the breadcrumb
 * pushes a page under that leaf and the source form stays backable.
 */
export function openRelatedRecord(args: OpenRelatedRecordArgs): void {
  try {
    useRecordSetStore().clear();
  } catch {
    // Pinia may be unavailable in unit mounts without an app shell.
  }
  retainSourceMenu();
  Promise.resolve(args.router.push(args.to as string | Record<string, unknown>)).then(
    () => {
      // Clear an unconsumed retain (aborted push, or success with no path change).
      // A retain already consumed by a path change is left alone.
      cancelRetainSourceMenu();
    },
    () => {
      // Navigation rejected; do not keep the source leaf pinned for a later route.
      cancelRetainSourceMenu();
    },
  );
}
