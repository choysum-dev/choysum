// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, SqlCompute } from '@/core/service';
import { GrpcCode, TaskErrCode, throwTaskError } from '../error';
import { _lt, _t } from '../i18n';
import Job from './job';
import { executeExport, executeImport } from './data_transfer_job_worker';
import { requireSessionUserId, optionalSessionCompanyId } from './_session';
import { isTrustedTransferWrite, withTrustedTransferWrite } from './_lifecycle_write';

export const DATA_TRANSFER_JOB_EXECUTE_IMPORT_FULL_METHOD = 'task.DataTransferJob/ExecuteImport';
export const DATA_TRANSFER_JOB_EXECUTE_EXPORT_FULL_METHOD = 'task.DataTransferJob/ExecuteExport';

const ALLOWED_PROFILES = new Set(['initdata', 'terminology', 'record']);
const ALLOWED_EXPORT_PROFILES = new Set(['record']);
const ALLOWED_POLICIES = new Set(['atomic', 'stop_keep', 'best_effort']);
const ALLOWED_DIRECTIONS = new Set(['import', 'export']);

/** Frozen import/export spec snapshot stored on the job and passed to the bridge. */
export type DataTransferSpecSnapshot = Record<string, unknown>;

/** Report written by FinalizeReport. */
export type DataTransferReport = Record<string, unknown>;

export type EnqueueRecordImportReq = {
  TargetModel: string;
  SourceRef: string;
  CompanyId?: string;
  Policy?: string;
  Profile?: string;
  SpecSnapshot: DataTransferSpecSnapshot;
};

export type EnqueueRecordImportResp = {
  DataTransferJobId: string;
  JobId: string;
};

export type EnqueueRecordExportReq = {
  TargetModel: string;
  SourceRef: string;
  CompanyId?: string;
  Profile?: string;
  SpecSnapshot: DataTransferSpecSnapshot;
};

export type EnqueueRecordExportResp = {
  DataTransferJobId: string;
  JobId: string;
};

export type FinalizeReportReq = {
  DataTransferJobId: string;
  Report?: DataTransferReport;
};

const TRANSFER_LOCKED_UPDATE_FIELDS = [
  'Direction',
  'JobId',
  'ReportJson',
  'ReportRef',
  'ProgressDone',
  'ProgressTotal',
] as const;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function relationRecordId(value: unknown): string {
  if (value && typeof value === 'object' && !Array.isArray(value) && 'Id' in (value as Record<string, unknown>)) {
    return String((value as { Id?: unknown }).Id ?? '').trim();
  }
  return String(value ?? '').trim();
}

function assertSelection(value: string, allowed: Set<string>, label: string): string {
  if (!allowed.has(value)) {
    throwTaskError(
      TaskErrCode.INVALID_ARGUMENT,
      _t('unsupported data transfer %s %s', { scope: 'service/models/data_transfer_job' }, label, JSON.stringify(value)),
    );
  }
  return value;
}

function resolveCompanyId(raw: unknown): string | undefined {
  const requested = String(raw ?? '').trim();
  if (requested) return requested;
  return optionalSessionCompanyId();
}

function rejectInteractiveCreate(): never {
  throwTaskError(
    TaskErrCode.TRANSFER_WRITE_FORBIDDEN,
    _t('data transfer jobs are created by enqueue', { scope: 'service/models/data_transfer_job' }),
    GrpcCode.FailedPrecondition,
  );
}

function normalizeTransferCreateValues(raw: unknown): Record<string, unknown> {
  const values = { ...asRecord(raw) };
  requireSessionUserId(_t('create data transfer job', { scope: 'service/models/data_transfer_job' }));
  const targetModel = String(values.TargetModel ?? '').trim();
  const sourceRef = String(values.SourceRef ?? '').trim();
  if (!targetModel || !sourceRef) {
    throwTaskError(
      TaskErrCode.INVALID_ARGUMENT,
      _t('TargetModel and SourceRef are required', { scope: 'service/models/data_transfer_job' }),
    );
  }
  values.TargetModel = targetModel;
  values.SourceRef = sourceRef;
  values.Profile = assertSelection(String(values.Profile ?? '').trim() || 'record', ALLOWED_PROFILES, 'profile');
  values.Policy = assertSelection(String(values.Policy ?? '').trim() || 'atomic', ALLOWED_POLICIES, 'policy');
  values.Direction = assertSelection(String(values.Direction ?? '').trim() || 'import', ALLOWED_DIRECTIONS, 'direction');
  const companyId = resolveCompanyId(values.CompanyId);
  if (companyId) values.CompanyId = companyId;
  else delete values.CompanyId;
  const jobId = relationRecordId(values.JobId);
  if (jobId) values.JobId = jobId;
  else delete values.JobId;
  if (!isTrustedTransferWrite()) {
    delete values.JobId;
    delete values.ReportJson;
    delete values.ReportRef;
    values.ProgressDone = 0;
    values.ProgressTotal = 0;
  }
  return values;
}

