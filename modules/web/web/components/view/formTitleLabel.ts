// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Normalize a form chrome title value from a draft field.
 * Accepts plain strings, translate lang maps, and { DisplayName | Name } objects.
 */
export function normalizeFormTitleLabel(raw: unknown): string {
  if (raw == null) return '';
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const map = raw as Record<string, unknown>;
    for (const key of ['DisplayName', 'Name', 'zh_CN', 'en_US']) {
      const hit = String(map[key] ?? '').trim();
      if (hit) return hit;
    }
    for (const value of Object.values(map)) {
      if (value != null && typeof value === 'object') continue;
      const hit = String(value ?? '').trim();
      if (hit) return hit;
    }
    return '';
  }
  return String(raw).trim();
}
