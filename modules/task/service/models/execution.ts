// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, SqlCompute } from '@/core/service';
import { GrpcCode, TaskErrCode, throwTaskError } from '../error';
import { _lt, _t } from '../i18n';

const JOB_STATUSES = [
  { value: 'queued', label: _lt('Queued', { scope: 'task.model.JobExecution.fields' }) },
  { value: 'dispatching', label: _lt('Dispatching', { scope: 'task.model.JobExecution.fields' }) },
  { value: 'running', label: _lt('Running', { scope: 'task.model.JobExecution.fields' }) },
  { value: 'succeeded', label: _lt('Succeeded', { scope: 'task.model.JobExecution.fields' }) },
  { value: 'failed', label: _lt('Failed', { scope: 'task.model.JobExecution.fields' }) },
  { value: 'cancelled', label: _lt('Cancelled', { scope: 'task.model.JobExecution.fields' }) },
];

function rejectExecutionWrite(): never {
  throwTaskError(
    TaskErrCode.EXECUTION_WRITE_FORBIDDEN,
    _t('job execution rows are maintained by the task worker', { scope: 'service/models/execution' }),
    GrpcCode.FailedPrecondition,
  );
}

/**
 * Runtime execution snapshot for a background job.
 * Schema follows this model; the Go worker inserts and updates rows.
 * Soft-delete stays off so retention GC can hard-delete by job_id.
 */
@Model('JobExecution', { application: 'task', tableName: 'task_job_execution', softDelete: false })
export default class JobExecution extends BaseModel {
  /**
   * Chrome title: FullMethod · Status.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'task.model.JobExecution.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<JobExecution>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!(' · ', this.$sql.field('FullMethod'), this.$sql.field('Status'));
  }

  /** Related job identifier. One execution row per job. */
  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'task.Job' },
    size: 64,
    notNull: true,
    unique: true,
    string: _lt('Job', { scope: 'task.model.JobExecution.fields' }),
  })
  JobId: string;

  /** Current execution status. */
  @Field({
    type: 'selection',
    selection: JOB_STATUSES,
    size: 32,
    index: true,
    string: _lt('Status', { scope: 'task.model.JobExecution.fields' }),
  })
  Status: string;

  /** Current lease owner for the executing worker. */
  @Field({
    type: 'varchar',
    size: 128,
    copy: false,
    string: _lt('Lease Owner', { scope: 'task.model.JobExecution.fields' }),
  })
  LeaseOwner: string;

  /** Lease expiration time for the current worker. */
  @Field({
    type: 'datetime',
    index: true,
    copy: false,
    string: _lt('Lease Until', { scope: 'task.model.JobExecution.fields' }),
  })
  LeaseUntil: Date;

  /** Attempt number for the execution. */
  @Field({
    type: 'int',
    default: () => 0,
    string: _lt('Attempt', { scope: 'task.model.JobExecution.fields' }),
  })
  Attempt: number;

  /** User who scheduled the job. */
  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'auth.User' },
    size: 20,
    index: true,
    string: _lt('Scheduler User', { scope: 'task.model.JobExecution.fields' }),
  })
  SchedulerUserId: string;

  /** User who triggered the job. */
  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'auth.User' },
    size: 20,
    index: true,
    string: _lt('Triggered By User', { scope: 'task.model.JobExecution.fields' }),
  })
  TriggeredByUserId: string;

  /** Fully-qualified method executed by the job. */
  @Field({
    type: 'varchar',
    size: 255,
    index: true,
    string: _lt('Full Method', { scope: 'task.model.JobExecution.fields' }),
  })
  FullMethod: string;

  /** Stored job payload. */
  @Field({
    type: 'jsonobject',
    string: _lt('Payload', { scope: 'task.model.JobExecution.fields' }),
  })
  PayloadJson: Record<string, unknown>;

  /** Stored job result payload. */
  @Field({
    type: 'jsonobject',
    string: _lt('Result', { scope: 'task.model.JobExecution.fields' }),
  })
  ResultJson: Record<string, unknown>;

  /** Hash of the stored result payload. */
  @Field({
    type: 'varchar',
    size: 128,
    string: _lt('Result Hash', { scope: 'task.model.JobExecution.fields' }),
  })
  ResultHash: string;

  /** Whether the stored result payload was truncated. */
  @Field({
    type: 'boolean',
    default: () => false,
    string: _lt('Result Truncated', { scope: 'task.model.JobExecution.fields' }),
  })
  ResultTruncated: boolean;

  /** Stored execution error payload. */
  @Field({
    type: 'jsonobject',
    string: _lt('Error', { scope: 'task.model.JobExecution.fields' }),
  })
  ErrorJson: Record<string, unknown>;

  /** Hash of the stored error payload. */
  @Field({
    type: 'varchar',
    size: 128,
    string: _lt('Error Hash', { scope: 'task.model.JobExecution.fields' }),
  })
  ErrorHash: string;

  /** Whether the stored error payload was truncated. */
  @Field({
    type: 'boolean',
    default: () => false,
    string: _lt('Error Truncated', { scope: 'task.model.JobExecution.fields' }),
  })
  ErrorTruncated: boolean;

  /** Time when the execution was cancelled. */
  @Field({
    type: 'datetime',
    index: true,
    string: _lt('Cancelled At', { scope: 'task.model.JobExecution.fields' }),
  })
  CancelledAt: Date;

  /** Time when the execution started. */
  @Field({
    type: 'datetime',
    index: true,
    string: _lt('Started At', { scope: 'task.model.JobExecution.fields' }),
  })
  StartedAt: Date;

  /** Time when the execution finished. */
  @Field({
    type: 'datetime',
    index: true,
    string: _lt('Finished At', { scope: 'task.model.JobExecution.fields' }),
  })
  FinishedAt: Date;

  static async Create(_value?: any, _returnFields?: any): Promise<any> {
    rejectExecutionWrite();
  }

  static async CreateMany(_values?: any[], _returnFields?: any): Promise<any> {
    rejectExecutionWrite();
  }

  static async Update(_condition?: any, _values?: any, _returnFields?: any, _options?: any): Promise<any> {
    rejectExecutionWrite();
  }

  static async UpdateById(_id?: string, _values?: any, _returnFields?: any, _options?: any): Promise<any> {
    rejectExecutionWrite();
  }

  static async Delete(_condition?: any, _options?: any): Promise<any> {
    rejectExecutionWrite();
  }

  static async DeleteById(_id?: string, _options?: any): Promise<any> {
    rejectExecutionWrite();
  }
}
