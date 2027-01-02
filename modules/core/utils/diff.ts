// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import microdiff from 'microdiff';
import equal from 'fast-deep-equal';
import { isDecimalLike, decimalEqual } from './decimal';
import { asObjectRecord, hasOwnKey } from './object';
import type { ObjectRecord } from './types';
import type BaseModel from '../service/orm/model/model';
import type { RelationPatch } from '../service/orm/repository/types';

type Plain = ObjectRecord;

type DiffChange = {
  path: Array<string | number>;
  value?: unknown;
};

export type RelationType = 'OneToMany' | 'ManyToMany' | 'ManyToOne';
export type FieldsMeta = Record<
  string,
  { relation?: RelationType; type?: string; resolvedColumnType?: string; isReadonly?: boolean }
>;

/** Properties / jsonobject columns are whole-map replace on write (not nested patches). */
function isWholeMapReplaceFieldMeta(fm: { type?: string; resolvedColumnType?: string } | undefined): boolean {
  if (!fm) return false;
  const t = String(fm.type || '').toLowerCase();
  const r = String(fm.resolvedColumnType || '').toLowerCase();
  return t === 'properties' || r === 'properties' || t === 'jsonobject' || r === 'jsonobject';
}

function mergePlainMaps(original: unknown, current: unknown): Plain | unknown {
  if (current === null || current === undefined) return current;
  // jsonobject may store a JSON array (e.g. PropertyDefinition.Definition).
  // Spreading arrays into a plain object yields {0:…,1:…} and breaks BE Array.isArray checks.
  if (Array.isArray(current) || Array.isArray(original)) return current;
  const oMap = asObjectRecord(original);
  const cMap = asObjectRecord(current);
  if (oMap && cMap) return { ...oMap, ...cMap };
  return current;
}

/** Keys of a {@link RelationPatch} object payload. */
export type RelationPatchKind = keyof RelationPatch<BaseModel>;

const toId = (x: unknown): unknown => {
  const record = asObjectRecord(x);
  return record ? (record.Id ?? null) : (x ?? null);
};

const NESTED_M2O_SKIP_KEYS = new Set([
  'Id',
  'DisplayName',
  'CreatedAt',
  'UpdatedAt',
  'CreatedBy',
  'UpdatedBy',
  'DeletedAt',
  'DeletedBy',
  '__cid',
  '__rowKey',
  '__choysum_plain',
]);

/** True when a ManyToOne / ManyToOneId draft carries writable nested fields besides Id. */
function hasNestedRelationFields(value: unknown): boolean {
  const record = asObjectRecord(value);
  if (!record) return false;
  return Object.keys(record).some(key => !NESTED_M2O_SKIP_KEYS.has(key));
}

function nestedRelationPayload(value: unknown): unknown {
  if (value == null) return null;
  if (!hasNestedRelationFields(value)) return toId(value) ?? null;
  return value;
}

function nestedRelationChanged(original: unknown, current: unknown): boolean {
  if (!hasNestedRelationFields(current) && !hasNestedRelationFields(original)) {
    return toId(original) !== toId(current);
  }
  return !equal(original ?? null, current ?? null);
}

// Extracts an ID list from string values or { Id } objects.
function toIdList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map(it => {
      if (it == null) return null;
      if (typeof it === 'string') return it;
      const record = asObjectRecord(it);
      if (record) return record.Id ?? null;
      return null;
    })
    .filter((x): x is string => !!x)
    .map(String);
}

function toArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

const isArrayPath = (p: (string | number)[]) => p.some(x => typeof x === 'number');
/** Client / transport keys that must never enter a relation write patch. */
const CLIENT_ONLY_KEYS = new Set(['__cid', '__rowKey', '__choysum_plain']);
/** Display-only keys form widgets keep on lean M2M link rows. */
const M2M_DISPLAY_ONLY_KEYS = new Set(['DisplayName', 'display_name']);

const stripClientKeys = (o: unknown): unknown => {
  const record = asObjectRecord(o);
  if (!record) return o;
  const out: Plain = {};
  for (const [k, v] of Object.entries(record)) {
    if (CLIENT_ONLY_KEYS.has(k)) continue;
    out[k] = v;
  }
  return out;
};