function normalizeTransferUpdateValues(raw: unknown): Record<string, unknown> {
  const values = { ...asRecord(raw) };
  if (isTrustedTransferWrite()) return values;
  for (const field of TRANSFER_LOCKED_UPDATE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(values, field)) {
      throwTaskError(
        TaskErrCode.TRANSFER_WRITE_FORBIDDEN,
        _t('data transfer ledger fields cannot be updated interactively', { scope: 'service/models/data_transfer_job' }),
        GrpcCode.FailedPrecondition,
        { field },
      );
    }
  }
  if (Object.prototype.hasOwnProperty.call(values, 'CompanyId')) {
    const companyId = resolveCompanyId(values.CompanyId);
    if (companyId) values.CompanyId = companyId;
    else values.CompanyId = null;
  }
  return values;
}

async function assertTransferDeletable(rows: Array<{ Id?: string; JobId?: unknown }>): Promise<void> {
  for (const row of rows || []) {
    const jobId = relationRecordId(row?.JobId);
    if (!jobId) continue;
    const job = await Job.Browse(jobId, ['Id', 'Status']);
    const status = String(job?.Status || '').trim();
    if (status === 'queued' || status === 'dispatching') {
      throwTaskError(
        TaskErrCode.TRANSFER_WRITE_FORBIDDEN,
        _t('cannot delete a data transfer job while its queue job is queued or dispatching', {
          scope: 'service/models/data_transfer_job',
        }),
        GrpcCode.FailedPrecondition,
        { dataTransferJobId: String(row?.Id || ''), jobId, status },
      );
    }
  }
}

/**
 * Lean async data-transfer domain row (queue status lives on task.Job).
 * Direction distinguishes import vs export.
 */
