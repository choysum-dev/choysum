// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/** Unwrap Form Browse RecordRow `{ key, payload }` / `{ raw }` or a flat field map. */
export function companyRowFields(row: unknown): Record<string, unknown> | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as Record<string, unknown>;
  if (r.payload && typeof r.payload === 'object') return r.payload as Record<string, unknown>;
  if (r.raw && typeof r.raw === 'object') return r.raw as Record<string, unknown>;
  return r;
}

/** True when a Form/List row (RecordRow or flat) matches the Company id. */
export function companyRowMatchesId(row: unknown, id: string): boolean {
  if (!id || !row || typeof row !== 'object') return false;
  const r = row as Record<string, unknown>;
  if (String(r.key || '').trim() === id) return true;
  const fields = companyRowFields(row);
  return !!fields && String(fields.Id || '').trim() === id;
}

/** Resolve the current Company field map from a form store snapshot. */
export function resolveCompanyCurrentRow(opts: {
  recordId?: string | null;
  records?: Record<string, unknown> | null;
  rows?: unknown[] | null;
}): Record<string, unknown> {
  const id = String(opts.recordId || '').trim();
  const records = (opts.records || {}) as Record<string, unknown>;
  if (id && records[id] != null) {
    return companyRowFields(records[id]) || {};
  }
  const rows = (opts.rows || []) as unknown[];
  const matched = id ? rows.find(r => companyRowMatchesId(r, id)) : undefined;
  return companyRowFields(matched) || {};
}

/** Local Activate/Deactivate override; only valid while `recordId` still matches. */
export type CompanyRowOverride = { id: string; fields: Record<string, unknown> };

/** Return override fields when scoped to the current recordId; otherwise null. */
export function companyRowOverrideFields(
  override: CompanyRowOverride | null | undefined,
  recordId: string | null | undefined,
): Record<string, unknown> | null {
  const id = String(recordId || '').trim();
  if (!override || !id || override.id !== id) return null;
  return override.fields;
}

/**
 * Merge form draft fields onto the store row only when the draft Id matches the
 * slot recordId (avoids stale draft A driving CTAs while record B loads).
 */
export function mergeCompanyFormFields(opts: {
  recordId: string;
  fromStore: Record<string, unknown>;
  formData?: Record<string, unknown> | null;
}): Record<string, unknown> {
  const id = String(opts.recordId || '').trim();
  const fromForm = opts.formData && typeof opts.formData === 'object' ? opts.formData : {};
  const formId = String(fromForm.Id || '').trim();
  if (id && formId && formId === id) {
    const merged = { ...opts.fromStore, ...fromForm };
    // Form snapshots can carry IsActive: undefined before the virtual field lands.
    if (fromForm.IsActive === undefined && opts.fromStore.IsActive !== undefined) {
      merged.IsActive = opts.fromStore.IsActive;
    }
    return merged;
  }
  return opts.fromStore;
}

/** Prefer Browse override over silent display reload while the form is editing. */
export function shouldPreferBrowseReloadAfterCompanyAction(viewMode: string | null | undefined): boolean {
  return viewMode === 'edit' || viewMode === 'create';
}

/** Missing IsActive is treated as active so a new company badge stays Enabled. */
export function isCompanyActiveValue(value: unknown): boolean {
  return value !== false;
}

/** Unwrap List selection rows, including `{ record }` wrappers. */
export function unwrapCompanyListRecord(row: unknown): Record<string, unknown> | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as Record<string, unknown>;
  if (r.record && typeof r.record === 'object') return companyRowFields(r.record);
  return companyRowFields(row);
}

/** Ids among the current List selection whose active flag matches `wantActive`. */
export function selectedCompanyIdsForActive(selectedItems: unknown, wantActive: boolean): string[] {
  const rows = Array.isArray(selectedItems) ? selectedItems : [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const rec = unwrapCompanyListRecord(row);
    if (!rec) continue;
    const id = String(rec.Id || (row as { key?: unknown }).key || '').trim();
    if (!id || seen.has(id)) continue;
    if (isCompanyActiveValue(rec.IsActive) !== wantActive) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}
