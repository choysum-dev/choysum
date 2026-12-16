// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getActivePinia } from 'pinia';
import { useI18nStore } from '@/web/web/stores/i18nStore';

function translateLangPreference(): string[] {
  const preferred: string[] = [];
  try {
    if (getActivePinia()) {
      const lang = String(useI18nStore().lang || '')
        .trim()
        .replace(/-/g, '_');
      if (lang) preferred.push(lang);
    }
  } catch {
    // Pinia / i18n may be unavailable in isolated unit mounts.
  }
  for (const key of ['zh_CN', 'en_US']) {
    if (!preferred.includes(key)) preferred.push(key);
  }
  return preferred;
}

/**
 * Normalize a form chrome title value from a draft field.
 * Accepts plain strings, translate lang maps, and { DisplayName | Name } objects.
 * Prefers the active UI language when the value is a lang map.
 */
export function normalizeFormTitleLabel(raw: unknown): string {
  if (raw == null) return '';
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const map = raw as Record<string, unknown>;
    for (const key of ['DisplayName', 'Name', ...translateLangPreference()]) {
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

/**
 * Best-effort page title from a list/detail row without binding a specific field API.
 * Prefers common label fields; skips empty values and id-only DisplayName fallbacks.
 */
export function pickRowPageTitle(row: Record<string, unknown> | null | undefined): string {
  if (!row || typeof row !== 'object') return '';
  const id = String(row.Id ?? row.id ?? '').trim();
  for (const key of ['DisplayName', 'Name', 'Title', 'NameChar', 'Username']) {
    const label = normalizeFormTitleLabel(row[key]);
    if (!label || (id && label === id)) continue;
    return label;
  }
  return '';
}

/**
 * Fill blank DisplayName from Name/Title/… so M2M picker rows (which often omit
 * SqlCompute DisplayName) still render chrome / nested DisplayName columns.
 */
export function ensureRowDisplayName<T extends Record<string, unknown>>(row: T): T {
  if (!row || typeof row !== 'object') return row;
  if (String(row.DisplayName ?? '').trim()) return row;
  const label = pickRowPageTitle(row);
  if (!label) return row;
  return { ...row, DisplayName: label };
}
