// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { normalizeExportFieldPaths } from '@/core/web/export/field_paths';

/** Append a path to the ordered export selection (dedupe, preserve order). */
export function appendExportPath(current: string[] | null | undefined, path: string): string[] {
  const next = normalizeExportFieldPaths(current ?? []);
  const trimmed = String(path ?? '').trim();
  if (!trimmed || next.includes(trimmed)) return next;
  return normalizeExportFieldPaths([...next, trimmed]);
}

/** Remove a path from the ordered export selection. */
export function removeExportPath(current: string[] | null | undefined, path: string): string[] {
  const trimmed = String(path ?? '').trim();
  return normalizeExportFieldPaths((current ?? []).map(String).filter(p => p !== trimmed));
}

/** Reorder paths by moving index `from` to `to`. */
export function moveExportPath(
  current: string[] | null | undefined,
  from: number,
  to: number,
): string[] {
  const next = normalizeExportFieldPaths(current ?? []);
  if (from < 0 || from >= next.length || to < 0 || to >= next.length || from === to) {
    return next;
  }
  const copy = next.slice();
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item!);
  return copy;
}
