// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { QueryCondition } from '@/core/service/api/query';

/**
 * Platform route query key for a hard collection condition (not a clearable Search chip).
 * Singular: the value is one QueryCondition (leaf or And/Or tree), not a filter list.
 */
export const FORCED_QUERY_KEY = 'condition';

/** Reject payloads that would blow URL length budgets (measured on JSON text). */
export const FORCED_QUERY_MAX_CHARS = 1800;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Structural check for a QueryCondition leaf tuple or And/Or node.
 * Does not validate field names against a model.
 */
export function isQueryConditionShape(v: unknown): v is QueryCondition<any> {
  if (Array.isArray(v)) {
    // Leaf: [field, operator, value] (value may be null / array / object).
    if (v.length < 2) return false;
    const field = v[0];
    const op = v[1];
    return typeof field === 'string' && field.trim() !== '' && typeof op === 'string' && op.trim() !== '';
  }
  if (!isPlainObject(v)) return false;
  const keys = Object.keys(v);
  if (keys.length !== 1) return false;
  const key = keys[0]!;
  if (key !== 'And' && key !== 'Or') return false;
  const kids = (v as Record<string, unknown>)[key];
  return Array.isArray(kids) && kids.every(isQueryConditionShape);
}

function pickQueryRaw(
  query: Record<string, unknown> | null | undefined,
  key: string,
): unknown {
  if (!query || typeof query !== 'object') return undefined;
  const raw = query[key];
  return Array.isArray(raw) ? raw[0] : raw;
}

function parseConditionJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Serialize a hard QueryCondition for a vue-router query value.
 * Returns plain JSON text — do not encodeURIComponent here; the router encodes once.
 * Returns null when the condition is empty or the JSON exceeds FORCED_QUERY_MAX_CHARS.
 */
export function encodeForcedCondition(condition: QueryCondition<any> | null | undefined): string | null {
  if (condition == null) return null;
  if (!isQueryConditionShape(condition)) return null;
  let json: string;
  try {
    json = JSON.stringify(condition);
  } catch {
    return null;
  }
  if (!json || json.length > FORCED_QUERY_MAX_CHARS) return null;
  return json;
}

/**
 * Decode route.query.condition into a QueryCondition.
 * vue-router already decodes the query string once; parse JSON directly.
 * Also accepts a once-URI-encoded JSON string (legacy bookmarks).
 * Illegal / oversized / missing → undefined (menu entry, no hard domain).
 */
export function decodeForcedCondition(
  query: Record<string, unknown> | null | undefined,
): QueryCondition<any> | undefined {
  const raw = pickQueryRaw(query, FORCED_QUERY_KEY);
  if (raw == null) return undefined;
  const text = String(raw).trim();
  if (!text || text.length > FORCED_QUERY_MAX_CHARS * 3) return undefined;

  let parsed = parseConditionJson(text);
  if (parsed === undefined && text.includes('%')) {
    // Legacy: we used to encodeURIComponent before handing to the router.
    try {
      parsed = parseConditionJson(decodeURIComponent(text));
    } catch {
      parsed = undefined;
    }
  }
  return isQueryConditionShape(parsed) ? parsed : undefined;
}

/**
 * Merge condition into a location query object (replaces any existing condition key).
 * When encode fails, omits the key (callers treat as no hard domain).
 */
export function mergeForcedIntoQuery(
  base: Record<string, unknown> | null | undefined,
  condition: QueryCondition<any> | null | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(base || {}) };
  delete out[FORCED_QUERY_KEY];
  // Drop legacy key so old bookmarks / switches do not leave a stale forced=.
  delete out.forced;
  const encoded = encodeForcedCondition(condition ?? undefined);
  if (encoded) out[FORCED_QUERY_KEY] = encoded;
  return out;
}