@Model('DataTransferJob', { application: 'task', tableName: 'task_data_transfer_job', companyField: 'CompanyId' })
export default class DataTransferJob extends BaseModel {
  /**
   * Chrome title: TargetModel · Direction · Profile.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'task.model.DataTransferJob.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<DataTransferJob>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!(
      ' · ',
      this.$sql.field('TargetModel'),
      this.$sql.field('Direction'),
      this.$sql.field('Profile'),
    );
  }

  @Field({
    type: 'selection',
    selection: [
      { value: 'initdata', label: _lt('Init Data', { scope: 'task.model.DataTransferJob.fields' }) },
      { value: 'terminology', label: _lt('Terminology', { scope: 'task.model.DataTransferJob.fields' }) },
      { value: 'record', label: _lt('Record', { scope: 'task.model.DataTransferJob.fields' }) },
    ],
    size: 32,
    notNull: true,
    default: () => 'record',
    string: _lt('Profile', { scope: 'task.model.DataTransferJob.fields' }),
  })
  Profile: string;

  @Field({
    type: 'selection',
    selection: [
      { value: 'atomic', label: _lt('Atomic', { scope: 'task.model.DataTransferJob.fields' }) },
      { value: 'stop_keep', label: _lt('Stop and Keep', { scope: 'task.model.DataTransferJob.fields' }) },
      { value: 'best_effort', label: _lt('Best Effort', { scope: 'task.model.DataTransferJob.fields' }) },
    ],
    size: 32,
    notNull: true,
    default: () => 'atomic',
    string: _lt('Policy', { scope: 'task.model.DataTransferJob.fields' }),
  })
  Policy: string;

  @Field({
    type: 'boolean',
    default: () => false,
    string: _lt('Dry Run', { scope: 'task.model.DataTransferJob.fields' }),
  })
  DryRun: boolean;

  @Field({
    type: 'varchar',
    size: 255,
    index: true,
    notNull: true,
    string: _lt('Target Model', { scope: 'task.model.DataTransferJob.fields' }),
  })
  TargetModel: string;

  @Field({
    type: 'varchar',
    size: 255,
    index: true,
    notNull: true,
    string: _lt('Source Ref', { scope: 'task.model.DataTransferJob.fields' }),
  })
  SourceRef: string;

  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Job, onDelete: 'SET NULL' },
    unique: true,
    index: true,
    string: _lt('Job', { scope: 'task.model.DataTransferJob.fields' }),
    help: _lt('Set when the transfer is queued. Empty after the job is removed by retention; progress and the report stay on this row.', {
      scope: 'task.model.DataTransferJob.fields',
    }),
  })
  JobId?: Job;

  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    size: 20,
    index: true,
    checkEnabledCompany: false,
    string: _lt('Company', { scope: 'task.model.DataTransferJob.fields' }),
    help: _lt('Empty means the transfer has no company context.', {
      scope: 'task.model.DataTransferJob.fields',
    }),
  })
  CompanyId: string;

  @Field({
    type: 'int',
    default: () => 0,
    string: _lt('Progress Done', { scope: 'task.model.DataTransferJob.fields' }),
  })
  ProgressDone: number;

  @Field({
    type: 'int',
    default: () => 0,
    string: _lt('Progress Total', { scope: 'task.model.DataTransferJob.fields' }),
  })
  ProgressTotal: number;

  @Field({
    type: 'jsonobject',
    string: _lt('Report', { scope: 'task.model.DataTransferJob.fields' }),
  })
  ReportJson: Record<string, unknown>;

  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Report Ref', { scope: 'task.model.DataTransferJob.fields' }),
  })
  ReportRef: string;

  @Field({
    type: 'jsonobject',
    notNull: true,
    string: _lt('Spec Snapshot', { scope: 'task.model.DataTransferJob.fields' }),
  })
  SpecSnapshotJson: Record<string, unknown>;

  @Field({
    type: 'selection',
    selection: [
      { value: 'import', label: _lt('Import', { scope: 'task.model.DataTransferJob.fields' }) },
      { value: 'export', label: _lt('Export', { scope: 'task.model.DataTransferJob.fields' }) },
    ],
    size: 16,
    notNull: true,
    default: () => 'import',
    string: _lt('Direction', { scope: 'task.model.DataTransferJob.fields' }),
  })
  Direction: string;

  static async Create(value: any, returnFields?: any): Promise<any> {
    if (!isTrustedTransferWrite()) rejectInteractiveCreate();
    return await super.Create(normalizeTransferCreateValues(value) as any, returnFields);
  }

  static async CreateMany(values: any[], returnFields?: any): Promise<any> {
    if (!isTrustedTransferWrite()) rejectInteractiveCreate();
    const normalized = (values || []).map(row => normalizeTransferCreateValues(row));
    return await super.CreateMany(normalized as any, returnFields);
  }

  static async Update(condition: any, values: any, returnFields?: any, options?: any): Promise<any> {
    return await super.Update(condition, normalizeTransferUpdateValues(values) as any, returnFields, options);
  }

  static async UpdateById(id: string, values: any, returnFields?: any, options?: any): Promise<any> {
    return await super.UpdateById(id, normalizeTransferUpdateValues(values) as any, returnFields, options);
  }

  static async Delete(condition?: any, options?: any): Promise<any> {
    const rows = await this.Search(condition, { fields: ['Id', 'JobId'] as any });
    await assertTransferDeletable(rows as any);
    return await super.Delete(condition, options);
  }

  static async DeleteById(id: string, options?: any): Promise<any> {
    const row = await this.Browse(id, ['Id', 'JobId'] as any);
    if (row) await assertTransferDeletable([row as any]);
    return await super.DeleteById(id, options);
  }

  private static async enqueueLinkedTransfer(values: {
    Profile: string;
    Policy: string;
    TargetModel: string;
    SourceRef: string;
    CompanyId?: string;
    SpecSnapshotJson: DataTransferSpecSnapshot;
    Direction: 'import' | 'export';
    FullMethod: string;
  }): Promise<{ DataTransferJobId: string; JobId: string }> {
    try {
      return await this.withSavepoint(async () => {
        const taskJob = await Job.EnqueueJob({
          TargetApp: 'task',
          FullMethod: values.FullMethod,
          Payload: {},
        });
        const row = await withTrustedTransferWrite(() =>
          this.Create({
            Profile: values.Profile,
            Policy: values.Policy,
            DryRun: false,
            TargetModel: values.TargetModel,
            SourceRef: values.SourceRef,
            CompanyId: values.CompanyId,
            SpecSnapshotJson: values.SpecSnapshotJson,
            Direction: values.Direction,
            JobId: taskJob.Id,
            ProgressDone: 0,
            ProgressTotal: 0,
          } as any),
        );
        return { DataTransferJobId: row.Id, JobId: taskJob.Id };
      });
    } catch (err) {
      const wrapped = err as { cause?: unknown } | undefined;
      if (wrapped?.cause) throw wrapped.cause;
      throw err;
    }
  }

  /** Creates DataTransferJob (Direction=import) + task.Job and links them 1:1. */
  static async EnqueueRecordImport(req: EnqueueRecordImportReq): Promise<EnqueueRecordImportResp> {
    requireSessionUserId(_t('enqueue data transfer job', { scope: 'service/models/data_transfer_job' }));
    const targetModel = String(req?.TargetModel || '').trim();
    const sourceRef = String(req?.SourceRef || '').trim();
    if (!targetModel || !sourceRef) {
      throwTaskError(
        TaskErrCode.INVALID_ARGUMENT,
        _t('TargetModel and SourceRef are required', { scope: 'service/models/data_transfer_job' }),
      );
    }
    const specSnapshot = req?.SpecSnapshot;
    if (!specSnapshot || typeof specSnapshot !== 'object') {
      throwTaskError(TaskErrCode.INVALID_ARGUMENT, _t('SpecSnapshot is required', { scope: 'service/models/data_transfer_job' }));
    }
    const profile = assertSelection(String(req?.Profile ?? '').trim() || 'record', ALLOWED_PROFILES, 'profile');
    const policy = assertSelection(String(req?.Policy ?? '').trim() || 'atomic', ALLOWED_POLICIES, 'policy');
    return await this.enqueueLinkedTransfer({
      Profile: profile,
      Policy: policy,
      TargetModel: targetModel,
      SourceRef: sourceRef,
      CompanyId: String(req?.CompanyId || '').trim() || undefined,
      SpecSnapshotJson: specSnapshot,
      Direction: 'import',
      FullMethod: DATA_TRANSFER_JOB_EXECUTE_IMPORT_FULL_METHOD,
    });
  }