/**
 * M2M form rows are often lean (Id + DisplayName) or ClientModel plains with
 * schema keys filled as null, while the loaded original had full target columns.
 * Null / omitted keys mean "unchanged link", not "set field to null".
 * Only non-null fields present on the current row participate in the update patch.
 */
function objectPatchM2mLink(orig: Plain, curr: Plain): Plain {
  const patch: Plain = {};
  for (const k of Object.keys(curr ?? {})) {
    if (k === 'Id' || CLIENT_ONLY_KEYS.has(k) || M2M_DISPLAY_ONLY_KEYS.has(k)) continue;
    const oa = (orig ?? {})[k];
    const ob = (curr ?? {})[k];
    // Sparse / plain ClientModel rows fill unused columns with null — ignore those.
    if (ob === null || ob === undefined) continue;
    if (isDecimalCandidate(oa) || isDecimalCandidate(ob)) {
      if (!decimalEqual(oa, ob)) patch[k] = ob;
      continue;
    }
    if (!equal(oa, ob)) patch[k] = ob;
  }
  return patch;
}

// NEW: Detects values that may participate in Decimal-aware comparisons.
function isDecimalCandidate(v: unknown): boolean {
  const record = asObjectRecord(v);
  return isDecimalLike(v) || (record ? hasOwnKey(record, '$bigdecimal') : false);
}

/* ------------------------------------------------
 * Builds a single-record field patch while ignoring arrays, Id, and client temp keys.
 * - Compare top-level Decimal values first to avoid microdiff blind spots.
 * ------------------------------------------------ */
function objectPatch(orig: Plain, curr: Plain): Plain {
  const patch: Plain = {};
  const handledTopKeys = new Set<string>();

  // Compare top-level Decimal values first.
  const allTopKeys = new Set<string>([...Object.keys(orig ?? {}), ...Object.keys(curr ?? {})]);
  for (const k of allTopKeys) {
    if (k === 'Id' || k === '__cid' || k === '__rowKey') continue;
    const oa = (orig ?? {})[k];
    const ob = (curr ?? {})[k];

    // Only enter this branch when at least one side looks Decimal-like.
    if (isDecimalCandidate(oa) || isDecimalCandidate(ob)) {
      if (!decimalEqual(oa, ob)) {
        patch[k] = ob !== undefined ? ob : null;
      }
      handledTopKeys.add(k);
    }
  }

  // Let microdiff handle the remaining fields after excluding processed top-level keys.
  const changes = microdiff(orig ?? {}, curr ?? {}) as DiffChange[];
  for (const c of changes) {
    if (isArrayPath(c.path)) continue;

    const topKey = String(c.path[0]);
    if (handledTopKeys.has(topKey)) continue; // Already handled by the Decimal branch.

    // Collapse Decimal internals back to the top-level field and take the current value as a fallback.
    if (c.path.length > 1) {
      const oa = (orig ?? {})[topKey];
      const ob = (curr ?? {})[topKey];
      if (isDecimalLike(oa) || isDecimalLike(ob)) {
        patch[topKey] = ob !== undefined ? ob : null;
        handledTopKeys.add(topKey);
        continue;
      }
    }

    if (c.path.length === 1 && (topKey === 'Id' || topKey === '__cid' || topKey === '__rowKey')) continue;

    let target: Plain = patch;
    for (let i = 0; i < c.path.length - 1; i++) {
      const key = String(c.path[i]);
      target[key] = asObjectRecord(target[key]) ?? {};
      target = target[key] as Plain;
    }
    const leaf = String(c.path[c.path.length - 1]);
    target[leaf] = 'value' in c ? (c.value !== undefined ? c.value : null) : null;
  }
  return patch;
}

/* ------------------------------------------------
 * Normalizes child ManyToOne fields so only Id is kept and unchanged values are removed.
 * ------------------------------------------------ */
