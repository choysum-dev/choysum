// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, lockRowsById } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import { listIanaTimezoneSelection } from '@/core/service/utils/datetime';
import { GrpcCode, TaskErrCode, throwTaskError } from '../error';
import { _lt, _t } from '../i18n';
import Job from './job';
import { computeNextRunAt, assertTimezone, assertCronExpr } from './_cron';
import { sanitizePayload } from './_payload';
import { requireSessionUserId } from './_session';
import {
  assertScheduleIsActiveWriteAllowed,
  loadScheduleActiveRows,
  normalizeScheduleIds,
  withScheduleIsActiveInternalWrite,
} from './_schedule_activate';

/**
 * Immediate trigger command. The job actor is the session user, not request fields
 * and not the stored SchedulerUserId.
 */
export type TriggerScheduleReq = {
  ScheduleId: string;
  PayloadOverride?: Record<string, unknown>;
};

/** Job created by an immediate schedule trigger. */
export type TriggerScheduleResp = {
  JobId: string;
};

/** Activate command envelope (gRPC: task.Schedule/Activate). */
export type ScheduleActivateReq = {
  Ids: string[];
};

/** One schedule after Activate: it can be dispatched again. */
export type ScheduleActivateRecord = {
  Id: string;
  Name: string;
  IsActive: true;
};

/** Activate result in the same order as the request Ids. */
export type ScheduleActivateResp = {
  Records: ScheduleActivateRecord[];
};

/** Deactivate command envelope (gRPC: task.Schedule/Deactivate). */
export type ScheduleDeactivateReq = {
  Ids: string[];
};

/** One schedule after Deactivate: it stays on file but is not dispatched. */
export type ScheduleDeactivateRecord = {
  Id: string;
  Name: string;
  IsActive: false;
};

/** Deactivate result in the same order as the request Ids. */
export type ScheduleDeactivateResp = {
  Records: ScheduleDeactivateRecord[];
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function sanitizeTemplate(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return sanitizePayload(value as Record<string, unknown>);
  }
  return sanitizePayload({});
}

/** Session stamps actors and sanitizes the payload template on Create/Update. */
function normalizeScheduleWriteValues(raw: unknown, creating: boolean): Record<string, unknown> {
  const values = { ...asRecord(raw) };
  const userId = requireSessionUserId(
    creating ? _t('create schedule', { scope: 'service/models/schedule' }) : _t('update schedule', { scope: 'service/models/schedule' }),
  );
  values.SchedulerUserId = userId;
  values.TriggeredByUserId = userId;
  if (creating || Object.prototype.hasOwnProperty.call(values, 'PayloadTemplateJson')) {
    values.PayloadTemplateJson = sanitizeTemplate(values.PayloadTemplateJson);
  }
  if (creating || Object.prototype.hasOwnProperty.call(values, 'TargetApp')) {
    const targetApp = String(values.TargetApp ?? '').trim();
    if (creating && !targetApp) {
      throwTaskError(TaskErrCode.INVALID_ARGUMENT, _t('TargetApp and FullMethod are required', { scope: 'service/models/schedule' }));
    }
    if (targetApp) values.TargetApp = targetApp;
  }
  if (creating || Object.prototype.hasOwnProperty.call(values, 'FullMethod')) {
    const fullMethod = String(values.FullMethod ?? '').trim();
    if (creating && !fullMethod) {
      throwTaskError(TaskErrCode.INVALID_ARGUMENT, _t('TargetApp and FullMethod are required', { scope: 'service/models/schedule' }));
    }
    if (fullMethod) values.FullMethod = fullMethod;
  }
  return values;
}

/**
 * Persistent schedule definition for creating task jobs on a cron cadence.
 */
@Model('Schedule', { application: 'task' })
export default class Schedule extends BaseModel {
  /** Whether the schedule is active. */
  @Field({
    type: 'boolean',
    default: () => true,
    index: true,
    tracking: true,
    renameFrom: 'Active',
    string: _lt('Active', { scope: 'task.model.Schedule.fields' }),
    help: _lt('Inactive schedules are not dispatched and clear Next Run At.', {
      scope: 'task.model.Schedule.fields',
    }),
  })
  IsActive: boolean;

