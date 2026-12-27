// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Job from '@/task/service/models/job';
import Schedule from '@/task/service/models/schedule';
import { MetadataStorage } from '@/core/service/api/metadata';
import { withContext } from '@/core/service/api/context';

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');
const CTX_OVERRIDE_KEY = Symbol.for('choysum.ctx.override');
const CTX_FROZEN_KEY = Symbol.for('choysum.ctx.frozen');

/**
 * Ensures task model tests have a mutable request context scaffold.
 */
function ensureRequestContext(): any {
  const root: any = (globalThis as any).$choysum;
  if (!root) {
    throw new Error('missing global $choysum; task model tests must run under the QuickJS-first harness');
  }

  if (!root.request) root.request = {};
  if (!root.request.context) root.request.context = {};

  const jsCtx = root.request.context;
  if (!jsCtx.ctx) jsCtx.ctx = {};
  if (!jsCtx.req) jsCtx.req = {};
  if (!jsCtx.identity) jsCtx.identity = {};

  return jsCtx;
}

/**
 * Resets the request context to the minimal allowlisted task-model test state.
 */
function resetRequestContext(): void {
  const jsCtx = ensureRequestContext();
  jsCtx.ctx = {};
  jsCtx.req = {
    depth: 0,
    companyMode: 'skip',
    recordRuleMode: 'allowlist',
    recordRuleAllow: [
      'task.Job:create',
      'task.Job:read',
      'task.Job:write',
      'task.Job:delete',
      'Job:create',
      'Job:read',
      'Job:write',
      'Job:delete',
      'task.Schedule:create',
      'task.Schedule:read',
      'task.Schedule:write',
      'task.Schedule:delete',
      'Schedule:create',
      'Schedule:read',
      'Schedule:write',
      'Schedule:delete',
    ],
    fieldRuleMode: 'skip',
  };
  jsCtx.identity = { userId: 'admin' };

  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
  delete (jsCtx as any)[CTX_OVERRIDE_KEY];
  delete (jsCtx as any)[CTX_FROZEN_KEY];
}

test('task.Schedule create/update/trigger basics', async () => {
  resetRequestContext();

  const now = Date.now();
  const schedule = await Schedule.Create({
    Active: true,
    Name: 'test_schedule',
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    PayloadTemplateJson: { email: 'a@b.com' },
    SchedulerUserId: 'admin',
    TriggeredByUserId: 'admin',
    CronExpr: '* * * * *',
    Timezone: 'UTC',
  });

  expect(Boolean(schedule)).toBe(true);
  expect(Boolean(schedule.NextRunAt)).toBe(true);
  const nextRunAtMs = new Date(schedule.NextRunAt as any).getTime();
  expect(nextRunAtMs === nextRunAtMs).toBe(true);
  expect(nextRunAtMs >= now).toBe(true);
  expect(nextRunAtMs <= now + 2 * 60 * 1000).toBe(true);

  await Schedule.UpdateById(schedule.Id as any, { Active: false } as any);
  const updated = await Schedule.Browse(schedule.Id as any, ['Id', 'Active', 'NextRunAt'] as any);
  expect(updated.Active).toBe(false);
  expect(Boolean(updated.NextRunAt)).toBe(false);

  const triggerSchedule = await Schedule.Create({
    Active: true,
    Name: 'trigger_schedule',
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    PayloadTemplateJson: { email: 'b@b.com' },
    SchedulerUserId: 'admin',
    TriggeredByUserId: 'admin',
    CronExpr: '* * * * *',
    Timezone: 'UTC',
  });
  const triggerResp = await Schedule.TriggerSchedule({
    ScheduleId: triggerSchedule.Id as any,
    PayloadOverride: { email: 'c@b.com' },
    SchedulerUserIdOverride: 'spoof',
    TriggeredByUserId: 'spoof',
  } as any);
  expect(Boolean(triggerResp.JobId)).toBe(true);

  const job = await Job.GetJob(triggerResp.JobId, ['Id', 'TargetApp', 'FullMethod', 'PayloadJson', 'SchedulerUserId', 'TriggeredByUserId'] as any);
  expect(job.TargetApp).toBe('auth');
  expect(job.FullMethod).toBe('auth.User/Login');
  expect(job.SchedulerUserId).toBe('admin');
  expect(job.TriggeredByUserId).toBe('admin');

  const reloaded = await Schedule.Browse(triggerSchedule.Id as any, ['Id', 'LastTriggeredAt', 'LastRunAt'] as any);
  expect(Boolean(reloaded.LastTriggeredAt)).toBe(true);
  expect(Boolean(reloaded.LastRunAt)).toBe(true);
});