function normalizePatchForRelationUpdate(a: Plain, b: Plain, patch: Plain): Plain {
  const out: Plain = { ...patch };
  for (const key of Object.keys(out)) {
    const v = out[key];
    const cur = b?.[key];
    const looksLikeM2O =
      (asObjectRecord(v) ? hasOwnKey(asObjectRecord(v) as ObjectRecord, 'Id') : false) ||
      (asObjectRecord(cur) ? hasOwnKey(asObjectRecord(cur) as ObjectRecord, 'Id') : false);

    if (looksLikeM2O) {
      const newId = toId(cur ?? v);
      const oldId = toId(a?.[key]);
      if (oldId === newId) {
        delete out[key];
      } else {
        out[key] = newId ?? null;
      }
    }
  }
  return out;
}

/* ------------------------------------------------
 * Computes diffs for relation arrays.
 * kind: 'o2m' | 'm2m'
 * Output: RelationPatch (create/delete/update)
 * ------------------------------------------------ */
function diffArrayRelation(kind: 'o2m' | 'm2m', origArr: unknown[] = [], currArr: unknown[] = []): RelationPatch<BaseModel> | undefined {
  // Key maps by string Id so numeric `1` and string `'1'` compare as the same link.
  // Duplicate link ids (same key): keep the first entry instead of silently overwriting.
  const oById = new Map<string, unknown>();
  for (const it of origArr) {
    const id = toId(it);
    if (id == null) continue;
    const key = String(id);
    if (oById.has(key)) continue;
    oById.set(key, it);
  }
  const cById = new Map<string, unknown>();
  for (const it of currArr) {
    const id = toId(it);
    if (id == null) continue;
    const key = String(id);
    if (cById.has(key)) continue;
    cById.set(key, it);
  }

  // create: rows without Id.
  const createNoId = currArr
    .filter(it => toId(it) == null)
    .map(stripClientKeys)
    .map(asObjectRecord)
    .filter((item): item is ObjectRecord => Boolean(item));

  // delete: rows that existed before but are now missing.
  const oIds = new Set(oById.keys());
  const cIds = new Set(cById.keys());
  const del = [...oIds].filter(x => !cIds.has(x)).map(Id => ({ Id }));

  // m2m additions are represented as Id-only links.
  const addIdsAsCreate: ObjectRecord[] = kind === 'm2m' ? [...cIds].filter(x => !oIds.has(x)).map(Id => ({ Id })) : [];

  // update: same Id, different content.
  const update: ObjectRecord[] = [];
  for (const id of cById.keys()) {
    if (!oById.has(id)) continue;
    // Plain string/number RelationItems must become { Id } objects before spread/equal/patch.
    const a = { ...(asObjectRecord(oById.get(id)) ?? { Id: id }), Id: id } as Plain;
    const b = { ...(asObjectRecord(cById.get(id)) ?? { Id: id }), Id: id } as Plain;
    if (equal(a, b)) continue;
    // M2M: lean link rows must not null-clear omitted target columns (IsActive, audit, …).
    const rawPatch = kind === 'm2m' ? objectPatchM2mLink(a, b) : objectPatch(a, b);
    const patch = normalizePatchForRelationUpdate(a, b, rawPatch);
    if (Object.keys(patch).length) {
      const sanitized = asObjectRecord(stripClientKeys(patch)) ?? {};
      // RelationPatch.update requires string Id (map key wins over any diffed Id).
      update.push({ ...sanitized, Id: id });
    }
  }

  const ops: RelationPatch<BaseModel> = {};
  const create = [...createNoId, ...addIdsAsCreate];
  if (create.length) ops.create = create as RelationPatch<BaseModel>['create'];
  if (del.length) ops.delete = del;
  if (update.length) ops.update = update as RelationPatch<BaseModel>['update'];

  return Object.keys(ops).length ? ops : undefined;
}

/* ------------------------------------------------
 * Diffs ordinary non-relation fields.
 * - Compare top-level Decimal values first to avoid microdiff blind spots.
 * ------------------------------------------------ */
