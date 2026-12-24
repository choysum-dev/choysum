// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { ModelMetadata } from '../../metadata';
import { dial as defaultDial } from '../../model/model_pool';
import { asObjectRecord } from '../../../../utils/object';
import type { ObjectRecord } from '../../../../utils/types';

/** One-hop ManyToOneId/ManyToManyIds nested selection to expand via dial after the host Search/Browse. */
export type IdExpandEntry = {
  root: string;
  targetModel: string;
  leaves: string[];
  /** ManyToOneId = scalar FK; ManyToManyIds = id list column. */
  cardinality: 'one' | 'many';
};

export type IdExpandPlan = IdExpandEntry[];

type SearchableService = {
  Search: (condition: unknown, options?: unknown) => Promise<unknown>;
  BrowseMany?: (ids: string[], fields?: unknown) => Promise<unknown>;
};

export type IdExpandDial = (fullModelName: string) => SearchableService | null | undefined;

/** Max ids per dial Search `in` clause. */
export const ID_SELECTION_EXPAND_IN_CHUNK = 200;

function resolveIdTargetModel(fieldMeta: { relation?: unknown } | undefined): string {
  const relation = asObjectRecord(fieldMeta?.relation);
  const target = relation?.targetModel;
  if (typeof target !== 'string') return '';
  const trimmed = target.trim();
  if (!trimmed || !trimmed.includes('.')) return '';
  return trimmed;
}

function idCardinality(fieldType: string | undefined): 'one' | 'many' | undefined {
  if (fieldType === 'ManyToOneId') return 'one';
  if (fieldType === 'ManyToManyIds') return 'many';
  return undefined;
}

function mergeLeaves(existing: string[] | undefined, subFields: unknown[]): string[] {
  const leaves: string[] = [];
  const seen = new Set<string>();
  const push = (name: string) => {
    if (!name || seen.has(name)) return;
    seen.add(name);
    leaves.push(name);
  };
  push('Id');
  for (const leaf of existing || []) {
    push(String(leaf || '').trim());
  }
  for (const field of subFields) {
    if (typeof field !== 'string') continue;
    push(field.trim());
  }
  return leaves;
}

/**
 * Peels ManyToOneId / ManyToManyIds nested FieldSelection objects out of Search `fields`.
 * Keeps the FK root as a scalar/list column so the host query returns ids for dial expand.
 * True ManyToOne / O2M / M2M nested selections are left unchanged for SQL relation load.
 */
export function peelManyToOneIdNestedSelection(
  meta: ModelMetadata,
  fields: unknown[]
): { fields: unknown[]; plan: IdExpandPlan } {
  if (!Array.isArray(fields) || fields.length === 0) {
    return { fields: Array.isArray(fields) ? fields : [], plan: [] };
  }

  const planByRoot = new Map<string, IdExpandEntry>();
  const cleaned: unknown[] = [];
  const scalarRoots = new Set<string>();

  for (const field of fields) {
    if (typeof field === 'string') {
      const name = field.trim();
      // Dedupe when the same root also appears as a peeled Id nested selection.
      if (name && !scalarRoots.has(name)) {
        cleaned.push(name);
        scalarRoots.add(name);
      }
      continue;
    }

    const record = asObjectRecord(field);
    const keys = record ? Object.keys(record) : [];
    if (!record || keys.length !== 1) {
      cleaned.push(field);
      continue;
    }

    const root = String(keys[0] || '').trim();
    if (!root) {
      cleaned.push(field);
      continue;
    }

    const fieldMeta = meta.fields?.get(root) as { type?: string; relation?: unknown } | undefined;
    const cardinality = idCardinality(fieldMeta?.type);
    if (!cardinality) {
      cleaned.push(field);
      continue;
    }

    const targetModel = resolveIdTargetModel(fieldMeta);
    if (!targetModel) {
      cleaned.push(field);
      continue;
    }

    const rawSub = record[root];
    const subFields = Array.isArray(rawSub) ? rawSub : [];
    const existing = planByRoot.get(root);
    const leaves = mergeLeaves(existing?.leaves, subFields);
    planByRoot.set(root, { root, targetModel, leaves, cardinality });

    if (!scalarRoots.has(root)) {
      cleaned.push(root);
      scalarRoots.add(root);
    }
  }

  return { fields: cleaned, plan: Array.from(planByRoot.values()) };
}

function pushUniqueId(ids: string[], seen: Set<string>, raw: unknown) {
  const id = String(raw ?? '').trim();
  if (!id || seen.has(id)) return;
  seen.add(id);
  ids.push(id);
}

