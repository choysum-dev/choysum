// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Turn Role O2M replace arrays into create/update/delete patches so an update
 * writes only child rows whose persisted fields actually changed.
 */

import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { normalizeRefId } from '@/core/service/utils/normalization';
import RoleFieldRule from './role_field_rule';
import RoleMethodAccess from './role_method_access';
import RoleRecordRule from './role_record_rule';
import RoleUiResource from './role_ui_resource';

type ChildRow = Record<string, unknown>;

type ChildPatch = {
  create: ChildRow[];
  update: ChildRow[];
  delete: string[];
};

type ChildCollection = {
  field: 'UiResources' | 'MethodAccesses' | 'RecordRules' | 'FieldRules';
  keys: string[];
  load: (roleId: string) => Promise<ChildRow[]>;
};

function asReplaceRows(value: unknown): ChildRow[] | null {
  if (Array.isArray(value)) return value as ChildRow[];
  if (value && typeof value === 'object' && Array.isArray((value as { replace?: unknown }).replace)) {
    return (value as { replace: ChildRow[] }).replace;
  }
  return null;
}

function rowId(row: ChildRow | undefined): string {
  return normalizeRefId(row?.Id) || '';
}

function canonicalJson(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return '';
    try {
      return canonicalJson(JSON.parse(trimmed));
    } catch {
      return trimmed;
    }
  }
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item)).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function normalizeComparable(key: string, value: unknown): string {
  if (key === 'Allow' || key.startsWith('Perm')) {
    if (value === true || value === 1 || value === 'true' || value === '1') return 'true';
    if (value === false || value === 0 || value === 'false' || value === '0') return 'false';
    return value == null ? '' : String(value);
  }
  if (key === 'Condition') return canonicalJson(value);
  if (key.endsWith('Id')) return normalizeRefId(value) || '';
  if (value == null) return '';
  return String(value);
}

function childRowChanged(stored: ChildRow, incoming: ChildRow, keys: string[]): boolean {
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(incoming, key)) continue;
    if (normalizeComparable(key, stored[key]) !== normalizeComparable(key, incoming[key])) return true;
  }
  return false;
}

/** Diff one stored child collection against an incoming replace array. */
export function diffRoleChildReplace(
  stored: ChildRow[] | null | undefined,
  incoming: ChildRow[] | null | undefined,
  keys: string[],
): ChildPatch | null {
  const storedRows = stored || [];
  const incomingRows = incoming || [];
  const storedById = new Map<string, ChildRow>();
  for (const row of storedRows) {
    const id = rowId(row);
    if (id) storedById.set(id, row);
  }

  const seen = new Set<string>();
  const create: ChildRow[] = [];
  const update: ChildRow[] = [];
  for (const row of incomingRows) {
    const id = rowId(row);
    if (!id) {
      create.push({ ...row });
      continue;
    }
    seen.add(id);
    const current = storedById.get(id);
    if (!current) {
      update.push({ ...row });
      continue;
    }
    if (childRowChanged(current, row, keys)) update.push({ ...row });
  }

  const deleted: string[] = [];
  for (const id of storedById.keys()) {
    if (!seen.has(id)) deleted.push(id);
  }

  if (!create.length && !update.length && !deleted.length) return null;
  return { create, update, delete: deleted };
}

const CHILD_COLLECTIONS: ChildCollection[] = [
  {
    field: 'UiResources',
    keys: ['Allow', 'MetaApplicationId', 'MetaUiResourceId'],
    load: async roleId =>
      ((await RoleUiResource.Search(
        { And: [['RoleId', '=', roleId]] } as any,
        { fields: ['Id', 'Allow', 'MetaApplicationId', 'MetaUiResourceId'], limit: 10000 } as any,
      )) || []) as unknown as ChildRow[],
  },
  {
    field: 'MethodAccesses',
    keys: ['Allow', 'MetaServiceId', 'MetaModelId', 'MetaApplicationId'],
    load: async roleId =>
      ((await RoleMethodAccess.Search(
        { And: [['RoleId', '=', roleId]] } as any,
        { fields: ['Id', 'Allow', 'MetaServiceId', 'MetaModelId', 'MetaApplicationId'], limit: 10000 } as any,
      )) || []) as unknown as ChildRow[],
  },
  {
    field: 'RecordRules',
    keys: [
      'Kind',
      'Condition',
      'PermRead',
      'PermWrite',
      'PermCreate',
      'PermDelete',
      'MetaApplicationId',
      'MetaModelId',
    ],
    load: async roleId =>
      ((await RoleRecordRule.Search(
        { And: [['RoleId', '=', roleId]] } as any,
        {
          fields: [
            'Id',
            'Kind',
            'Condition',
            'PermRead',
            'PermWrite',
            'PermCreate',
            'PermDelete',
            'MetaApplicationId',
            'MetaModelId',
          ],
          limit: 10000,
        } as any,
      )) || []) as unknown as ChildRow[],
  },
  {
    field: 'FieldRules',
    keys: ['Allow', 'Op', 'MetaFieldId', 'MetaApplicationId', 'MetaModelId'],
    load: async roleId =>
      ((await RoleFieldRule.Search(
        { And: [['RoleId', '=', roleId]] } as any,
        { fields: ['Id', 'Allow', 'Op', 'MetaFieldId', 'MetaApplicationId', 'MetaModelId'], limit: 10000 } as any,
      )) || []) as unknown as ChildRow[],
  },
];

/**
 * Replace unchanged O2M arrays on a Role update payload with patches.
 * Unchanged collections are removed so the write leaves those rows alone.
 */
export async function rewriteUnchangedRoleChildren(
  roleId: string,
  values: Record<string, unknown>,
): Promise<void> {
  const pending = CHILD_COLLECTIONS.filter(item => asReplaceRows(values[item.field]));
  if (!roleId || !pending.length) return;

  await withPermissionGraphBypass(async () => {
    for (const item of pending) {
      const incoming = asReplaceRows(values[item.field]);
      if (!incoming) continue;
      const stored = await item.load(roleId);
      const patch = diffRoleChildReplace(stored, incoming, item.keys);
      if (!patch) delete values[item.field];
      else values[item.field] = patch;
    }
  });
}
