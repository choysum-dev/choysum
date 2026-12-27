// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, SqlCompute } from '@/core/service';
import type { FieldSelection, RowOrProjected } from '@/core/service/api/selection';
import type { SearchOptions, QueryCondition, OrderBy, UntypedQueryCondition } from '@/core/service/api/query';
import { condition } from '@/core/service/api/query';
import { normalizeOffset } from '@/core/service/utils/normalization';
import { toDate } from '@/core/service/utils/datetime';
import { getBackendEnvPositiveInt } from '@/core/service/runtime/env/backend_env';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { GrpcCode, TaskErrCode, throwTaskError } from '../error';
import { _lt, _t } from '../i18n';
import { clampLimit } from './_limit';
import { sanitizePayload } from './_payload';
import { requireSessionUserId } from './_session';
import { isTrustedJobLifecycleWrite, withTrustedJobLifecycleWrite } from './_lifecycle_write';
import JobExecution from './execution';
import DataTransferJob from './data_transfer_job';

/**
 * Command envelope for creating a queued job.
 * SchedulerUserId and TriggeredByUserId are not accepted; both are the session user.
 */
export type EnqueueJobReq = {
  TargetApp: string;
  FullMethod: string;
  Payload?: Record<string, unknown>;
  RunAfter?: string | number | Date;
  MaxAttempts?: number;
  TimeoutMs?: number;
};

/**
 * Command envelope for cancelling a queued or dispatching job.
 */
export type CancelJobReq = {
  JobId: string;
  Reason?: string;
};

/**
 * Supported lifecycle states for queued jobs.
 */
type JobStatus = 'queued' | 'dispatching' | 'succeeded' | 'failed' | 'cancelled';

const JOB_STATUSES: Array<{ value: JobStatus; label: ReturnType<typeof _lt> }> = [
  { value: 'queued', label: _lt('Queued', { scope: 'task.model.Job.fields' }) },
  { value: 'dispatching', label: _lt('Dispatching', { scope: 'task.model.Job.fields' }) },
  { value: 'succeeded', label: _lt('Succeeded', { scope: 'task.model.Job.fields' }) },
  { value: 'failed', label: _lt('Failed', { scope: 'task.model.Job.fields' }) },
  { value: 'cancelled', label: _lt('Cancelled', { scope: 'task.model.Job.fields' }) },
];

/**
 * Filter and pagination options for paged job listing.
 */
type ListJobsParams = {
  TargetApp?: string;
  FullMethod?: string;
  Statuses?: JobStatus[];
  SchedulerUserId?: string;
  TriggeredByUserId?: string;
  CreatedAtGte?: string | number | Date;
  CreatedAtLt?: string | number | Date;
  RunAfterGte?: string | number | Date;
  RunAfterLt?: string | number | Date;
  limit?: number;
  offset?: number;
  orderBy?: OrderBy<Job> | OrderBy<Job>[];
  fields?: FieldSelection<Job>;
};

const JOB_WORKER_FIELDS = [
  'Status',
  'Attempt',
  'CancelRequestedAt',
  'CancelledAt',
  'FinishedAt',
  'LastErrorJson',
  'LastErrorHash',
  'LastErrorTruncated',
  'ResultJson',
  'ResultHash',
  'ResultTruncated',
  'SchedulerUserId',
  'TriggeredByUserId',
] as const;

const JOB_QUEUED_EDIT_FIELDS = ['TargetApp', 'FullMethod', 'PayloadJson', 'RunAfter', 'MaxAttempts', 'TimeoutMs'] as const;
const JOB_CANCEL_LIFECYCLE_FIELDS = ['Status', 'CancelRequestedAt', 'CancelledAt', 'FinishedAt', 'LastErrorJson'] as const;

/** Rejects CancelJob writes that include keys outside the lifecycle columns. */
export function assertJobCancelLifecycleValues(values: Record<string, unknown> | null | undefined): void {
  for (const field of Object.keys(values || {})) {
    if (!(JOB_CANCEL_LIFECYCLE_FIELDS as readonly string[]).includes(field)) {
      throwTaskError(
        TaskErrCode.JOB_WRITE_FORBIDDEN,
        _t('job worker fields cannot be updated interactively', { scope: 'service/models/job' }),
        GrpcCode.FailedPrecondition,
        { field },
      );
    }
  }
}

