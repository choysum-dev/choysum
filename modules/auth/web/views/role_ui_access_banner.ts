// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Role Form UI Permissions tab: detect empty tree vs service-permission rows.
 * UiResources (and AccessUiResourceIds hydrate) are the form grant surface.
 */

/** Count granted UI resource ids on AccessUiResourceIds (array of id strings). */
export function countAccessUiResourceIds(raw: unknown): number {
  if (!Array.isArray(raw)) return 0;
  let n = 0;
  for (const item of raw) {
    if (item == null) continue;
    if (typeof item === 'string') {
      if (item.trim()) n += 1;
      continue;
    }
    if (typeof item === 'object') {
      const id = String((item as { Id?: unknown }).Id ?? '').trim();
      if (id) n += 1;
    }
  }
  return n;
}

/**
 * Length of an O2M / M2M form value (array or object with length).
 * Array rows without an Id are ignored so blank placeholders do not count as bypass.
 */
export function relationRowCount(raw: unknown): number {
  if (Array.isArray(raw)) {
    let n = 0;
    for (const item of raw) {
      if (item == null) continue;
      if (typeof item === 'object') {
        const id = String((item as { Id?: unknown }).Id ?? '').trim();
        if (id) n += 1;
        continue;
      }
      n += 1;
    }
    return n;
  }
  if (raw && typeof raw === 'object' && typeof (raw as { length?: unknown }).length === 'number') {
    const n = (raw as { length: number }).length;
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }
  return 0;
}

export type RoleUiAccessBannerKind =
  | 'none'
  | 'empty'
  | 'empty_with_bypass'
  | 'empty_with_ui_grants'
  | 'empty_with_bypass_and_ui_grants'
  | 'empty_system';

export type RoleUiAccessBannerInput = {
  accessUiResourceIds?: unknown;
  recordRules?: unknown;
  fieldRules?: unknown;
  methodAccesses?: unknown;
  uiResources?: unknown;
  /** Built-in / system role: empty tree is expected, not a misconfiguration. */
  isSystem?: boolean;
};

/**
 * When the UI access tree has no grants, surface empty vs remaining data-rule rows.
 * Any UiResources row (global / app / resource / deny) or AccessUiResourceIds hydrate
 * clears empty banners — the Role form tree can edit those scopes directly.
 * System roles get empty_system ahead of empty / data-rule banners.
 */
export function resolveRoleUiAccessBanner(input: RoleUiAccessBannerInput): RoleUiAccessBannerKind {
  if (countAccessUiResourceIds(input.accessUiResourceIds) > 0) return 'none';
  if (relationRowCount(input.uiResources) > 0) return 'none';
  if (input.isSystem) return 'empty_system';
  const dataRules =
    relationRowCount(input.recordRules) +
      relationRowCount(input.fieldRules) +
      relationRowCount(input.methodAccesses) >
    0;
  if (dataRules) return 'empty_with_bypass';
  return 'empty';
}
