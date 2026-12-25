// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Per-user ChoyTreeLayout nav width overrides (localStorage, v1).
 * `auto` means the layout should fit visible tree rows; `manual` stores a drag width.
 */

import { normalizeListColumnWidthUserId } from '@/web/web/composables/listColumnWidthPrefs';

export const TREE_LAYOUT_WIDTH_PREFS_PREFIX = 'choysum.web.treeLayoutWidth.v1';

export type TreeLayoutWidthPref =
  | { mode: 'auto' }
  | { mode: 'manual'; px: number };

type UserStoreMap = Record<string, TreeLayoutWidthPref>;

export function treeLayoutWidthStorageKey(userId: unknown): string {
  return `${TREE_LAYOUT_WIDTH_PREFS_PREFIX}.${normalizeListColumnWidthUserId(userId)}`;
}

export function normalizeTreeLayoutWidthScope(scope: unknown): string {
  const s = String(scope ?? '').trim();
  return s || 'default';
}

function resolveStorage(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  if (storage === undefined) {
    try {
      return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
      return null;
    }
  }
  return storage;
}

function sanitizePref(raw: unknown): TreeLayoutWidthPref | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const mode = String((raw as { mode?: unknown }).mode || '').trim();
  if (mode === 'auto') return { mode: 'auto' };
  if (mode !== 'manual') return null;
  const px = Number((raw as { px?: unknown }).px);
  if (!Number.isFinite(px) || px <= 0) return null;
  return { mode: 'manual', px: Math.round(px) };
}

function readUserStore(
  storage: Pick<Storage, 'getItem'> | null | undefined,
  userId: unknown,
): UserStoreMap {
  try {
    if (!storage) return {};
    const raw = storage.getItem(treeLayoutWidthStorageKey(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: UserStoreMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const key = normalizeTreeLayoutWidthScope(k);
      const pref = sanitizePref(v);
      if (pref) out[key] = pref;
    }
    return out;
  } catch {
    return {};
  }
}

function writeUserStore(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  userId: unknown,
  map: UserStoreMap,
): void {
  try {
    if (!storage) return;
    storage.setItem(treeLayoutWidthStorageKey(userId), JSON.stringify(map));
  } catch {
    // Denied / quota — ignore (same posture as column width prefs).
  }
}

/** Read the stored pref for one layout scope. Missing → auto. */
export function readTreeLayoutWidthPref(
  scope: unknown,
  userId: unknown,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): TreeLayoutWidthPref {
  const store = resolveStorage(storage);
  const map = readUserStore(store, userId);
  return map[normalizeTreeLayoutWidthScope(scope)] ?? { mode: 'auto' };
}

/** Persist auto or a manual pixel width for one layout scope. */
export function writeTreeLayoutWidthPref(
  scope: unknown,
  userId: unknown,
  pref: TreeLayoutWidthPref,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): TreeLayoutWidthPref {
  const store = resolveStorage(storage);
  const key = normalizeTreeLayoutWidthScope(scope);
  const next = sanitizePref(pref) ?? { mode: 'auto' };
  if (!store) return next;
  const map = readUserStore(store, userId);
  if (next.mode === 'auto') {
    delete map[key];
  } else {
    map[key] = next;
  }
  writeUserStore(store, userId, map);
  return next.mode === 'auto' ? { mode: 'auto' } : next;
}