function hasOwn(values: Record<string, unknown> | null | undefined, key: string): boolean {
  return Boolean(values) && Object.prototype.hasOwnProperty.call(values, key);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function touchesQueuedEditFields(raw: unknown): boolean {
  const values = asRecord(raw);
  return JOB_QUEUED_EDIT_FIELDS.some(field => hasOwn(values, field));
}

function isEmptyJobUpdateCondition(condition: unknown): boolean {
  return condition == null || (Array.isArray(condition) && condition.length === 0);
}

function assertJobUpdateCondition(condition: unknown): void {
  if (!isEmptyJobUpdateCondition(condition)) return;
  throwTaskError(
    TaskErrCode.INVALID_ARGUMENT,
    _t('job update condition is required', { scope: 'service/models/job' }),
  );
}

function withQueuedStatus(condition: any): any {
  return { And: [condition, ['Status', '=', 'queued']] };
}

function sanitizePayloadValue(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return sanitizePayload(value as Record<string, unknown>);
  }
  return sanitizePayload({});
}

function defaultMaxAttempts(): number {
  return getBackendEnvPositiveInt('CHOYSUM_TASK_DEFAULT_MAX_ATTEMPTS', 1);
}

/** Stamp enqueue invariants onto a generic Job.Create payload. */
function normalizeJobCreateValues(raw: unknown): Record<string, unknown> {
  const values = { ...asRecord(raw) };
  const userId = requireSessionUserId(_t('enqueue job', { scope: 'service/models/job' }));
  const targetApp = String(values.TargetApp ?? '').trim();
  const fullMethod = String(values.FullMethod ?? '').trim();
  if (!targetApp || !fullMethod) {
    throwTaskError(TaskErrCode.INVALID_ARGUMENT, _t('TargetApp and FullMethod are required', { scope: 'service/models/job' }));
  }
  const maxAttempts = values.MaxAttempts;
  const timeoutMs = values.TimeoutMs;
  values.TargetApp = targetApp;
  values.FullMethod = fullMethod;
  values.PayloadJson = sanitizePayloadValue(values.PayloadJson ?? values.Payload);
  delete values.Payload;
  values.SchedulerUserId = userId;
  values.TriggeredByUserId = userId;
  values.Status = 'queued';
  values.Attempt = 0;
  values.RunAfter = toDate(values.RunAfter as any) ?? new Date();
  values.MaxAttempts = typeof maxAttempts === 'number' && maxAttempts > 0 ? maxAttempts : defaultMaxAttempts();
  values.TimeoutMs = typeof timeoutMs === 'number' && timeoutMs >= 0 ? timeoutMs : 0;
  delete values.CancelRequestedAt;
  delete values.CancelledAt;
  delete values.FinishedAt;
  delete values.LastErrorJson;
  delete values.LastErrorHash;
  delete values.LastErrorTruncated;
  delete values.ResultJson;
  delete values.ResultHash;
  delete values.ResultTruncated;
  return values;
}