function diffNormalFields(
  original: Plain,
  current: Plain,
  relationKeys: Set<string>,
  fieldsMeta?: FieldsMeta,
): Plain {
  const out: Plain = {};
  const handledTopKeys = new Set<string>();

  // Compare top-level Decimal values first.
  const allTopKeys = new Set<string>([...Object.keys(original ?? {}), ...Object.keys(current ?? {})]);
  for (const k of allTopKeys) {
    if (relationKeys.has(k)) continue;
    if (k === 'Id' || k === '__cid' || k === '__rowKey') continue;

    const oa = (original ?? {})[k];
    const ob = (current ?? {})[k];

    if (isDecimalCandidate(oa) || isDecimalCandidate(ob)) {
      if (!decimalEqual(oa, ob)) {
        out[k] = ob !== undefined ? ob : null;
      }
      handledTopKeys.add(k);
    }
  }

  // Use microdiff for the rest after excluding processed top-level keys.
  const changes = microdiff(original ?? {}, current ?? {}) as DiffChange[];
  for (const c of changes) {
    const topKey = String(c.path[0]);
    if (relationKeys.has(topKey)) continue;
    if (isArrayPath(c.path)) continue;
    if (handledTopKeys.has(topKey)) continue;

    // Collapse Decimal internals back to the top-level field as a fallback.
    if (c.path.length > 1) {
      const oa = (original ?? {})[topKey];
      const ob = (current ?? {})[topKey];
      if (isDecimalLike(oa) || isDecimalLike(ob)) {
        out[topKey] = ob !== undefined ? ob : null;
        handledTopKeys.add(topKey);
        continue;
      }
      // properties / jsonobject (and any plain map column): never emit nested partial
      // maps — BE treats these as whole-column replace. Without this, a single dirty
      // key (e.g. Properties.qty_hint) wipes sibling keys on the server.
      const oMap = asObjectRecord(oa);
      const cMap = asObjectRecord(ob);
      if (oMap && cMap && !Array.isArray(oa) && !Array.isArray(ob)) {
        const looksM2O = (m: Plain) =>
          typeof m.Id === 'string' &&
          (Object.prototype.hasOwnProperty.call(m, 'DisplayName') ||
            Object.prototype.hasOwnProperty.call(m, 'display_name'));
        if (
          isWholeMapReplaceFieldMeta(fieldsMeta?.[topKey]) ||
          (!looksM2O(oMap) && !looksM2O(cMap))
        ) {
          out[topKey] = { ...oMap, ...cMap };
          handledTopKeys.add(topKey);
          continue;
        }
      }
    }

    if (c.path.length === 1 && (topKey === 'Id' || topKey === '__cid' || topKey === '__rowKey')) continue;

    let target: Plain = out;
    for (let i = 0; i < c.path.length - 1; i++) {
      const key = String(c.path[i]);
      target[key] = asObjectRecord(target[key]) ?? {};
      target = target[key] as Plain;
    }
    const leaf = String(c.path[c.path.length - 1]);
    target[leaf] = 'value' in c ? (c.value !== undefined ? c.value : null) : null;
  }

  return out;
}

/* ------------------------------------------------
 * Builds the update payload.
 * ------------------------------------------------ */
