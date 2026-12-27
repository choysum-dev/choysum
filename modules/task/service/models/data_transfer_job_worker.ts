// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { resolveChoysum } from '@/core/service/runtime/choysum_runtime';
import DataTransferJob from './data_transfer_job';

type ImportBridge = {
  run?: (spec: Record<string, unknown> | string) => Promise<Record<string, unknown>>;
};

type ExportBridge = {
  run?: (spec: Record<string, unknown> | string) => Promise<Record<string, unknown>>;
};

type ChoysumWithExport = NonNullable<ReturnType<typeof resolveChoysum>> & {
  export?: ExportBridge;
};

function importBridge(): ImportBridge {
  return resolveChoysum()?.import ?? {};
}

function exportBridge(): ExportBridge {
  return (resolveChoysum() as ChoysumWithExport | undefined)?.export ?? {};
}

function asSpecSnapshot(value: unknown): Record<string, unknown> | string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  }
  if (value && typeof value === 'object') return value as Record<string, unknown>;
  return undefined;
}

function relationOrStringId(value: unknown): string {
  if (value && typeof value === 'object' && !Array.isArray(value) && 'Id' in (value as Record<string, unknown>)) {
    return String((value as { Id?: unknown }).Id ?? '').trim();
  }
  return String(value ?? '').trim();
}

function snapshotCompanyId(spec: Record<string, unknown>): string {
  const options = spec.options;
  if (!options || typeof options !== 'object' || Array.isArray(options)) return '';
  const raw = options as Record<string, unknown>;
  return String(raw.company_id ?? raw.CompanyID ?? '').trim();
}

/** Fills options.company_id from the ledger when the frozen export snapshot omitted it. */
function withLedgerExportCompany(
  spec: Record<string, unknown> | string,
  companyId: string,
): Record<string, unknown> | string {
  const id = String(companyId || '').trim();
  if (!id) return spec;
  let parsed: Record<string, unknown> | undefined;
  if (typeof spec === 'string') {
    try {
      const value = JSON.parse(spec);
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        parsed = value as Record<string, unknown>;
      }
    } catch {
      return spec;
    }
    if (!parsed) return spec;
  } else {
    parsed = { ...spec };
  }
  if (snapshotCompanyId(parsed)) {
    return typeof spec === 'string' ? spec : parsed;
  }
  const options =
    parsed.options && typeof parsed.options === 'object' && !Array.isArray(parsed.options)
      ? { ...(parsed.options as Record<string, unknown>) }
      : {};
  options.company_id = id;
  parsed.options = options;
  return typeof spec === 'string' ? JSON.stringify(parsed) : parsed;
}

async function loadTransferByJobId(jobId: string): Promise<DataTransferJob> {
  const id = String(jobId || '').trim();
  if (!id) {
    throw new Error('jobId is required');
  }
  // JobId uniquely identifies the queued transfer; skip company filter so a
  // scheduler company snapshot cannot hide a ledger created for another company.
  const rows = await withPermissionGraphBypass(() =>
    DataTransferJob.Search(['JobId', '=', id] as any, {
      fields: ['Id', 'SpecSnapshotJson', 'Direction', 'CompanyId'] as any,
      limit: 1,
    }),
  );
  const row = rows?.[0];
  if (!row) {
    throw new Error(`data transfer job for job ${id} not found`);
  }
  return row as DataTransferJob;
}

/** Task worker entry: looks up the ledger by JobId, then replays SpecSnapshotJson. */
export async function executeImport(jobId: string): Promise<Record<string, unknown>> {
  const row = await loadTransferByJobId(jobId);
  const id = String(row?.Id || '').trim();
  const direction = String(row?.Direction || '').trim();
  if (direction && direction !== 'import') {
    throw new Error(`ExecuteImport requires Direction=import (got ${JSON.stringify(direction)})`);
  }
  const spec = asSpecSnapshot(row?.SpecSnapshotJson);
  // asSpecSnapshot already dropped empty/non-string/non-object values; strings are valid snapshots.
  if (!spec) {
    throw new Error('data transfer job is missing spec snapshot');
  }
  const bridge = importBridge();
  if (typeof bridge.run !== 'function') {
    throw new Error('import bridge is not available');
  }
  const report = await bridge.run(spec);
  // Finalize the same ledger the JobId lookup already authorized, even if the
  // worker company snapshot would hide a row created for another company.
  await withPermissionGraphBypass(() =>
    DataTransferJob.FinalizeReport({ DataTransferJobId: id, Report: report ?? {} }),
  );
  return report ?? {};
}

/** Task worker entry: looks up the ledger by JobId, then replays SpecSnapshotJson. */
export async function executeExport(jobId: string): Promise<Record<string, unknown>> {
  const row = await loadTransferByJobId(jobId);
  const id = String(row?.Id || '').trim();
  const direction = String(row?.Direction || '').trim();
  if (direction && direction !== 'export') {
    throw new Error(`ExecuteExport requires Direction=export (got ${JSON.stringify(direction)})`);
  }
  const spec = asSpecSnapshot(row?.SpecSnapshotJson);
  // asSpecSnapshot already dropped empty/non-string/non-object values; strings are valid snapshots.
  if (!spec) {
    throw new Error('data transfer job is missing spec snapshot');
  }
  const bridge = exportBridge();
  if (typeof bridge.run !== 'function') {
    throw new Error('export bridge is not available');
  }
  const report = await bridge.run(withLedgerExportCompany(spec, relationOrStringId(row?.CompanyId)));
  // Finalize the same ledger the JobId lookup already authorized, even if the
  // worker company snapshot would hide a row created for another company.
  await withPermissionGraphBypass(() =>
    DataTransferJob.FinalizeReport({ DataTransferJobId: id, Report: report ?? {} }),
  );
  return report ?? {};
}