function assertJobInteractiveUpdate(existing: { Status?: string } | null | undefined, raw: unknown): Record<string, unknown> {
  const values = { ...asRecord(raw) };
  if (!existing) {
    throwTaskError(TaskErrCode.NOT_FOUND, _t('job not found', { scope: 'service/models/job' }), GrpcCode.NotFound);
  }
  if (isTrustedJobLifecycleWrite()) {
    if (hasOwn(values, 'PayloadJson')) values.PayloadJson = sanitizePayloadValue(values.PayloadJson);
    return values;
  }
  for (const field of JOB_WORKER_FIELDS) {
    if (hasOwn(values, field)) {
      throwTaskError(
        TaskErrCode.JOB_WRITE_FORBIDDEN,
        _t('job worker fields cannot be updated interactively', { scope: 'service/models/job' }),
        GrpcCode.FailedPrecondition,
        { field },
      );
    }
  }
  const status = String(existing.Status || '').trim();
  const queued = status === 'queued';
  for (const field of Object.keys(values)) {
    if ((JOB_QUEUED_EDIT_FIELDS as readonly string[]).includes(field) && !queued) {
      throwTaskError(
        TaskErrCode.JOB_WRITE_FORBIDDEN,
        _t('only queued jobs can change enqueue fields', { scope: 'service/models/job' }),
        GrpcCode.FailedPrecondition,
        { field, status },
      );
    }
  }
  if (hasOwn(values, 'TargetApp')) {
    const targetApp = String(values.TargetApp ?? '').trim();
    if (!targetApp) {
      throwTaskError(TaskErrCode.INVALID_ARGUMENT, _t('TargetApp and FullMethod are required', { scope: 'service/models/job' }));
    }
    values.TargetApp = targetApp;
  }
  if (hasOwn(values, 'FullMethod')) {
    const fullMethod = String(values.FullMethod ?? '').trim();
    if (!fullMethod) {
      throwTaskError(TaskErrCode.INVALID_ARGUMENT, _t('TargetApp and FullMethod are required', { scope: 'service/models/job' }));
    }
    values.FullMethod = fullMethod;
  }
  if (hasOwn(values, 'PayloadJson')) values.PayloadJson = sanitizePayloadValue(values.PayloadJson);
  if (hasOwn(values, 'RunAfter')) values.RunAfter = toDate(values.RunAfter as any) ?? values.RunAfter;
  if (hasOwn(values, 'MaxAttempts')) {
    const maxAttempts = values.MaxAttempts;
    values.MaxAttempts = typeof maxAttempts === 'number' && maxAttempts > 0 ? maxAttempts : defaultMaxAttempts();
  }
  if (hasOwn(values, 'TimeoutMs')) {
    const timeoutMs = values.TimeoutMs;
    values.TimeoutMs = typeof timeoutMs === 'number' && timeoutMs >= 0 ? timeoutMs : 0;
  }
  return values;
}

/** Builds a search condition from paged job list parameters. */
function buildJobCondition(params: ListJobsParams): QueryCondition<Job> | [] {
  const and: UntypedQueryCondition[] = [];
  if (params.TargetApp) and.push(['TargetApp', '=', params.TargetApp]);
  if (params.FullMethod) and.push(['FullMethod', '=', params.FullMethod]);
  if (params.Statuses && params.Statuses.length > 0) and.push(['Status', 'in', params.Statuses]);
  if (params.SchedulerUserId) and.push(['SchedulerUserId', '=', params.SchedulerUserId]);
  if (params.TriggeredByUserId) and.push(['TriggeredByUserId', '=', params.TriggeredByUserId]);

  const createdAtGte = toDate(params.CreatedAtGte);
  const createdAtLt = toDate(params.CreatedAtLt);
  const runAfterGte = toDate(params.RunAfterGte);
  const runAfterLt = toDate(params.RunAfterLt);

  if (createdAtGte) and.push(['CreatedAt', '>=', createdAtGte]);
  if (createdAtLt) and.push(['CreatedAt', '<', createdAtLt]);
  if (runAfterGte) and.push(['RunAfter', '>=', runAfterGte]);
  if (runAfterLt) and.push(['RunAfter', '<', runAfterLt]);

  if (and.length === 0) return [];
  return condition<Job>({ And: and });
}

/**
 * Persistent queued background job definition.
 */
@Model('Job', { application: 'task' })
export default class Job extends BaseModel {
  /**
   * Chrome title: FullMethod · Status.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'task.model.Job.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<Job>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!(' · ', this.$sql.field('FullMethod'), this.$sql.field('Status'));
  }

  /** Target application that owns the job. */
  @Field({
    type: 'varchar',
    size: 100,
    index: true,
    notNull: true,
    string: _lt('Target App', { scope: 'task.model.Job.fields' }),
  })
  TargetApp: string;

