// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Helpers for AccessUiResourceIds normalize/toggle and MENU→ROUTE→ACTION flatten.
 * The Role form tree now edits UiResources via role_ui_access_catalog; these remain
 * for hydrate/tests and any callers that still work with the projection field.
 */

export type UiGrantRow = {
  Id: string;
  Type: string;
  Name?: string;
  Title?: string;
  TitleText?: unknown;
  Requires?: unknown;
  Sequence?: number;
};

/** Normalize AccessUiResourceIds (string ids or { Id } rows) to unique id strings. */
export function normalizeAccessUiResourceIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    let id = '';
    if (typeof item === 'string') id = item.trim();
    else if (item && typeof item === 'object') {
      id = String((item as { Id?: unknown }).Id ?? '').trim();
    }
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Add or remove one resource id, preserving other grants. */
export function toggleAccessUiResourceId(raw: unknown, id: string, granted: boolean): string[] {
  const key = String(id || '').trim();
  const ids = normalizeAccessUiResourceIds(raw);
  if (!key) return ids;
  const has = ids.includes(key);
  if (granted && !has) return [...ids, key];
  if (!granted && has) return ids.filter((item) => item !== key);
  return ids;
}

function asGrantRow(input: unknown): UiGrantRow | null {
  if (!input || typeof input !== 'object') return null;
  const row = input as Record<string, unknown>;
  const id = String(row.Id ?? '').trim();
  if (!id) return null;
  return {
    Id: id,
    Type: String(row.Type ?? '').trim(),
    Name: row.Name != null ? String(row.Name) : undefined,
    Title: row.Title != null ? String(row.Title) : undefined,
    TitleText: row.TitleText,
    Requires: row.Requires,
    Sequence: typeof row.Sequence === 'number' ? row.Sequence : undefined,
  };
}

function bySequenceThenName(a: UiGrantRow, b: UiGrantRow): number {
  const seqA = Number.isFinite(a.Sequence as number) ? Number(a.Sequence) : 0;
  const seqB = Number.isFinite(b.Sequence as number) ? Number(b.Sequence) : 0;
  if (seqA !== seqB) return seqA - seqB;
  return String(a.Name || a.Title || a.Id).localeCompare(String(b.Name || b.Title || b.Id));
}

/** Childs of a MENU include child menus and linked routes; grants use the routes. */
export function routesFromMenuChilds(childs: unknown): UiGrantRow[] {
  if (!Array.isArray(childs)) return [];
  return childs
    .map(asGrantRow)
    .filter((row): row is UiGrantRow => !!row && row.Type === 'ROUTE')
    .sort(bySequenceThenName);
}

/** Childs of a ROUTE are linked actions. */
export function actionsFromRouteChilds(childs: unknown): UiGrantRow[] {
  if (!Array.isArray(childs)) return [];
  return childs
    .map(asGrantRow)
    .filter((row): row is UiGrantRow => !!row && row.Type === 'ACTION')
    .sort(bySequenceThenName);
}

/**
 * Right-list rows for one selected MENU: the menu itself, then each linked
 * route followed by that route's actions.
 */
export function flattenMenuGrantRows(
  menu: unknown,
  routeActions: Array<{ route: unknown; actions?: unknown }>,
): UiGrantRow[] {
  const menuRow = asGrantRow(menu);
  const out: UiGrantRow[] = [];
  if (menuRow) out.push({ ...menuRow, Type: menuRow.Type || 'MENU' });
  for (const entry of routeActions || []) {
    const route = asGrantRow(entry?.route);
    if (!route) continue;
    out.push({ ...route, Type: route.Type || 'ROUTE' });
    const actions = Array.isArray(entry?.actions)
      ? entry.actions.map(asGrantRow).filter((row): row is UiGrantRow => !!row)
      : [];
    for (const action of actions.sort(bySequenceThenName)) {
      out.push({ ...action, Type: action.Type || 'ACTION' });
    }
  }
  return out;
}
