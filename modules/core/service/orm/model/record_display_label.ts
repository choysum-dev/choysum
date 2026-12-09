// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Normalize a candidate record label from an entity / Search row.
 * Accepts plain strings and translate lang maps (`{ zh_CN, en_US, ... }`).
 */
export function normalizeRecordDisplayLabel(raw: unknown): string {
  if (raw == null) return '';
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const map = raw as Record<string, unknown>;
    for (const key of ['zh_CN', 'en_US']) {
      const hit = String(map[key] ?? '').trim();
      if (hit) return hit;
    }
    for (const value of Object.values(map)) {
      const hit = String(value ?? '').trim();
      if (hit) return hit;
    }
    return '';
  }
  return String(raw).trim();
}

/**
 * Pick a human label from a row: skip DisplayName when it is only the id
 * (BaseModel SqlCompute often falls back to Id), then Name / Title / NameChar / Username.
 */
export function pickRecordDisplayLabel(
  row: Record<string, unknown> | null | undefined,
  id: string
): string | null {
  const rid = String(id ?? '').trim();
  if (!row || !rid) return null;
  const candidates = [row.DisplayName, row.Name, row.Title, row.NameChar, row.Username];
  for (const raw of candidates) {
    const label = normalizeRecordDisplayLabel(raw);
    if (!label || label === rid) continue;
    return label;
  }
  return null;
}