  /** Fully-qualified method invoked by the job. */
  @Field({
    type: 'varchar',
    size: 255,
    index: true,
    notNull: true,
    string: _lt('Full Method', { scope: 'task.model.Job.fields' }),
    help: _lt('Service method executed by this queued job.', {
      scope: 'task.model.Job.fields',
    }),
  })
  FullMethod: string;

  /** Sanitized job payload. */
  @Field({
    type: 'jsonobject',
    string: _lt('Payload', { scope: 'task.model.Job.fields' }),
    help: _lt('Sensitive keys are masked and oversized payloads are truncated before storage.', {
      scope: 'task.model.Job.fields',
    }),
  })
  PayloadJson: Record<string, unknown>;

  /** User who scheduled the job. */
  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'auth.User' },
    size: 20,
    index: true,
    notNull: true,
    string: _lt('Scheduler User', { scope: 'task.model.Job.fields' }),
    help: _lt('Written from the session on enqueue; clients cannot choose this actor.', {
      scope: 'task.model.Job.fields',
    }),
  })
  SchedulerUserId: string;

  /** User who triggered the job. */
  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'auth.User' },
    size: 20,
    index: true,
    notNull: true,
    string: _lt('Triggered By User', { scope: 'task.model.Job.fields' }),
    help: _lt('Written from the session on enqueue; clients cannot choose this actor.', {
      scope: 'task.model.Job.fields',
    }),
  })
  TriggeredByUserId: string;

  /** Current queue status. */
  @Field({
    type: 'selection',
    selection: JOB_STATUSES,
    size: 20,
    index: true,
    notNull: true,
    default: () => 'queued',
    string: _lt('Status', { scope: 'task.model.Job.fields' }),
  })
  Status: JobStatus;

  /** Earliest time the job may run. */
  @Field({
    type: 'datetime',
    index: true,
    notNull: true,
    string: _lt('Run After', { scope: 'task.model.Job.fields' }),
    help: _lt('Job will not run before this time.', {
      scope: 'task.model.Job.fields',
    }),
  })
  RunAfter: Date;

  /** Current attempt count. */
  @Field({
    type: 'int',
    default: () => 0,
    string: _lt('Attempt', { scope: 'task.model.Job.fields' }),
  })
  Attempt: number;

  /** Maximum attempt count before the job stops retrying. */
  @Field({
    type: 'int',
    default: () => 1,
    string: _lt('Max Attempts', { scope: 'task.model.Job.fields' }),
    help: _lt('Maximum total attempts including the first run.', {
      scope: 'task.model.Job.fields',
    }),
  })
  MaxAttempts: number;

  /** Per-job timeout budget in milliseconds. */
  @Field({
    type: 'int',
    default: () => 0,
    string: _lt('Timeout Ms', { scope: 'task.model.Job.fields' }),
    help: _lt('0 uses the platform default (no timeout unless configured).', {
      scope: 'task.model.Job.fields',
    }),
  })
  TimeoutMs: number;

  /** Time when cancellation was requested. */
  @Field({
    type: 'datetime',
    index: true,
    string: _lt('Cancel Requested At', { scope: 'task.model.Job.fields' }),
  })
  CancelRequestedAt: Date;

  /** Time when the job was cancelled. */
  @Field({
    type: 'datetime',
    index: true,
    string: _lt('Cancelled At', { scope: 'task.model.Job.fields' }),
  })
  CancelledAt: Date;

  /** Time when the job finished. */
  @Field({
    type: 'datetime',
    index: true,
    string: _lt('Finished At', { scope: 'task.model.Job.fields' }),
  })
  FinishedAt: Date;

  /** Last execution error payload. */
  @Field({
    type: 'jsonobject',
    string: _lt('Last Error', { scope: 'task.model.Job.fields' }),
  })
  LastErrorJson: Record<string, unknown>;

  /** Hash of the last execution error payload. */
  @Field({
    type: 'varchar',
    size: 128,
    string: _lt('Last Error Hash', { scope: 'task.model.Job.fields' }),
  })
  LastErrorHash: string;

  /** Whether the last error payload was truncated. */
  @Field({
    type: 'boolean',
    default: () => false,
    string: _lt('Last Error Truncated', { scope: 'task.model.Job.fields' }),
  })
  LastErrorTruncated: boolean;

  /** Last execution result payload. */
  @Field({
    type: 'jsonobject',
    string: _lt('Result', { scope: 'task.model.Job.fields' }),
  })
  ResultJson: Record<string, unknown>;

  /** Hash of the last execution result payload. */
  @Field({
    type: 'varchar',
    size: 128,
    string: _lt('Result Hash', { scope: 'task.model.Job.fields' }),
  })
  ResultHash: string;

  /** Whether the last result payload was truncated. */
  @Field({
    type: 'boolean',
    default: () => false,
    string: _lt('Result Truncated', { scope: 'task.model.Job.fields' }),
  })
  ResultTruncated: boolean;

  /** Runtime execution snapshot for this job. */
  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => JobExecution, inverseField: 'JobId' },
    string: _lt('Execution', { scope: 'task.model.Job.fields' }),
  })
  Executions?: JobExecution[];

  static async Create(value: any, returnFields?: any): Promise<any> {
    return await super.Create(normalizeJobCreateValues(value) as any, returnFields);
  }

  static async CreateMany(values: any[], returnFields?: any): Promise<any> {
    const normalized = (values || []).map(row => normalizeJobCreateValues(row));
    return await super.CreateMany(normalized as any, returnFields);
  }

  static async Update(condition: any, values: any, returnFields?: any, options?: any): Promise<any> {
    assertJobUpdateCondition(condition);
    if (isTrustedJobLifecycleWrite()) {
      return await super.Update(condition, assertJobInteractiveUpdate({ Status: 'queued' }, values) as any, returnFields, options);
    }
    const rows = await this.Search(condition, { fields: ['Id', 'Status'] as any });
    for (const row of rows || []) {
      assertJobInteractiveUpdate(row, values);
    }
    const sanitized = rows?.length ? assertJobInteractiveUpdate(rows[0], values) : assertJobInteractiveUpdate({ Status: 'queued' }, values);
    const writeCondition = touchesQueuedEditFields(values) ? withQueuedStatus(condition) : condition;
    const updated = await super.Update(writeCondition, sanitized as any, returnFields, options);
    if (touchesQueuedEditFields(values) && rows?.length && (!updated || updated.length === 0)) {
      throwTaskError(
        TaskErrCode.JOB_WRITE_FORBIDDEN,
        _t('only queued jobs can change enqueue fields', { scope: 'service/models/job' }),
        GrpcCode.FailedPrecondition,
      );
    }
    return updated;
  }

  static async UpdateById(id: string, values: any, returnFields?: any, options?: any): Promise<any> {
    const existing = await this.Browse(id, ['Id', 'Status'] as any);
    const sanitized = assertJobInteractiveUpdate(existing, values);
    if (!isTrustedJobLifecycleWrite() && touchesQueuedEditFields(values)) {
      const updated = await super.Update(withQueuedStatus(['Id', '=', id]), sanitized as any, returnFields, options);
      if (!updated?.length) {
        throwTaskError(
          TaskErrCode.JOB_WRITE_FORBIDDEN,
          _t('only queued jobs can change enqueue fields', { scope: 'service/models/job' }),
          GrpcCode.FailedPrecondition,
          { jobId: id },
        );
      }
      return updated[0];
    }
    return await super.UpdateById(id, sanitized as any, returnFields, options);
  }

  /** Creates a queued job with sanitized payload data. Actor ids come from the session, not the request. */
  static async EnqueueJob(req: EnqueueJobReq): Promise<Job> {
    return (await this.Create({
      TargetApp: req?.TargetApp,
      FullMethod: req?.FullMethod,
      PayloadJson: req?.Payload ?? {},
      RunAfter: req?.RunAfter,
      MaxAttempts: req?.MaxAttempts,
      TimeoutMs: req?.TimeoutMs,
    } as any)) as Job;
  }

  /** Loads a single job by identifier. */
  static async GetJob<F extends FieldSelection<Job> | undefined = undefined>(
    jobId: string,
    fields?: F
  ): Promise<RowOrProjected<Job, F>> {
    return await this.Browse(jobId, fields);
  }

  /** Lists jobs using a raw query condition. */
  static async ListJobs<F extends FieldSelection<Job> | undefined = undefined>(
    condition: QueryCondition<Job> | [] = [],
    options?: Omit<SearchOptions<Job>, 'fields'> & { fields?: F }
  ): Promise<Array<RowOrProjected<Job, F>>> {
    return await this.Search(condition, options);
  }

  /** Lists jobs with filter, pagination, and total-count metadata. */
  static async ListJobsPaged<F extends FieldSelection<Job> | undefined = undefined>(
    params: Omit<ListJobsParams, 'fields'> & { fields?: F } = {}
  ): Promise<{ items: Array<RowOrProjected<Job, F>>; total: number; limit: number; offset: number }> {
    const condition = buildJobCondition(params);
    const limit = clampLimit(params.limit, 50, 500);
    const offset = normalizeOffset(params.offset);
    const orderBy = params.orderBy ?? ({ field: 'CreatedAt', order: 'desc' } as OrderBy<Job>);

    const items = await this.Search(condition, {
      limit,
      offset,
      orderBy,
      fields: params.fields,
    });
    const total = Number(await this.Count(condition)) || 0;
    return { items, total, limit, offset };
  }

  /** Cancels a queued job or requests cancellation for a running one. */
  static async CancelJob(req: CancelJobReq): Promise<Job> {
    const jobId = String(req?.JobId || '').trim();
    if (!jobId) {
      throwTaskError(TaskErrCode.INVALID_ARGUMENT, _t('JobId is required', { scope: 'service/models/job' }));
    }
    const existing = await this.Browse(jobId, ['Id', 'Status']);
    if (!existing) {
      throwTaskError(TaskErrCode.NOT_FOUND, _t('job not found', { scope: 'service/models/job' }), GrpcCode.NotFound, { jobId });
    }
    const status = String(existing.Status || '').trim();
    if (status !== 'queued' && status !== 'dispatching') {
      throwTaskError(
        TaskErrCode.JOB_NOT_CANCELLABLE,
        _t('only queued or dispatching jobs can be cancelled', { scope: 'service/models/job' }),
        GrpcCode.FailedPrecondition,
        { jobId, status },
      );
    }
    const now = new Date();
    const values: Partial<Job> = {};
    if (status === 'queued') {
      values.Status = 'cancelled';
      values.CancelledAt = now;
      values.FinishedAt = now;
    } else {
      values.CancelRequestedAt = now;
    }
    const reason = String(req?.Reason || '').trim();
    if (reason) {
      values.LastErrorJson = { reason };
    }
    assertJobCancelLifecycleValues(values as Record<string, unknown>);
    return (await withTrustedJobLifecycleWrite(() => this.UpdateById(jobId, values))) as Job;
  }

  static async Delete(condition?: any, options?: any): Promise<any> {
    const rows = await this.Search(condition, { fields: ['Id'] as any });
    await assertJobHasNoTransferLedger((rows || []).map(row => String(row?.Id || '').trim()).filter(Boolean));
    return await super.Delete(condition, options);
  }

  static async DeleteById(id: string, options?: any): Promise<any> {
    const jobId = String(id || '').trim();
    if (jobId) await assertJobHasNoTransferLedger([jobId]);
    return await super.DeleteById(id, options);
  }
}

async function assertJobHasNoTransferLedger(jobIds: string[]): Promise<void> {
  if (!jobIds.length) return;
  // Job has no company field; look up any linked ledger even when it belongs to
  // a company outside the caller's enabled set.
  const linked = await withPermissionGraphBypass(() =>
    DataTransferJob.Search(['JobId', 'in', jobIds] as any, {
      fields: ['Id', 'JobId'] as any,
      limit: 1,
    }),
  );
  if (linked?.length) {
    throwTaskError(
      TaskErrCode.JOB_WRITE_FORBIDDEN,
      _t('cannot delete a job that still has a data transfer ledger', { scope: 'service/models/job' }),
      GrpcCode.FailedPrecondition,
      { jobId: jobIds[0] },
    );
  }
}
