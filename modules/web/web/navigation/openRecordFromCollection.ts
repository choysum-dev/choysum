// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { isNavigationFailure } from 'vue-router';
import { useRecordSetStore, type RecordSetEntry } from '@/web/web/stores/recordSetStore';
import type { DetailPathTarget } from './detailPath';
import { useBreadcrumbStore } from '@/web/web/stores/breadcrumbStore';
import {
  clearOpenRecordPageTitleIf,
  prepareOpenRecordPage,
} from './prepareOpenRecordPage';
import { markBrowseWithDeleted } from '@/web/web/query/utils/softDeleteScope';

type RouterLike = {
  push: (to: string | Record<string, unknown>) => unknown;
};

export type OpenRecordFromCollectionArgs = {
  router: RouterLike;
  to: DetailPathTarget;
  entry: RecordSetEntry;
  /** Row used for pending tip / title flash (optional; not handed off by default). */
  record?: Record<string, unknown> | null;
  /** Explicit tip/ActionBar title; defaults via pickRowPageTitle(record). */
  pageTitle?: string | null;
  /** Seed Form beginDisplay handoff (skips Browse). Only for complete records. */
  handoff?: boolean;
};

function clearSeededSession(generation: number): void {
  try {
    const rs = useRecordSetStore();
    if (rs.active && rs.seedGeneration === generation) rs.clear();
  } catch {
    // Pinia may be unavailable in unit mounts without an app shell.
  }
}

/**
 * Drop tip/title flash for this open only.
 * A newer open may have already replaced pending tip / same-id flash — leave those alone.
 */
function clearOpenRecordPrep(recordId: string, preparedTitle: string): void {
  const text = String(preparedTitle || '').trim();
  if (!text) return;
  clearOpenRecordPageTitleIf(recordId, text);
  try {
    useBreadcrumbStore().clearPendingPageTitleIf(text);
  } catch {
    // Pinia may be unavailable in unit mounts without an app shell.
  }
}

function resolveOpenRecordId(args: OpenRecordFromCollectionArgs): string {
  const fromRecord = String(args.record?.Id ?? args.record?.id ?? '').trim();
  if (fromRecord) return fromRecord;

  const entry = args.entry;
  if (entry && typeof entry.index === 'number' && Array.isArray(entry.ids)) {
    const local = entry.index - (entry.windowStart ?? 0);
    const fromIds = String(entry.ids[local] ?? '').trim();
    if (fromIds) return fromIds;
  }

  const to = args.to;
  if (to && typeof to === 'object' && to.params) {
    const fromParams = String(to.params.id ?? to.params.Id ?? '').trim();
    if (fromParams) return fromParams;
  }

  return '';
}

/**
 * Seed the Form pager session and navigate to the detail target.
 */
export function openRecordFromCollection(args: OpenRecordFromCollectionArgs): void {
  const recordId = resolveOpenRecordId(args);
  let preparedTitle = '';
  if (recordId) {
    preparedTitle = prepareOpenRecordPage({
      recordId,
      record: args.record,
      pageTitle: args.pageTitle,
      handoff: args.handoff,
    });
    // Soft-deleted list rows need Browse(withDeleted); DeletedAt on the row is the signal.
    const deletedAt = args.record?.DeletedAt;
    if (deletedAt != null && deletedAt !== '') {
      markBrowseWithDeleted(recordId);
    }
  }

  let generation = -1;
  try {
    const store = useRecordSetStore();
    store.seed(args.entry);
    store.installMenuClearWatch();
    // Only clear this open on failure — a later open may have already re-seeded.
    generation = store.seedGeneration;
  } catch {
    // Pinia may be unavailable; still navigate without a pager session.
  }
  const to = args.to;
  let push: unknown;
  try {
    push =
      typeof to === 'string'
        ? args.router.push(to)
        : args.router.push(to as Record<string, unknown>);
  } catch {
    if (generation >= 0) clearSeededSession(generation);
    if (recordId) clearOpenRecordPrep(recordId, preparedTitle);
    return;
  }
  // Aborted / failed navigations must not leave a seeded pager session or tip flash behind.
  // Vue Router resolves guard aborts as NavigationFailure (fulfilled, not rejected).
  Promise.resolve(push).then(
    result => {
      if (isNavigationFailure(result)) {
        if (generation >= 0) clearSeededSession(generation);
        if (recordId) clearOpenRecordPrep(recordId, preparedTitle);
      }
    },
    () => {
      if (generation >= 0) clearSeededSession(generation);
      if (recordId) clearOpenRecordPrep(recordId, preparedTitle);
    }
  );
}