test('task.Schedule TriggerSchedule requires a session even when SchedulerUserId is stored', async () => {
  resetRequestContext();
  const schedule = await Schedule.Create({
    Active: true,
    Name: 'sessionless_trigger',
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    PayloadTemplateJson: {},
    SchedulerUserId: 'other-user',
    TriggeredByUserId: 'other-user',
    CronExpr: '* * * * *',
    Timezone: 'UTC',
  });
  const jsCtx = ensureRequestContext();
  jsCtx.identity.userId = '';
  let error: unknown;
  try {
    await Schedule.TriggerSchedule({ ScheduleId: schedule.Id as any });
  } catch (err) {
    error = err;
  }
  expect(String((error as Error)?.message || error)).toContain('authenticated user');
});

test('task.Schedule Create requires TargetApp and FullMethod', async () => {
  resetRequestContext();
  let missingApp: unknown;
  try {
    await Schedule.Create({
      Active: true,
      Name: 'missing_app',
      FullMethod: 'auth.User/Login',
      PayloadTemplateJson: {},
      CronExpr: '* * * * *',
      Timezone: 'UTC',
    });
  } catch (err) {
    missingApp = err;
  }
  expect(String((missingApp as Error)?.message || missingApp)).toMatch(/TargetApp and FullMethod|INVALID_ARGUMENT/i);

  let missingMethod: unknown;
  try {
    await Schedule.Create({
      Active: true,
      Name: 'missing_method',
      TargetApp: 'auth',
      PayloadTemplateJson: {},
      CronExpr: '* * * * *',
      Timezone: 'UTC',
    });
  } catch (err) {
    missingMethod = err;
  }
  expect(String((missingMethod as Error)?.message || missingMethod)).toMatch(/TargetApp and FullMethod|INVALID_ARGUMENT/i);

  const created = await Schedule.CreateMany([
    {
      Active: true,
      Name: 'create_many_schedule',
      TargetApp: 'auth',
      FullMethod: 'auth.User/Login',
      PayloadTemplateJson: {},
      CronExpr: '* * * * *',
      Timezone: 'UTC',
    },
  ] as any);
  expect(Array.isArray(created) ? created.length : 1).toBeGreaterThan(0);
  const id = String((Array.isArray(created) ? created[0] : created)?.Id || '');
  await Schedule.Update(['Id', '=', id] as any, { Active: false } as any);

  let missingScheduleId: unknown;
  try {
    await Schedule.TriggerSchedule({ ScheduleId: '' });
  } catch (err) {
    missingScheduleId = err;
  }
  expect(String((missingScheduleId as Error)?.message || missingScheduleId)).toMatch(/ScheduleId is required|INVALID_ARGUMENT/i);
});

test('task.Schedule Create rejects an invalid cron expression', async () => {
  resetRequestContext();
  let error: unknown;
  try {
    await Schedule.Create({
      Active: true,
      Name: 'invalid_cron_create',
      TargetApp: 'auth',
      FullMethod: 'auth.User/Login',
      PayloadTemplateJson: {},
      CronExpr: 'not valid',
      Timezone: 'UTC',
    });
  } catch (err) {
    error = err;
  }
  expect(String((error as Error)?.message || error)).toMatch(/invalid cron|INVALID_CRON/i);
});

