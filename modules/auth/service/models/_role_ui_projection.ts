// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { normalizeRefId, normalizeRefIdList } from '@/core/service/utils/normalization';
import type { Insertable } from '@/core/service/api/input';
import RoleUiResource from './role_ui_resource';

/**
 * Role rows passed into AccessUiResourceIds hydration.
 * Kept structural: callers pass generic `RowOrProjected` which is not assignable to `Pick<Role, …>`.
 */
export type RoleAccessUiIdsRow = {
  Id?: unknown;
  AccessUiResourceIds?: string[];
};

const hasOwn = (obj: Record<string, unknown>, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

function isAllowTrue(v: unknown): boolean {
  return v !== false;
}

function isAllowResourceScope(row: unknown): boolean {
  const rec = row && typeof row === 'object' ? (row as Record<string, unknown>) : {};
  const uiResourceId = normalizeRefId(rec.MetaUiResourceId);
  const appId = normalizeRefId(rec.MetaApplicationId);
  return isAllowTrue(rec.Allow) && !!uiResourceId && appId == null;
}

function makeAllowResourceEntries(
  ids: string[],
  existingIdByResource?: Map<string, string>,
): Array<Partial<RoleUiResource>> {
  return ids.map(id => {
    const existingId = existingIdByResource?.get(id);
    return {
      ...(existingId ? { Id: existingId } : {}),
      Allow: true,
      MetaApplicationId: null,
      MetaUiResourceId: id,
    };
  });
}

function extractUiResourcesArray(v: unknown): unknown[] | null {
  if (Array.isArray(v)) return v;
  if (v && typeof v === 'object' && Array.isArray((v as { replace?: unknown }).replace)) {
    return (v as { replace: unknown[] }).replace;
  }
  return null;
}

/** Allow/resource-scope ids currently present on UiResources rows. */
function accessIdsFromUiResourceRows(rows: unknown[]): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!isAllowResourceScope(row)) continue;
    const resourceId = normalizeRefId((row as { MetaUiResourceId?: unknown }).MetaUiResourceId);
    if (!resourceId || seen.has(resourceId)) continue;
    seen.add(resourceId);
    ids.push(resourceId);
  }
  return ids;
}

/**
 * The Role form tree writes UiResources. When those rows are on the payload,
 * they are the grant source of truth for AccessUiResourceIds.
 */
function syncAccessIdsFromUiResources(values: Record<string, unknown>): void {
  const incomingUiRows = extractUiResourcesArray(values.UiResources);
  if (!Array.isArray(incomingUiRows)) return;
  values.AccessUiResourceIds = accessIdsFromUiResourceRows(incomingUiRows);
}

async function loadUiResourcesForRole(roleId: string): Promise<Array<Partial<RoleUiResource>>> {
  const rows = await RoleUiResource.Search(
    {
      And: [['RoleId', '=', roleId]],
    },
    { fields: ['Id', 'Allow', 'MetaApplicationId', 'MetaUiResourceId'] }
  );

  return (rows || []).map(row => {
    const rec = row as unknown as Record<string, unknown>;
    return {
      Id: normalizeRefId(rec.Id) ?? undefined,
      Allow: rec.Allow !== false,
      MetaApplicationId: normalizeRefId(rec.MetaApplicationId) ?? null,
      MetaUiResourceId: normalizeRefId(rec.MetaUiResourceId) ?? null,
    };
  });
}

function mergeAccessIntoUiResources(baseRows: Array<Partial<RoleUiResource>>, accessIds: string[]): Array<Partial<RoleUiResource>> {
  const preserved = (baseRows || []).filter(row => !isAllowResourceScope(row));
  // Keep existing grant Ids so an update of the same (role, resource) pair does not insert a duplicate.
  const existingIdByResource = new Map<string, string>();
  for (const row of baseRows || []) {
    if (!isAllowResourceScope(row)) continue;
    const resourceId = normalizeRefId((row as { MetaUiResourceId?: unknown }).MetaUiResourceId);
    const id = normalizeRefId((row as { Id?: unknown }).Id);
    if (!resourceId || !id || existingIdByResource.has(resourceId)) continue;
    existingIdByResource.set(resourceId, id);
  }
  const allowRows = makeAllowResourceEntries(accessIds, existingIdByResource);
  return [...preserved, ...allowRows];
}

/**
 * Rewrite AccessUiResourceIds into UiResources for create payloads.
 */
export async function applyAccessWriteTransformOnCreate(values: Record<string, unknown>): Promise<string[] | null> {
  syncAccessIdsFromUiResources(values);
  if (!hasOwn(values, 'AccessUiResourceIds')) return null;

  const accessIds = normalizeRefIdList(values.AccessUiResourceIds);
  const incomingUiRows = extractUiResourcesArray(values.UiResources);
  const baseRows = Array.isArray(incomingUiRows) ? (incomingUiRows as Array<Partial<RoleUiResource>>) : [];

  values.UiResources = mergeAccessIntoUiResources(baseRows, accessIds);
  delete values.AccessUiResourceIds;
  return accessIds;
}