  /** Creates DataTransferJob (Direction=export) + task.Job and links them 1:1. */
  static async EnqueueRecordExport(req: EnqueueRecordExportReq): Promise<EnqueueRecordExportResp> {
    requireSessionUserId(_t('enqueue data transfer job', { scope: 'service/models/data_transfer_job' }));
    const targetModel = String(req?.TargetModel || '').trim();
    const sourceRef = String(req?.SourceRef || '').trim();
    if (!targetModel || !sourceRef) {
      throwTaskError(
        TaskErrCode.INVALID_ARGUMENT,
        _t('TargetModel and SourceRef are required', { scope: 'service/models/data_transfer_job' }),
      );
    }
    const specSnapshot = req?.SpecSnapshot;
    if (!specSnapshot || typeof specSnapshot !== 'object') {
      throwTaskError(TaskErrCode.INVALID_ARGUMENT, _t('SpecSnapshot is required', { scope: 'service/models/data_transfer_job' }));
    }
    const profile = assertSelection(String(req?.Profile ?? '').trim() || 'record', ALLOWED_EXPORT_PROFILES, 'profile');
    return await this.enqueueLinkedTransfer({
      Profile: profile,
      Policy: 'atomic',
      TargetModel: targetModel,
      SourceRef: sourceRef,
      CompanyId: String(req?.CompanyId || '').trim() || undefined,
      SpecSnapshotJson: specSnapshot,
      Direction: 'export',
      FullMethod: DATA_TRANSFER_JOB_EXECUTE_EXPORT_FULL_METHOD,
    });
  }

  /**
   * Task-worker FullMethod target for queued record imports.
   * Not a public interactive RPC; TaskWorker invokes this in-process.
   */
  static async ExecuteImport(jobId: string): Promise<Record<string, unknown>> {
    return await executeImport(jobId);
  }

  /**
   * Task-worker FullMethod target for queued record exports.
   * Not a public interactive RPC; TaskWorker invokes this in-process.
   */
  static async ExecuteExport(jobId: string): Promise<Record<string, unknown>> {
    return await executeExport(jobId);
  }

  /** Persists transfer report and progress on the domain row. */
  static async FinalizeReport(req: FinalizeReportReq): Promise<void> {
    const id = String(req?.DataTransferJobId || '').trim();
    if (!id) {
      throwTaskError(
        TaskErrCode.INVALID_ARGUMENT,
        _t('DataTransferJobId is required', { scope: 'service/models/data_transfer_job' }),
      );
    }
    const report = req?.Report ?? {};
    const stats = (report?.stats ?? report?.Stats ?? {}) as Record<string, unknown>;
    const total = Number(stats.total ?? stats.Total ?? 0) || 0;
    const artifactRef = String(report?.artifact_ref ?? report?.artifactRef ?? '').trim();
    const values: Partial<DataTransferJob> = {
      ReportJson: report,
      ProgressDone: total,
      ProgressTotal: total,
    };
    if (artifactRef) {
      values.ReportRef = artifactRef;
    }
    await withTrustedTransferWrite(() => this.UpdateById(id, values as Partial<DataTransferJob>));
  }
}
