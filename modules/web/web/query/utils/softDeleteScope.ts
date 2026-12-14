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
  if (typeof head === 'string') return head.trim();
  return '';
}

/**
 * True when a domain condition tree references DeletedAt
 * (And / Or / Not / leaf triples).
 */
export function conditionMentionsDeletedAt(condition: unknown): boolean {
  if (condition == null) return false;
  if (Array.isArray(condition)) {
    if (condition.length === 0) return false;
    // Leaf triple: [field, op, value]
    if (typeof condition[0] === 'string') {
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