  /** Display name of the schedule. */
  @Field({
    type: 'varchar',
    size: 200,
    notNull: true,
    translate: true,
    index: 'trigram',
    string: _lt('Name', { scope: 'task.model.Schedule.fields' }),
  })
  Name: string;

  /** Target application that owns triggered jobs. */
  @Field({
    type: 'varchar',
    size: 100,
    index: true,
    notNull: true,
    string: _lt('Target App', { scope: 'task.model.Schedule.fields' }),
  })
  TargetApp: string;

  /** Fully-qualified method invoked by triggered jobs. */
  @Field({
    type: 'varchar',
    size: 255,
    index: true,
    notNull: true,
    tracking: true,
    string: _lt('Full Method', { scope: 'task.model.Schedule.fields' }),
    help: _lt('Service method invoked when the schedule fires.', {
      scope: 'task.model.Schedule.fields',
    }),
  })
  FullMethod: string;

  /** Payload template applied to triggered jobs. */
  @Field({
    type: 'jsonobject',
    string: _lt('Payload Template', { scope: 'task.model.Schedule.fields' }),
    help: _lt('Sensitive keys are masked and oversized payloads are truncated before storage.', {
      scope: 'task.model.Schedule.fields',
    }),
  })
  PayloadTemplateJson: Record<string, unknown>;

