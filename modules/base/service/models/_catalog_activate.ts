// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { raiseDomainError } from '@/core/service/error';
import { BaseErrCode } from '../error';

/** Catalog row loaded for Activate/Deactivate batching. */
export type CatalogActiveRow = {
  Id: string;
  Code: string;
  IsActive: boolean;
};

/** Per-model refcounted gate for Activate/Deactivate → UpdateById. */
export type CatalogIsActiveWriteGate = {
  isInternalWrite: (id: string | null | undefined) => boolean;
  withInternalWrite: <T>(id: string, fn: () => Promise<T>) => Promise<T>;
};

type CatalogModel = {
  Search: (cond: unknown, opts: unknown) => Promise<unknown[]>;
  Browse: (id: string, fields: unknown) => Promise<unknown>;
  UpdateById: (id: string, values: unknown, fields: unknown) => Promise<unknown>;
};

/** Trim, drop blanks, and keep the first occurrence of each Id. */
export function normalizeCatalogIds(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const id = String(item || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Per-row refcounted gate keyed by record Id so a concurrent Activate on A
 * cannot authorize UpdateById(IsActive) on B.
 */
export function createCatalogIsActiveWriteGate(): CatalogIsActiveWriteGate {
  const ids = new Map<string, number>();
  return {
    isInternalWrite(id) {
      const key = String(id || '').trim();
      return !!key && (ids.get(key) || 0) > 0;
    },
    async withInternalWrite(id, fn) {
      const key = String(id || '').trim();
      if (!key) return await fn();
      ids.set(key, (ids.get(key) || 0) + 1);
      try {
        return await fn();
      } finally {
        const next = (ids.get(key) || 1) - 1;
        if (next > 0) ids.set(key, next);
        else ids.delete(key);
      }
    },
  };
}

function catalogLabel(rec: Record<string, unknown> | null | undefined): string {
  if (!rec) return '';
  return String(rec.Code || rec.Name || '');
}

/** Load Activate/Deactivate rows in request order; missing ids fail the batch. */
export async function loadCatalogActiveRows(
  model: { Search: (cond: unknown, opts: unknown) => Promise<unknown[]> },
  ids: string[],
  notFoundMessage: string,
  fields: string[],
): Promise<Array<CatalogActiveRow & Record<string, unknown>>> {
  const found = await model.Search(['Id', 'in', ids] as any, {
    fields,
    limit: ids.length,
  } as any);
  const byId = new Map<string, CatalogActiveRow & Record<string, unknown>>();
  for (const row of found || []) {
    const rec = row as Record<string, unknown>;
    const id = String(rec.Id || '').trim();
    if (!id) continue;
    byId.set(id, {
      ...rec,
      Id: id,
      Code: catalogLabel(rec),
      IsActive: rec.IsActive !== false,
    });
  }
  const ordered: Array<CatalogActiveRow & Record<string, unknown>> = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) {
      raiseDomainError('base', BaseErrCode.NOT_FOUND, notFoundMessage);
    }
    ordered.push(row!);
  }
  return ordered;
}

/** After create, refuse flipping IsActive unless Activate/Deactivate authorized the write. */
export function assertCatalogIsActiveWriteAllowed(opts: {
  currentId: string;
  nextIsActive: unknown;
  prevActive: boolean;
  isInternalWrite: (id: string | null | undefined) => boolean;
  message: string;
}): void {
  if (opts.nextIsActive === undefined) return;
  if (Boolean(opts.nextIsActive) === opts.prevActive) return;
  if (!opts.isInternalWrite(opts.currentId)) {
    raiseDomainError('base', BaseErrCode.INVALID_ARGUMENT, opts.message);
  }
}

async function writeCatalogActive(
  model: CatalogModel,
  id: string,
  isActive: boolean,
  gate: CatalogIsActiveWriteGate,
  notFoundMessage: string,
  fields: string[],
): Promise<{ Id: string; Code: string; IsActive: boolean }> {
  return gate.withInternalWrite(id, async () => {
    const row = (await model.Browse(id, fields)) as Record<string, unknown> | null;
    if (!row) {
      raiseDomainError('base', BaseErrCode.NOT_FOUND, notFoundMessage);
    }
    const updated = (await model.UpdateById(id, { IsActive: isActive }, fields)) as Record<string, unknown> | null;
    return {
      Id: String(updated?.Id || id),
      Code: catalogLabel(updated) || catalogLabel(row),
      IsActive: isActive,
    };
  });
}

/** Activate a locked batch; returns records in request order. */
export async function activateCatalogRows(opts: {
  model: CatalogModel;
  ids: string[];
  gate: CatalogIsActiveWriteGate;
  notFoundMessage: string;
  fields: string[];
  extraFields?: string[];
  beforeActivate?: (rows: Array<CatalogActiveRow & Record<string, unknown>>) => Promise<void>;
}): Promise<Array<{ Id: string; Code: string; IsActive: true }>> {
  const loadFields = [...opts.fields, ...(opts.extraFields || [])];
  const rows = await loadCatalogActiveRows(opts.model, opts.ids, opts.notFoundMessage, loadFields);
  if (opts.beforeActivate) await opts.beforeActivate(rows);
  const byId = new Map<string, { Id: string; Code: string; IsActive: true }>();
  for (const id of opts.ids) {
    const updated = await writeCatalogActive(opts.model, id, true, opts.gate, opts.notFoundMessage, opts.fields);
    byId.set(id, { Id: updated.Id, Code: updated.Code, IsActive: true });
  }
  return opts.ids.map(id => byId.get(id)!);
}

/** Deactivate a locked batch; returns records in request order. */
export async function deactivateCatalogRows(opts: {
  model: CatalogModel;
  ids: string[];
  gate: CatalogIsActiveWriteGate;
  notFoundMessage: string;
  fields: string[];
  beforeDeactivate?: (ids: string[]) => Promise<void>;
}): Promise<Array<{ Id: string; Code: string; IsActive: false }>> {
  await loadCatalogActiveRows(opts.model, opts.ids, opts.notFoundMessage, opts.fields);
  if (opts.beforeDeactivate) await opts.beforeDeactivate(opts.ids);
  const byId = new Map<string, { Id: string; Code: string; IsActive: false }>();
  for (const id of opts.ids) {
    const updated = await writeCatalogActive(opts.model, id, false, opts.gate, opts.notFoundMessage, opts.fields);
    byId.set(id, { Id: updated.Id, Code: updated.Code, IsActive: false });
  }
  return opts.ids.map(id => byId.get(id)!);
}
