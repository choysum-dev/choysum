// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { shallowRef } from 'vue';
import { handoffCache } from '@/web/web/query/utils/handoff';
import { useBreadcrumbStore } from '@/web/web/stores/breadcrumbStore';
import { pickRowPageTitle } from '@/web/web/components/view/formTitleLabel';

export type PrepareOpenRecordPageArgs = {
  recordId: string;
  /** Row used to derive the tip/ActionBar title (and optional full Form handoff). */
  record?: Record<string, unknown> | null;
  /** Explicit tip/ActionBar title; defaults via pickRowPageTitle(record). */
  pageTitle?: string | null;
  /**
   * When true, seed beginDisplay via handoffCache (skips Browse).
   * List/Kanban rows are partial — leave false so Form still Browses.
   */
  handoff?: boolean;
};

/** Reactive title flash for Form chrome before Browse settles (keyed by record Id). */
const openRecordPageTitleFlash = shallowRef<Record<string, string>>({});

export function peekOpenRecordPageTitle(recordId: string | null | undefined): string {
  const id = String(recordId ?? '').trim();
  if (!id) return '';
  return String(openRecordPageTitleFlash.value[id] ?? '').trim();
}

export function clearOpenRecordPageTitle(recordId: string | null | undefined): void {
  const id = String(recordId ?? '').trim();
  if (!id || !(id in openRecordPageTitleFlash.value)) return;
  const next = { ...openRecordPageTitleFlash.value };
  delete next[id];
  openRecordPageTitleFlash.value = next;
}

function setOpenRecordPageTitleFlash(recordId: string, title: string): void {
  const id = String(recordId ?? '').trim();
  const text = String(title ?? '').trim();
  if (!id || !text) return;
  openRecordPageTitleFlash.value = { ...openRecordPageTitleFlash.value, [id]: text };
}

/**
 * One-shot prep before navigating to a record Form: pending tip crumb + optional title flash.
 * Full-row handoff is opt-in — partial collection rows must not skip Browse.
 * Returns the tip/title text that was armed (empty when nothing was prepared).
 */
export function prepareOpenRecordPage(args: PrepareOpenRecordPageArgs): string {
  const id = String(args.recordId ?? '').trim();
  if (!id) return '';

  const title =
    String(args.pageTitle ?? '').trim() || pickRowPageTitle(args.record ?? undefined);
  if (title) {
    try {
      useBreadcrumbStore().setPendingPageTitle(title);
    } catch {
      // Pinia may be unavailable in unit mounts without an app shell.
    }
    setOpenRecordPageTitleFlash(id, title);
  }

  if (args.handoff && args.record && typeof args.record === 'object') {
    handoffCache.set(id, args.record);
  }
  return title || '';
}

/** Clear flash only when it still matches the title this open armed. */
export function clearOpenRecordPageTitleIf(
  recordId: string | null | undefined,
  preparedTitle: string | null | undefined
): void {
  const text = String(preparedTitle ?? '').trim();
  if (!text) return;
  if (peekOpenRecordPageTitle(recordId) !== text) return;
  clearOpenRecordPageTitle(recordId);
}
