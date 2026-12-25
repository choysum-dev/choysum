// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Map Role.SaveAuthz incomplete payloads onto the Role form confirmation dialog.
 * Completeness analysis and grant writes stay on the server.
 */

export type RoleAuthzSaveAnalysis = {
  missingUi: Array<{ resourceId: string; name: string; type: string }>;
  missingMethods: Array<{ requireKey: string }>;
  methodConflicts: Array<{ requireKey: string }>;
};

export type SaveRoleAuthzClientResp = {
  Status?: string;
  Role?: Record<string, unknown>;
  MissingUi?: Array<{ ResourceId?: string; Name?: string; Type?: string }>;
  MissingMethods?: Array<{ RequireKey?: string }>;
  MethodConflicts?: Array<{ RequireKey?: string }>;
};

/** Convert a SaveAuthz incomplete response into dialog lists. */
export function analysisFromSaveAuthzResp(resp: SaveRoleAuthzClientResp | null | undefined): RoleAuthzSaveAnalysis {
  return {
    missingUi: (resp?.MissingUi || []).map(item => ({
      resourceId: String(item?.ResourceId || '').trim(),
      name: String(item?.Name || item?.ResourceId || '').trim(),
      type: String(item?.Type || '').trim(),
    })),
    missingMethods: (resp?.MissingMethods || []).map(item => ({
      requireKey: String(item?.RequireKey || '').trim(),
    })),
    methodConflicts: (resp?.MethodConflicts || []).map(item => ({
      requireKey: String(item?.RequireKey || '').trim(),
    })),
  };
}

export function analysisNeedsWizard(analysis: RoleAuthzSaveAnalysis): boolean {
  return analysis.missingUi.length > 0 || analysis.missingMethods.length > 0 || analysis.methodConflicts.length > 0;
}

export type MissingUiResourceType = 'MENU' | 'ROUTE' | 'ACTION' | '';

export type MissingUiGroup = {
  type: MissingUiResourceType;
  items: RoleAuthzSaveAnalysis['missingUi'];
};

const MISSING_UI_TYPE_ORDER: MissingUiResourceType[] = ['MENU', 'ROUTE', 'ACTION', ''];

function missingUiResourceType(value: string): MissingUiResourceType {
  const type = String(value || '')
    .trim()
    .toUpperCase();
  if (type === 'MENU' || type === 'ROUTE' || type === 'ACTION') return type;
  return '';
}

/** Group missing menus, routes, and actions so the save dialog can name each kind. */
export function groupMissingUiByType(items: RoleAuthzSaveAnalysis['missingUi'] | null | undefined): MissingUiGroup[] {
  const buckets = new Map<MissingUiResourceType, RoleAuthzSaveAnalysis['missingUi']>();
  for (const item of items || []) {
    const type = missingUiResourceType(item?.type);
    const list = buckets.get(type) || [];
    list.push(item);
    buckets.set(type, list);
  }
  return MISSING_UI_TYPE_ORDER.filter(type => (buckets.get(type) || []).length > 0).map(type => ({
    type,
    items: buckets.get(type) || [],
  }));
}

const SAVE_AUTHZ_VALUE_KEYS = [
  'Name',
  'Code',
  'Description',
  'IsActive',
  'IsBuiltIn',
  'AccessUiResourceIds',
  'UiResources',
  'MethodAccesses',
  'RecordRules',
  'FieldRules',
  'Users',
  'UserGrants',
  'InheritedRoles',
] as const;

function refId(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object') return String((value as { Id?: unknown }).Id ?? '').trim();
  return '';
}

/** Allow/resource-scope ids currently granted on the form UiResources tree. */
function accessIdsFromUiResources(rows: unknown): string[] {
  if (!Array.isArray(rows)) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as Record<string, unknown>;
    if (rec.Allow === false) continue;
    const resourceId = refId(rec.MetaUiResourceId);
    const applicationId = refId(rec.MetaApplicationId);
    if (!resourceId || applicationId || seen.has(resourceId)) continue;
    seen.add(resourceId);
    ids.push(resourceId);
  }
  return ids;
}

/** Pick Role write fields from the form draft for SaveAuthz.Values. */
export function roleSaveAuthzValues(draft: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const src = draft && typeof draft === 'object' ? draft : {};
  const values: Record<string, unknown> = {};
  for (const key of SAVE_AUTHZ_VALUE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(src, key)) values[key] = src[key];
  }
  // The UI tree edits UiResources; keep the AccessUiResourceIds projection aligned.
  if (Object.prototype.hasOwnProperty.call(values, 'UiResources')) {
    values.AccessUiResourceIds = accessIdsFromUiResources(values.UiResources);
  }
  return values;
}