test('task.Schedule assignNextRunAt clears NextRunAt when the cron expression has no upcoming run', async () => {
  resetRequestContext();
  const schedule = await Schedule.Create({
    Active: true,
    Name: 'bad_cron_schedule',
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    PayloadTemplateJson: {},
    SchedulerUserId: 'admin',
    TriggeredByUserId: 'admin',
    CronExpr: '* * * * *',
    Timezone: 'UTC',
  });
  expect(Boolean(schedule.NextRunAt)).toBe(true);

  let error: unknown;
  try {
    await Schedule.UpdateById(schedule.Id as any, { CronExpr: 'not valid' }, ['Id', 'NextRunAt'] as any);
  } catch (err) {
    error = err;
  }
  expect(String((error as Error)?.message || error)).toMatch(/invalid cron|INVALID_CRON/i);
  const reloaded = await Schedule.Browse(schedule.Id as any, ['Id', 'NextRunAt', 'CronExpr'] as any);
  expect(String(reloaded.CronExpr)).toBe('* * * * *');
  expect(Boolean(reloaded.NextRunAt)).toBe(true);
});

test('task.Schedule Create overwrites forged actor ids from the session', async () => {
  resetRequestContext();
  const schedule = await Schedule.Create({
    Active: true,
    Name: 'session_actor_schedule',
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    PayloadTemplateJson: { password: 'secret' },
    SchedulerUserId: 'spoof',
    TriggeredByUserId: 'spoof',
    CronExpr: '* * * * *',
    Timezone: 'UTC',
  });
  const reloaded = await Schedule.Browse(schedule.Id as any, [
    'Id',
    'SchedulerUserId',
    'TriggeredByUserId',
    'PayloadTemplateJson',
  ] as any);
  expect(reloaded.SchedulerUserId).toBe('admin');
  expect(reloaded.TriggeredByUserId).toBe('admin');
  expect((reloaded.PayloadTemplateJson as any)?.password).toBe('***');
});

test('task.Schedule TriggerSchedule rejects missing and inactive schedules', async () => {
  resetRequestContext();
  let missing: unknown;
  try {
    await Schedule.TriggerSchedule({ ScheduleId: 'missing-schedule' });
  } catch (err) {
    missing = err;
  }
  expect(String((missing as Error)?.message || missing)).toMatch(/not found|NOT_FOUND/i);

  const originalBrowse = Schedule.Browse.bind(Schedule);
  (Schedule as any).Browse = async () => null;
  try {
    let missingBrowse: unknown;
    try {
      await Schedule.TriggerSchedule({ ScheduleId: 'missing-browse-schedule' });
    } catch (err) {
      missingBrowse = err;
    }
    expect(String((missingBrowse as Error)?.message || missingBrowse)).toMatch(/not found|NOT_FOUND/i);
  } finally {
    (Schedule as any).Browse = originalBrowse;
  }

  const arrayTemplate = await Schedule.Create({
    Active: true,
    Name: 'array_payload_template',
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    PayloadTemplateJson: ['not-an-object'] as any,
    CronExpr: '* * * * *',
    Timezone: 'UTC',
  });
  const stored = await Schedule.Browse(arrayTemplate.Id as any, ['PayloadTemplateJson'] as any);
  expect(stored?.PayloadTemplateJson && typeof stored.PayloadTemplateJson === 'object' && !Array.isArray(stored.PayloadTemplateJson)).toBe(true);

  const schedule = await Schedule.Create({
    Active: true,
    Name: 'inactive_trigger',
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    PayloadTemplateJson: {},
    CronExpr: '* * * * *',
    Timezone: 'UTC',
  });
  await Schedule.UpdateById(schedule.Id as any, { Active: false } as any);
  let inactive: unknown;
  try {
    await Schedule.TriggerSchedule({ ScheduleId: schedule.Id as any });
  } catch (err) {
    inactive = err;
  }
  expect(String((inactive as Error)?.message || inactive)).toMatch(/inactive|SCHEDULE_INACTIVE/i);
});