  /** User who owns the schedule configuration. */
  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'auth.User' },
    size: 20,
    index: true,
    notNull: true,
    string: _lt('Scheduler User', { scope: 'task.model.Schedule.fields' }),
    help: _lt('Written from the session on create and update; clients cannot choose this actor.', {
      scope: 'task.model.Schedule.fields',
    }),
  })
  SchedulerUserId: string;

  /** User recorded as the trigger actor. */
  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'auth.User' },
    size: 20,
    index: true,
    notNull: true,
    string: _lt('Triggered By User', { scope: 'task.model.Schedule.fields' }),
    help: _lt('Written from the session on create and update; immediate Trigger uses the session user, not this stored value.', {
      scope: 'task.model.Schedule.fields',
    }),
  })
  TriggeredByUserId: string;

  /** Five-field cron expression. */
  @Field({
    type: 'varchar',
    size: 100,
    index: true,
    notNull: true,
    tracking: true,
    string: _lt('Cron Expression', { scope: 'task.model.Schedule.fields' }),
    help: _lt('Five-field cron (minute hour dom month dow).', {
      scope: 'task.model.Schedule.fields',
    }),
  })
  CronExpr: string;

  /** IANA timezone used to evaluate the cron expression. */
  @Field({
    type: 'selection',
    selection: () => listIanaTimezoneSelection(),
    size: 100,
    notNull: true,
    string: _lt('Timezone', { scope: 'task.model.Schedule.fields' }),
    help: _lt('IANA zone used to evaluate the cron expression.', {
      scope: 'task.model.Schedule.fields',
    }),
  })
  Timezone: string;

  /** Timeout budget applied to triggered jobs. */
  @Field({
    type: 'int',
    default: () => 0,
    string: _lt('Timeout Ms', { scope: 'task.model.Schedule.fields' }),
    help: _lt('0 uses the platform default (no timeout unless configured).', {
      scope: 'task.model.Schedule.fields',
    }),
  })
  TimeoutMs: number;

  /** Next computed run time; null when inactive or the cron has no upcoming run. */
  @Field({
    type: 'datetime',
    index: true,
    string: _lt('Next Run At', { scope: 'task.model.Schedule.fields' }),
    help: _lt('Computed from Cron Expression, Timezone, and IsActive.', {
      scope: 'task.model.Schedule.fields',
    }),
  })
  NextRunAt: Date | null;

  /** Time when the schedule last ran. */
  @Field({
    type: 'datetime',
    index: true,
    string: _lt('Last Run At', { scope: 'task.model.Schedule.fields' }),
    help: _lt('Last time the scheduler evaluated this row as due.', {
      scope: 'task.model.Schedule.fields',
    }),
  })
  LastRunAt: Date;

  /** Time when the schedule last triggered a job. */
  @Field({
    type: 'datetime',
    index: true,
    string: _lt('Last Triggered At', { scope: 'task.model.Schedule.fields' }),
    help: _lt('Last time a job was created from this schedule, including immediate Trigger.', {
      scope: 'task.model.Schedule.fields',
    }),
  })
  LastTriggeredAt: Date;

  /** Reject invalid cron expressions on Create / UpdateById. */
  @Constraint<Schedule>(['CronExpr'])
  validateCronConstraint(): void {
    try {
      this.CronExpr = assertCronExpr(this.CronExpr);
    } catch (err) {
      throwTaskError(
        TaskErrCode.INVALID_CRON,
        String((err as Error)?.message || err),
        GrpcCode.InvalidArgument,
      );
    }
  }

  /** Validate and normalize Timezone on generic Create / UpdateById paths. */
  @Constraint<Schedule>(['Timezone'])
  validateTimezoneConstraint(): void {
    this.Timezone = assertTimezone(this.Timezone);
  }

  /**
   * Persists NextRunAt from CronExpr and Timezone on Create / UpdateById.
   * Inactive schedules and expressions with no upcoming run clear NextRunAt.
   * Field reads see the merged draft (patch, then the stored row).
   */
  @Constraint<Schedule>(['IsActive', 'CronExpr', 'Timezone'])
  assignNextRunAt(): void {
    if (this.IsActive === false) {
      this.NextRunAt = null;
      return;
    }
    this.NextRunAt = computeNextRunAt(this, new Date()) ?? null;
  }

  static async Create(value: any, returnFields?: any): Promise<any> {
    return await super.Create(normalizeScheduleWriteValues(value, true) as any, returnFields);
  }

  static async CreateMany(values: any[], returnFields?: any): Promise<any> {
    const normalized = (values || []).map(row => normalizeScheduleWriteValues(row, true));
    return await super.CreateMany(normalized as any, returnFields);
  }

  static async Update(condition: any, values: any, returnFields?: any, options?: any): Promise<any> {
    const payload = normalizeScheduleWriteValues(values, false);
    await assertScheduleRowsIsActiveWriteAllowed(this, condition, payload, options);
    return await super.Update(condition, payload as any, returnFields, options);
  }

  static async UpdateById(id: string, values: any, returnFields?: any, options?: any): Promise<any> {
    const payload = normalizeScheduleWriteValues(values, false);
    await assertScheduleRowsIsActiveWriteAllowed(this, ['Id', '=', id], payload, options);
    return await super.UpdateById(id, payload as any, returnFields, options);
  }

  /**
   * Allow schedules to be dispatched again (sets IsActive=true).
   * gRPC: task.Schedule/Activate
   */
  static async Activate(req: ScheduleActivateReq): Promise<ScheduleActivateResp> {
    const ids = normalizeScheduleIds(req?.Ids);
    if (!ids.length) {
      throwTaskError(TaskErrCode.INVALID_ARGUMENT, _t('Ids is required', { scope: 'service/models/schedule' }));
    }
    await lockRowsById(this, ids);
    await loadScheduleActiveRows(ids);
    const byId = new Map<string, ScheduleActivateRecord>();
    for (const id of ids) {
      byId.set(
        id,
        await withScheduleIsActiveInternalWrite(id, async () => {
          const row = await this.Browse(id, ['Id', 'Name', 'IsActive'] as any);
          if (!row) {
            throwTaskError(
              TaskErrCode.NOT_FOUND,
              _t('schedule not found', { scope: 'service/models/schedule' }),
              GrpcCode.NotFound,
              { scheduleId: id },
            );
          }
          const updated = await this.UpdateById(id, { IsActive: true } as any, ['Id', 'Name', 'IsActive'] as any);
          return {
            Id: String((updated as Schedule).Id || id),
            Name: String((updated as Schedule).Name || (row as Schedule).Name || ''),
            IsActive: true as const,
          };
        }),
      );
    }
    return { Records: ids.map(id => byId.get(id)!) };
  }

  /**
   * Keep schedules on file but stop dispatching them (sets IsActive=false).
   * gRPC: task.Schedule/Deactivate
   */
  static async Deactivate(req: ScheduleDeactivateReq): Promise<ScheduleDeactivateResp> {
    const ids = normalizeScheduleIds(req?.Ids);
    if (!ids.length) {
      throwTaskError(TaskErrCode.INVALID_ARGUMENT, _t('Ids is required', { scope: 'service/models/schedule' }));
    }
    await lockRowsById(this, ids);
    await loadScheduleActiveRows(ids);
    const byId = new Map<string, ScheduleDeactivateRecord>();
    for (const id of ids) {
      byId.set(
        id,
        await withScheduleIsActiveInternalWrite(id, async () => {
          const row = await this.Browse(id, ['Id', 'Name', 'IsActive'] as any);
          if (!row) {
            throwTaskError(
              TaskErrCode.NOT_FOUND,
              _t('schedule not found', { scope: 'service/models/schedule' }),
              GrpcCode.NotFound,
              { scheduleId: id },
            );
          }
          const updated = await this.UpdateById(id, { IsActive: false } as any, ['Id', 'Name', 'IsActive'] as any);
          return {
            Id: String((updated as Schedule).Id || id),
            Name: String((updated as Schedule).Name || (row as Schedule).Name || ''),
            IsActive: false as const,
          };
        }),
      );
    }
    return { Records: ids.map(id => byId.get(id)!) };
  }

  /**
   * Triggers a schedule immediately and returns the created job id.
   * Requires a session. Stored SchedulerUserId is not used as the job actor.
   */
  static async TriggerSchedule(req: TriggerScheduleReq): Promise<TriggerScheduleResp> {
    const scheduleId = String(req?.ScheduleId || '').trim();
    if (!scheduleId) {
      throwTaskError(TaskErrCode.INVALID_ARGUMENT, _t('ScheduleId is required', { scope: 'service/models/schedule' }));
    }
    requireSessionUserId(_t('trigger schedule', { scope: 'service/models/schedule' }));
    const schedule = await this.Browse(scheduleId);
    if (!schedule) {
      throwTaskError(TaskErrCode.NOT_FOUND, _t('schedule not found', { scope: 'service/models/schedule' }), GrpcCode.NotFound, {
        scheduleId,
      });
    }
    if (schedule.IsActive === false) {
      throwTaskError(
        TaskErrCode.SCHEDULE_INACTIVE,
        _t('inactive schedules cannot be triggered', { scope: 'service/models/schedule' }),
        GrpcCode.FailedPrecondition,
        { scheduleId },
      );
    }
    const payload = (req?.PayloadOverride ?? schedule.PayloadTemplateJson ?? {}) as Record<string, unknown>;
    const timeoutMs = typeof schedule.TimeoutMs === 'number' && schedule.TimeoutMs > 0 ? schedule.TimeoutMs : 0;
    const job = await Job.EnqueueJob({
      TargetApp: schedule.TargetApp,
      FullMethod: schedule.FullMethod,
      Payload: payload,
      RunAfter: new Date(),
      MaxAttempts: 0,
      TimeoutMs: timeoutMs,
    });
    await this.UpdateById(scheduleId, { LastTriggeredAt: new Date(), LastRunAt: new Date() });
    return { JobId: job.Id };
  }
}

/**
 * After create, IsActive flips only via Activate/Deactivate.
 */
async function assertScheduleRowsIsActiveWriteAllowed(
  model: typeof Schedule,
  condition: any,
  values: Record<string, unknown>,
  options?: any,
): Promise<void> {
  if (!Object.prototype.hasOwnProperty.call(values, 'IsActive')) return;
  const rows = await model.Search(condition, { ...options, fields: ['Id', 'IsActive'] });
  for (const row of rows || []) {
    const currentId = String((row as { Id?: unknown }).Id || '').trim();
    if (!currentId) continue;
    assertScheduleIsActiveWriteAllowed({
      currentId,
      nextIsActive: values.IsActive,
      prevActive: Boolean((row as { IsActive?: unknown }).IsActive),
    });
  }
}
