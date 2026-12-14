// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { SoftDeleteOptions } from '@/core/service/api/query';
import type { GroupBySpec } from '@/web/web/query/types';

const DELETED_AT = 'DeletedAt';

/** One-shot Browse-with-deleted flags keyed by record Id (list → form open). */
const browseWithDeletedFlash = new Map<string, true>();

/**
 * Mark the next Form Browse for this record to use withDeleted.
 * Consumed once by {@link consumeBrowseWithDeleted}.
 */
export function markBrowseWithDeleted(recordId: string | null | undefined): void {
  const id = String(recordId ?? '').trim();
  if (!id) return;
  browseWithDeletedFlash.set(id, true);
}

/** True when a mark was present; removes the mark. */
export function consumeBrowseWithDeleted(recordId: string | null | undefined): boolean {
  const id = String(recordId ?? '').trim();
  if (!id || !browseWithDeletedFlash.has(id)) return false;
  browseWithDeletedFlash.delete(id);
  return true;
}

/** Test helper: clear all pending Browse-with-deleted marks. */
export function clearBrowseWithDeletedFlash(): void {
  browseWithDeletedFlash.clear();
}

function leafFieldName(node: unknown): string {
  if (!Array.isArray(node) || node.length < 1) return '';
  const head = node[0];
  return typeof head === 'string' ? head.trim() : '';
}

/** True for [field, op, value] leaves; false when the head is a nested And/Or/Not list or object. */
function isConditionLeafTriple(condition: unknown[]): boolean {
  if (condition.length < 1) return false;
  const head = condition[0];
  if (Array.isArray(head)) return false;
  if (head !== null && typeof head === 'object') return false;
  return true;
}

/**
 * True when a domain condition tree references DeletedAt
 * (And / Or / Not / leaf triples).
 */
export function conditionMentionsDeletedAt(condition: unknown): boolean {
  if (condition == null) return false;
  if (Array.isArray(condition)) {
    if (condition.length === 0) return false;
    if (isConditionLeafTriple(condition)) {
      return leafFieldName(condition) === DELETED_AT;
    }
    // Nested list of clauses (implicit And) or mixed.
    return condition.some(clause => conditionMentionsDeletedAt(clause));
  }
  if (typeof condition === 'object') {
    const obj = condition as Record<string, unknown>;
    if ('And' in obj) return conditionMentionsDeletedAt(obj.And);
    if ('Or' in obj) return conditionMentionsDeletedAt(obj.Or);
    if ('Not' in obj) return conditionMentionsDeletedAt(obj.Not);
  }
  return false;
}

function groupFieldName(spec: string | GroupBySpec | null | undefined): string {
  if (spec == null) return '';
  if (typeof spec === 'string') {
    const raw = spec.trim();
    if (!raw) return '';
    const colon = raw.indexOf(':');
    return (colon >= 0 ? raw.slice(0, colon) : raw).trim();
  }
  return String(spec.field ?? '').trim();
}

/** True when any group-by entry is on DeletedAt (with or without granularity). */
export function groupsMentionDeletedAt(
  groups: Array<string | GroupBySpec> | null | undefined
): boolean {
  if (!Array.isArray(groups) || groups.length === 0) return false;
  return groups.some(g => groupFieldName(g) === DELETED_AT);
}

/**
 * When the query references DeletedAt, lift the soft-delete layer via withDeleted.
 * Domain conditions still decide live vs deleted rows.
 */
export function resolveSoftDeleteOptions(args: {
  condition?: unknown;
  groups?: Array<string | GroupBySpec> | null;
}): SoftDeleteOptions | undefined {
  if (conditionMentionsDeletedAt(args.condition) || groupsMentionDeletedAt(args.groups)) {
    return { withDeleted: true };
  }
  return undefined;
}

/** Persistable queryState marker for Form Browse / navigation. */
export type SoftDeleteScope = 'withDeleted';

export function softDeleteScopeFromOptions(
  options: SoftDeleteOptions | undefined
): SoftDeleteScope | null {
  return options?.withDeleted ? 'withDeleted' : null;
}

function isNullish(value: unknown): boolean {
  return value == null;
}

/**
 * Whether a DeletedAt leaf triple means "looking at deleted rows"
 * (vs live-only `is`/`=` null).
 */