/**
 * Rewrite AccessUiResourceIds into UiResources for update payloads.
 */
export async function applyAccessWriteTransformOnUpdate(values: Record<string, unknown>, roleId: string): Promise<string[] | null> {
  syncAccessIdsFromUiResources(values);
  if (!hasOwn(values, 'AccessUiResourceIds')) return null;

  const accessIds = normalizeRefIdList(values.AccessUiResourceIds);
  const incomingUiRows = extractUiResourcesArray(values.UiResources);
  const baseRows = Array.isArray(incomingUiRows) ? (incomingUiRows as Array<Partial<RoleUiResource>>) : await loadUiResourcesForRole(roleId);

  values.UiResources = mergeAccessIntoUiResources(baseRows, accessIds);
  delete values.AccessUiResourceIds;
  return accessIds;
}

/**
 * Persist allow/resource UI grants so they stay aligned with AccessUiResourceIds.
 */
export async function syncAllowResourceGrants(roleId: string, accessIds: string[]): Promise<void> {
  const targetIds = normalizeRefIdList(accessIds);
  const targetSet = new Set<string>(targetIds);

  const rows = await loadUiResourcesForRole(roleId);
  const allowRows = rows.filter(row => isAllowResourceScope(row));

  const existingByResource = new Map<string, string>();
  for (const row of allowRows) {
    const id = normalizeRefId(row.Id);
    const resourceId = normalizeRefId(row.MetaUiResourceId);
    if (!id || !resourceId) continue;
    existingByResource.set(resourceId, id);
  }

  const deleteIds = Array.from(existingByResource.entries())
    .filter(([resourceId]) => !targetSet.has(resourceId))
    .map(([, rowId]) => rowId);

  if (deleteIds.length === 1) {
    await RoleUiResource.DeleteById(deleteIds[0]);
  } else if (deleteIds.length > 1) {
    await RoleUiResource.Delete(['Id', 'in', deleteIds]);
  }

  const createRows = targetIds
    .filter(resourceId => !existingByResource.has(resourceId))
    .map(resourceId => ({
      RoleId: { Id: roleId },
      Allow: true,
      MetaApplicationId: null,
      MetaUiResourceId: resourceId,
    }));

  if (createRows.length) {
    await RoleUiResource.CreateMany(createRows as Array<Partial<Insertable<RoleUiResource>>>);
  }
}

async function buildAccessMap(roleIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!roleIds.length) return out;

  const rows = await RoleUiResource.Search(
    {
      And: [['RoleId', 'in', roleIds]],
    },
    { fields: ['RoleId', 'Allow', 'MetaApplicationId', 'MetaUiResourceId'], limit: Math.max(1000, roleIds.length * 200) }
  );

  const map = new Map<string, Set<string>>();
  for (const row of rows || []) {
    const rec = row as unknown as Record<string, unknown>;
    const roleId = normalizeRefId(rec.RoleId);
    if (!roleId) continue;
    if (!isAllowResourceScope(row)) continue;
    const resourceId = normalizeRefId(rec.MetaUiResourceId);
    if (!resourceId) continue;
    if (!map.has(roleId)) map.set(roleId, new Set<string>());
    map.get(roleId)!.add(resourceId);
  }

  for (const roleId of roleIds) {
    out.set(roleId, Array.from(map.get(roleId) || []));
  }
  return out;
}

/**
 * Hydrate AccessUiResourceIds onto result rows when callers request the field.
 */
export async function hydrateAccessUiResourceIds(records: RoleAccessUiIdsRow[]): Promise<void> {
  if (!Array.isArray(records) || records.length === 0) return;
  const roleIds = Array.from(
    new Set(
      records
        .map(row => normalizeRefId(row?.Id))
        .filter(Boolean)
        .map(String)
    )
  );
  if (!roleIds.length) return;

  const accessMap = await buildAccessMap(roleIds);
  for (const row of records) {
    const roleId = normalizeRefId(row?.Id);
    if (!roleId) continue;
    row.AccessUiResourceIds = accessMap.get(roleId) || [];
  }
}

/**
 * Check whether a field selection asks for AccessUiResourceIds.
 */
export function wantsAccessField(selection: unknown): boolean {
  if (selection == null) return false;
  if (typeof selection === 'string') return selection === 'AccessUiResourceIds';
  if (Array.isArray(selection)) return selection.some(it => wantsAccessField(it));
  if (typeof selection === 'object' && Array.isArray((selection as { fields?: unknown }).fields)) {
    return wantsAccessField((selection as { fields: unknown }).fields);
  }
  return false;
}