function collectOneIds(records: ObjectRecord[], root: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const rec of records) {
    if (!rec) continue;
    const value = rec[root];
    if (typeof value === 'string') {
      pushUniqueId(ids, seen, value);
      continue;
    }
    const nested = asObjectRecord(value);
    if (nested) pushUniqueId(ids, seen, nested.Id);
  }
  return ids;
}

/** Collect bare string ids from ManyToManyIds lists; object entries are already expanded. */
function collectManyIds(records: ObjectRecord[], root: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const rec of records) {
    if (!rec) continue;
    const value = rec[root];
    if (!Array.isArray(value)) continue;
    for (const entry of value) {
      if (typeof entry === 'string') {
        pushUniqueId(ids, seen, entry);
        continue;
      }
      // Object without a displayable label still needs a dial fill.
      const nested = asObjectRecord(entry);
      if (!nested) continue;
      const label = String(nested.DisplayName ?? nested.Name ?? nested.Title ?? nested.Code ?? '').trim();
      if (label) continue;
      pushUniqueId(ids, seen, nested.Id);
    }
  }
  return ids;
}

function oneAlreadyNested(records: ObjectRecord[], root: string): boolean {
  for (const rec of records) {
    if (asObjectRecord(rec?.[root])) return true;
  }
  return false;
}

function entryHasLabel(entry: unknown): boolean {
  const nested = asObjectRecord(entry);
  if (!nested) return false;
  return Boolean(String(nested.DisplayName ?? nested.Name ?? nested.Title ?? nested.Code ?? '').trim());
}

/**
 * Rewrites scalar ManyToOneId / ManyToManyIds values into nested maps/lists using dial Search.
 * Soft-fails per target (keeps scalars) when dial or Search fails.
 */
export async function expandManyToOneIdSelection(
  records: ObjectRecord[],
  plan: IdExpandPlan,
  dialFn: IdExpandDial = defaultDial as IdExpandDial
): Promise<void> {
  if (!Array.isArray(records) || records.length === 0 || !Array.isArray(plan) || plan.length === 0) {
    return;
  }

  for (const entry of plan) {
    const root = String(entry?.root || '').trim();
    const targetModel = String(entry?.targetModel || '').trim();
    const cardinality = entry?.cardinality === 'many' ? 'many' : 'one';
    if (!root || !targetModel) continue;
    if (cardinality === 'one' && oneAlreadyNested(records, root)) continue;

    const ids = cardinality === 'many' ? collectManyIds(records, root) : collectOneIds(records, root);
    if (ids.length === 0) continue;

    const leaves = mergeLeaves(undefined, entry.leaves || []);
    const byId = new Map<string, ObjectRecord>();

    const ingestRows = (rows: unknown) => {
      if (!Array.isArray(rows)) return;
      for (const row of rows) {
        const rec = asObjectRecord(row);
        if (!rec) continue;
        const id = String(rec.Id ?? '').trim();
        if (!id) continue;
        byId.set(id, rec);
      }
    };

    try {
      const svc = dialFn(targetModel);
      if (!svc || typeof svc.Search !== 'function') continue;

      for (let i = 0; i < ids.length; i += ID_SELECTION_EXPAND_IN_CHUNK) {
        const chunk = ids.slice(i, i + ID_SELECTION_EXPAND_IN_CHUNK);
        try {
          ingestRows(await svc.Search(['Id', 'in', chunk], { fields: leaves }));
        } catch {
          // Keep earlier chunks; this chunk stays scalar on the host rows.
        }
      }

      // Search can omit rows that Browse still allows (for example system users).
      const missing = ids.filter(id => !byId.has(id));
      if (missing.length > 0 && typeof svc.BrowseMany === 'function') {
        for (let i = 0; i < missing.length; i += ID_SELECTION_EXPAND_IN_CHUNK) {
          const chunk = missing.slice(i, i + ID_SELECTION_EXPAND_IN_CHUNK);
          try {
            ingestRows(await svc.BrowseMany(chunk, leaves));
          } catch {
            // Keep Search hits; unresolved ids stay scalar.
          }
        }
      }
    } catch {
      continue;
    }

    if (byId.size === 0) continue;

    for (const rec of records) {
      if (!rec) continue;
      if (cardinality === 'many') {
        const current = rec[root];
        if (!Array.isArray(current)) continue;
        rec[root] = current.map(entry => {
          if (typeof entry === 'string') {
            const id = entry.trim();
            return (id && byId.get(id)) || entry;
          }
          if (entryHasLabel(entry)) return entry;
          const nested = asObjectRecord(entry);
          const id = String(nested?.Id ?? '').trim();
          return (id && byId.get(id)) || entry;
        });
        continue;
      }

      const current = rec[root];
      if (typeof current !== 'string') continue;
      const id = current.trim();
      if (!id) continue;
      const nested = byId.get(id);
      if (nested) {
        rec[root] = nested;
      }
    }
  }
}