function deletedAtLeafIsDeletedSide(op: unknown, value: unknown): boolean {
  const o = String(op ?? '')
    .trim()
    .toLowerCase();
  if ((o === 'is' || o === '=') && isNullish(value)) return false;
  if ((o === 'is not' || o === '!=') && isNullish(value)) return true;
  // Comparisons / membership with a concrete value imply non-null DeletedAt.
  if (
    o === '>' ||
    o === '>=' ||
    o === '<' ||
    o === '<=' ||
    o === '=' ||
    o === '!=' ||
    o === 'in' ||
    o === 'not in' ||
    o === 'like' ||
    o === 'not like'
  ) {
    return !isNullish(value);
  }
  // Unknown op on DeletedAt: treat as deleted-side (fail closed for delete UI).
  return true;
}

/**
 * True when the condition tree includes a DeletedAt predicate for the deleted side
 * (after flipping through Not). Live-only `DeletedAt is null` returns false.
 */
function conditionHasDeletedSideLeaf(condition: unknown, negated: boolean): boolean {
  if (condition == null) return false;
  if (Array.isArray(condition)) {
    if (condition.length === 0) return false;
    if (isConditionLeafTriple(condition)) {
      if (leafFieldName(condition) !== DELETED_AT) return false;
      const side = deletedAtLeafIsDeletedSide(condition[1], condition[2]);
      if (!negated) return side;
      // Negated null-tests flip (Not(is null) → deleted-side). Negated concrete
      // comparisons stay deleted-side so Restore UI does not hide for those rows.
      const o = String(condition[1] ?? '')
        .trim()
        .toLowerCase();
      const nullTest =
        (o === 'is' || o === '=' || o === 'is not' || o === '!=') && isNullish(condition[2]);
      return nullTest ? !side : true;
    }
    return condition.some(clause => conditionHasDeletedSideLeaf(clause, negated));
  }
  if (typeof condition === 'object') {
    const obj = condition as Record<string, unknown>;
    if ('And' in obj) return conditionHasDeletedSideLeaf(obj.And, negated);
    if ('Or' in obj) return conditionHasDeletedSideLeaf(obj.Or, negated);
    if ('Not' in obj) return conditionHasDeletedSideLeaf(obj.Not, !negated);
  }
  return false;
}

/**
 * List "deleted-side" query: hide Delete / show Restore.
 * True for deleted-side DeletedAt filters, or any groupBy on DeletedAt.
 * `DeletedAt is null` alone is not deleted-side (delete stays available).
 */
export function isDeletedSideQuery(args: {
  condition?: unknown;
  groups?: Array<string | GroupBySpec> | null;
}): boolean {
  if (groupsMentionDeletedAt(args.groups)) return true;
  return conditionHasDeletedSideLeaf(args.condition, false);
}

/** Unwrap list selection / group node wrappers to the underlying record. */
export function unwrapSelectionRecord(row: unknown): Record<string, unknown> | null {
  if (row == null || typeof row !== 'object') return null;
  const r = row as Record<string, unknown>;
  if (r.type === 'record' || r.kind === 'record') {
    const inner = (r.record ?? r.payload) as unknown;
    if (inner && typeof inner === 'object') return inner as Record<string, unknown>;
    return null;
  }
  const nested = (r.payload ?? r.record) as unknown;
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    return nested as Record<string, unknown>;
  }
  return r;
}

/** True when the record has a non-empty DeletedAt (soft-deleted). */
export function isRecordSoftDeleted(row: unknown): boolean {
  const rec = unwrapSelectionRecord(row);
  if (!rec) return false;
  const v = rec[DELETED_AT];
  if (v == null) return false;
  if (typeof v === 'string' && v.trim() === '') return false;
  return true;
}

/** True when any selected list row is soft-deleted (mixed-selection delete guard). */
export function selectionIncludesSoftDeleted(items: unknown[] | null | undefined): boolean {
  if (!Array.isArray(items) || items.length === 0) return false;
  return items.some(isRecordSoftDeleted);
}

/**
 * When Search runs with withDeleted, ensure DeletedAt is in the field selection
 * so selection rows can drive hide-delete / restore UI.
 */
export function ensureDeletedAtInFieldSelection(fields: unknown): unknown {
  if (fields == null) {
    return { [DELETED_AT]: true };
  }
  if (Array.isArray(fields)) {
    const names = fields.map(f => String(f ?? '').trim()).filter(Boolean);
    if (names.includes(DELETED_AT)) return fields;
    return [...fields, DELETED_AT];
  }
  if (typeof fields === 'object') {
    const obj = fields as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(obj, DELETED_AT)) return fields;
    return { ...obj, [DELETED_AT]: true };
  }
  return fields;
}