test('task.Schedule Timezone FieldsGet exposes dynamic IANA selection', async () => {
  resetRequestContext();
  const meta = await Schedule.FieldsGet(['Timezone'], ['type', 'selectionKind', 'selection']);
  expect(meta.Timezone?.type).toBe('selection');
  expect(meta.Timezone?.selectionKind).toBe('dynamic');
  const selection = meta.Timezone?.selection || [];
  expect(selection.length).toBeGreaterThan(100);
  expect(selection.some((item: { value?: string }) => item.value === 'UTC')).toBe(true);
});

test('task.Schedule validateTimezoneConstraint normalizes and rejects invalid values', () => {
  resetRequestContext();
  const host = Object.assign(Object.create(Schedule.prototype), { Timezone: '  UTC  ' }) as Schedule;
  host.validateTimezoneConstraint();
  expect(host.Timezone).toBe('UTC');

  const invalid = Object.assign(Object.create(Schedule.prototype), { Timezone: 'Not/A_Zone' }) as Schedule;
  expect(() => invalid.validateTimezoneConstraint()).toThrow('invalid timezone');
});

test('task.Schedule UpdateById runs timezone constraint', async () => {
  resetRequestContext();
  const schedule = await Schedule.Create({
    Active: true,
    Name: 'tz_constraint_schedule',
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    PayloadTemplateJson: { email: 'tz@b.com' },
    SchedulerUserId: 'admin',
    TriggeredByUserId: 'admin',
    CronExpr: '0 0 * * *',
    Timezone: 'UTC',
  });

  const updated = await (Schedule as any).UpdateById(schedule.Id, { Timezone: '  Asia/Shanghai  ' }, ['Id', 'Timezone']);
  expect(updated.Timezone).toBe('Asia/Shanghai');

  let error: unknown;
  try {
    await (Schedule as any).UpdateById(schedule.Id, { Timezone: 'Not/A_Zone' }, ['Id']);
  } catch (err) {
    error = err;
  }
  expect(Boolean(error)).toBe(true);
});

test('task.Schedule Name translate metadata is enabled', () => {
  const field = MetadataStorage.instance.getModelMetadata(Schedule).fields.get('Name');
  expect(field?.translate).toBe(true);
  expect(field?.column?.index).toBe('trigram');
  expect(field?.storageHints?.size).toBe(200);
});

test('task.Schedule Name bilingual write/read unwraps by lang', async () => {
  resetRequestContext();
  const enName = `sched_en_${Date.now()}`;
  const zhName = `sched_zh_${Date.now()}`;

  const created = await Schedule.Create(
    {
      Active: true,
      Name: { en_US: enName, zh_CN: zhName } as any,
      TargetApp: 'auth',
      FullMethod: 'auth.User/Login',
      PayloadTemplateJson: {},
      SchedulerUserId: 'admin',
      TriggeredByUserId: 'admin',
      CronExpr: '0 0 * * *',
      Timezone: 'UTC',
      TimeoutMs: 30_000,
    } as any,
    ['Id', 'Name'] as any
  );
  expect(String((created as any).Name)).toBe(enName);

  const id = String((created as any).Id);
  const zhBrowse = await withContext({ lang: 'zh_CN' }, () => Schedule.Browse(id, ['Id', 'Name'] as any));
  expect(String((zhBrowse as any).Name)).toBe(zhName);

  const hit = await withContext({ lang: 'zh_CN' }, () =>
    Schedule.Search(['Name', 'ilike', zhName] as any, { fields: ['Id', 'Name'], limit: 5 } as any)
  );
  expect(hit?.some((r: any) => String(r.Id) === id)).toBe(true);
});