export function buildUpdatePayload(original: Plain, current: Plain, fieldsMeta?: FieldsMeta): Plain {
  const payload: Plain = {};
  const allKeys = new Set<string>([...Object.keys(original ?? {}), ...Object.keys(current ?? {})]);

  const processed = new Map<string, RelationType | 'ManyToManyIds'>();
  /** Select-only / deny-write / declarative readonly — client compute may dirty these. */
  const readonlyKeys = new Set<string>();

  // 1) Relation fields explicitly declared in metadata.
  for (const key of allKeys) {
    const fm = fieldsMeta?.[key];
    if (fm?.isReadonly === true) {
      readonlyKeys.add(key);
      continue;
    }
    const rel = fm?.relation as RelationType | undefined;

    // ManyToManyIds: send ID lists and compare them after dedupe and sorting.
    if (fm?.type === 'ManyToManyIds') {
      const origIds = toIdList(original?.[key]);
      const currIds = toIdList(current?.[key]);
      const same = origIds.length === currIds.length && origIds.every(id => currIds.includes(id));
      if (!same) payload[key] = currIds;
      processed.set(key, 'ManyToManyIds');
      continue;
    }

    // ManyToOneId: web fieldsMetadata often has type only (no relation: 'ManyToOne').
    // Nested drafts (Id plus writable fields) must stay on the patch so ORM can update the target.
    if (fm?.type === 'ManyToOneId' || rel === 'ManyToOne') {
      if (nestedRelationChanged(original?.[key], current?.[key])) {
        payload[key] = nestedRelationPayload(current?.[key]);
      }
      processed.set(key, 'ManyToOne');
      continue;
    }

    // ManyToMany / OneToMany: codegen web meta is often `{ type }` without `relation`.
    // Mis-diffing M2M as O2M drops Id-only link adds (no create/delete patch).
    const arrayRel: RelationType | undefined =
      fm?.type === 'ManyToMany' || rel === 'ManyToMany'
        ? 'ManyToMany'
        : fm?.type === 'OneToMany' || rel === 'OneToMany'
          ? 'OneToMany'
          : undefined;
    if (arrayRel === 'OneToMany' || arrayRel === 'ManyToMany') {
      const ops = diffArrayRelation(
        arrayRel === 'OneToMany' ? 'o2m' : 'm2m',
        toArray(original?.[key]),
        toArray(current?.[key]),
      );
      if (ops) payload[key] = ops;
      processed.set(key, arrayRel);
      continue;
    }

    if (!rel) continue;
  }

  // 2) Infer undeclared relation-like keys.
  for (const key of allKeys) {
    if (processed.has(key) || readonlyKeys.has(key)) continue;
    if (fieldsMeta?.[key]?.relation) continue;
    // jsonobject / properties may hold JSON arrays; never treat them as o2m.
    if (isWholeMapReplaceFieldMeta(fieldsMeta?.[key])) continue;

    const oVal = original?.[key];
    const cVal = current?.[key];

    if (Array.isArray(oVal) || Array.isArray(cVal)) {
      const ops = diffArrayRelation('o2m', toArray(oVal), toArray(cVal));
      if (ops) payload[key] = ops;
      processed.set(key, 'OneToMany');
      continue;
    }

    const looksLikeM2O = (!!oVal && typeof oVal === 'object' && 'Id' in oVal) || (!!cVal && typeof cVal === 'object' && 'Id' in cVal);
    if (looksLikeM2O) {
      if (nestedRelationChanged(oVal, cVal)) payload[key] = nestedRelationPayload(cVal);
      processed.set(key, 'ManyToOne');
      continue;
    }
  }

  // 3) Properties / jsonobject: whole-column replace (BE validatePropertiesWrite).
  // Nested microdiff would send `{ qty_hint: 30 }` only; the server then drops every
  // other writable key. Always send original ∪ current so keys missing from a
  // truncated draft are not wiped. Explicit nulls in current still win.
  const wholeMapKeys = new Set<string>();
  for (const key of allKeys) {
    if (processed.has(key) || readonlyKeys.has(key)) continue;
    if (!isWholeMapReplaceFieldMeta(fieldsMeta?.[key])) continue;
    wholeMapKeys.add(key);
    const oVal = original?.[key];
    const cVal = current?.[key];
    if (equal(oVal ?? null, cVal ?? null)) continue;
    if (cVal === undefined || cVal === null) {
      payload[key] = null;
      continue;
    }
    payload[key] = mergePlainMaps(oVal, cVal);
  }

  // 4) Ordinary fields (nested object diffs under properties/jsonobject also collapse).
  const relationKeys = new Set<string>([...processed.keys(), ...wholeMapKeys, ...readonlyKeys]);
  Object.assign(payload, diffNormalFields(original, current, relationKeys, fieldsMeta));

  // 5) Safety net: if a whole-map field still looks like a nested partial patch, re-merge.
  for (const key of allKeys) {
    if (!isWholeMapReplaceFieldMeta(fieldsMeta?.[key])) continue;
    if (!Object.prototype.hasOwnProperty.call(payload, key)) continue;
    const patchVal = payload[key];
    if (patchVal === null) continue;
    const cVal = current?.[key];
    if (cVal === null || cVal === undefined) continue;
    payload[key] = mergePlainMaps(original?.[key], cVal);
  }

  return payload;
}

/* =========================================================
 * Semantic diff support for onchange path collection.
 * ========================================================= */

export function normalizeForDiff(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'bigint') return `__bigint:${value.toString()}`;
    return value;
  }
  if (value instanceof Date) {
    return isNaN(value.getTime()) ? '__date:invalid' : `__date:${value.toISOString()}`;
  }
  const valueRecord = asObjectRecord(value);
  if (valueRecord?.sd && valueRecord?.decimalPlaces && typeof valueRecord.toString === 'function') {
    try {
      return `__decimal:${valueRecord.toString()}`;
    } catch {
      return '__decimal:err';
    }
  }
  if (seen.has(value as object) || depth > 6) return '__cycle';
  seen.add(value as object);

  if (Array.isArray(value)) {
    return value.map(v => normalizeForDiff(v, depth + 1, seen));
  }

  const out: ObjectRecord = {};
  for (const k of Object.keys(valueRecord ?? {}).sort()) {
    out[k] = normalizeForDiff((valueRecord as ObjectRecord)[k], depth + 1, seen);
  }
  return out;
}

export interface ChangedPathOptions {
  includeTopLevel?: boolean;
  includeFullPath?: boolean;
  normalizeArrayIndex?: boolean;
  pruneRelationChildren?: boolean;
  fieldsMeta?: FieldsMeta;
  collapseFinal?: boolean;
}

function buildRelationSet(meta?: FieldsMeta): Set<string> {
  const set = new Set<string>();
  if (!meta) return set;
  for (const [k, v] of Object.entries(meta)) {
    if (v?.relation) set.add(k);
  }
  return set;
}

function collapseParentPaths(paths: Iterable<string>): string[] {
  const arr = Array.from(new Set(paths)).filter(Boolean).sort();
  const keep: string[] = [];
  for (const p of arr) {
    // Skip when a parent path is already present.
    if (keep.some(parent => p !== parent && p.startsWith(parent + '.'))) continue;
    // Remove existing children when this path becomes the parent.
    for (let i = keep.length - 1; i >= 0; i--) {
      if (keep[i] !== p && keep[i].startsWith(p + '.')) keep.splice(i, 1);
    }
    keep.push(p);
  }
  return keep;
}

/**
 * Collects changed paths with relation-aware pruning.
 */
export function collectChangedPaths(original: Plain, current: Plain, opts?: ChangedPathOptions): Set<string> {
  const {
    includeTopLevel = true,
    includeFullPath = true,
    normalizeArrayIndex = true,
    pruneRelationChildren = true,
    fieldsMeta,
    collapseFinal = true,
  } = opts || {};

  const relSet = pruneRelationChildren ? buildRelationSet(fieldsMeta) : new Set<string>();

  const normOrig = normalizeForDiff(original ?? {});
  const normCurr = normalizeForDiff(current ?? {});
  const left = (Array.isArray(normOrig) ? normOrig : (asObjectRecord(normOrig) ?? {})) as Array<unknown> | ObjectRecord;
  const right = (Array.isArray(normCurr) ? normCurr : (asObjectRecord(normCurr) ?? {})) as Array<unknown> | ObjectRecord;
  const diffs = microdiff(left, right) as DiffChange[];
  const out = new Set<string>();

  for (const d of diffs) {
    if (!d?.path?.length) continue;
    const segs = d.path.map(p => String(p));
    if (!segs.length) continue;

    const top = segs[0];

    const isRelationTop = relSet.has(top);
    if (isRelationTop && pruneRelationChildren) {
      // Relation fields keep only the top-level path so the change is never dropped.
      out.add(top);
      continue;
    }

    if (includeTopLevel && top) out.add(top);
    if (includeFullPath) out.add(segs.join('.'));

    if (normalizeArrayIndex) {
      if (segs.length >= 3 && /^\d+$/.test(segs[1])) {
        const cloned = [...segs];
        cloned.splice(1, 1);
        out.add(cloned.join('.'));
        out.add(top);
      } else if (segs.length >= 2 && /^\d+$/.test(segs[1])) {
        out.add(top);
      }
    }
  }

  if (!collapseFinal) {
    return out;
  }
  // Collapse parent and child paths once more as a final safety net.
  const collapsed = collapseParentPaths(out);
  return new Set(collapsed);
}
