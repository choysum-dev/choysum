// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Job, { assertJobCancelLifecycleValues } from '@/task/service/models/job';
import JobExecution from '@/task/service/models/execution';
import { withTrustedJobLifecycleWrite } from '@/task/service/models/_lifecycle_write';

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');
const CTX_OVERRIDE_KEY = Symbol.for('choysum.ctx.override');
const CTX_FROZEN_KEY = Symbol.for('choysum.ctx.frozen');

const ENV_KEY = 'CHOYSUM_TASK_DEFAULT_MAX_ATTEMPTS';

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
      'task.JobExecution:read',
      'JobExecution:read',
      'task.DataTransferJob:read',
      'DataTransferJob:read',
    ],
    fieldRuleMode: 'skip',
  };
  jsCtx.identity = { userId: 'admin' };

  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
  delete (jsCtx as any)[CTX_OVERRIDE_KEY];
  delete (jsCtx as any)[CTX_FROZEN_KEY];
}

/**
 * Temporarily sets a backend env value while running an async test step.
 */
function withBackendEnv<T>(key: string, value: any, run: () => Promise<T>): Promise<T> {
  const meta = import.meta as any;
  if (!meta.env) meta.env = {};
  const prev = meta.env[key];
  meta.env[key] = value;
  const globalAny = globalThis as any;
  const envKey = '__choysumBackendEnv';
  if (!globalAny[envKey]) globalAny[envKey] = {};
  const prevGlobal = globalAny[envKey][key];
  globalAny[envKey][key] = value;
  return run().finally(() => {
    if (typeof prev === 'undefined') {
      delete meta.env[key];
    } else {
      meta.env[key] = prev;
    }
    if (typeof prevGlobal === 'undefined') {
      delete globalAny[envKey][key];
    } else {
      globalAny[envKey][key] = prevGlobal;
    }
  });
}

/**
 * Builds a unique test identifier with a stable prefix.
 */
function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const u = typeof xid === 'string' && xid.trim() ? xid.trim() : String(Date.now());
  return `${prefix}_${u}`;
}

test('task.Job enqueue/list/cancel basics', async () => {
  resetRequestContext();

  (import.meta as any).env = (import.meta as any).env ?? {};
  (import.meta as any).env[ENV_KEY] = 1;

  const fullMethod = 'auth.User/Login';
  const payload = { email: 'a@b.com' };
  const runAfter = new Date('2026-01-19T00:00:00Z');
  const job = await Job.EnqueueJob({
    TargetApp: 'auth',
    FullMethod: fullMethod,
    Payload: payload,
    RunAfter: runAfter,
    MaxAttempts: 0,
    TimeoutMs: -1,
  });

  expect(job).toBeTruthy();
  expect(job.Status).toBe('queued');
  expect(job.Attempt).toBe(0);
  expect(job.MaxAttempts).toBe(1);
  expect(job.TimeoutMs).toBe(0);

  const listed = await Job.ListJobsPaged({ TargetApp: 'auth', FullMethod: fullMethod, limit: 10, offset: 0 });
  expect(listed.total >= 1).toBe(true);
  expect(listed.items.length > 0).toBe(true);

  const reason = uid('cancel');
  await Job.CancelJob({ JobId: job.Id as any, Reason: reason });
  const reloaded = await Job.GetJob(job.Id as any, ['Id', 'Status', 'CancelRequestedAt', 'CancelledAt', 'FinishedAt', 'LastErrorJson'] as any);
  expect(reloaded.Status).toBe('cancelled');
  expect(reloaded.CancelledAt).toBeTruthy();
  expect(reloaded.FinishedAt).toBeTruthy();
  expect(reloaded.CancelRequestedAt).toBeFalsy();
  expect(reloaded.LastErrorJson?.reason).toBe(reason);
});

test('task.Job enqueue uses configured default maxAttempts', async () => {
  resetRequestContext();

  await withBackendEnv(ENV_KEY, 3, async () => {
    const job = await Job.EnqueueJob({
      TargetApp: 'auth',
      FullMethod: 'auth.User/Login',
      Payload: {},
      MaxAttempts: 0,
      TimeoutMs: 0,
    });
    expect(job.MaxAttempts).toBe(3);
  });
});

test('task.Job enqueue payload sanitize/truncate', async () => {
  resetRequestContext();

  const payload = {
    email: 'a@b.com',
    password: 'secret123',
    profile: {
      access_token: 'abc',
      nested: { refresh_token: 'def' },
    },
    tokens: [{ token: 't1' }, { token: 't2' }],
  };

  const job = await Job.EnqueueJob({
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    Payload: payload,
  });
  const reloaded = await Job.GetJob(job.Id as any, ['Id', 'PayloadJson'] as any);
  const payloadJson = reloaded.PayloadJson as Record<string, any> | undefined;

  expect(payloadJson?.password).toBe('***');
  expect(payloadJson?.profile?.access_token).toBe('***');
  expect(payloadJson?.profile?.nested?.refresh_token).toBe('***');
  expect(payloadJson?.tokens).toBe('***');

  const bigPayload = { blob: 'x'.repeat(20000) };
  const bigJob = await Job.EnqueueJob({
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    Payload: bigPayload,
  });
  const bigReloaded = await Job.GetJob(bigJob.Id as any, ['Id', 'PayloadJson'] as any);
  const bigPayloadJson = bigReloaded.PayloadJson as Record<string, any> | undefined;

  expect(bigPayloadJson?._truncated).toBe(true);
  expect(typeof bigPayloadJson?._preview).toBe('string');
  const previewLen = (bigPayloadJson?._preview || '').length;
  expect(previewLen > 0).toBe(true);
  expect(previewLen <= 16 * 1024).toBe(true);
});

test('task.Job EnqueueJob ignores forged actor ids and uses the session user', async () => {
  resetRequestContext();
  const job = await Job.EnqueueJob({
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    Payload: {},
    SchedulerUserId: 'spoof-scheduler',
    TriggeredByUserId: 'spoof-actor',
  } as any);
  const reloaded = await Job.GetJob(job.Id as any, ['Id', 'SchedulerUserId', 'TriggeredByUserId'] as any);
  expect(reloaded.SchedulerUserId).toBe('admin');
  expect(reloaded.TriggeredByUserId).toBe('admin');
});

test('task.Job Create rejects missing TargetApp or FullMethod', async () => {
  resetRequestContext();
  let error: unknown;
  try {
    await Job.Create({ FullMethod: 'auth.User/Login', PayloadJson: {} } as any);
  } catch (err) {
    error = err;
  }
  expect(String((error as Error)?.message || error)).toMatch(/TargetApp and FullMethod|INVALID_ARGUMENT/i);
});

test('task.Job generic Create stamps enqueue invariants and sanitizes payload', async () => {
  resetRequestContext();
  const job = await Job.Create({
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    PayloadJson: { password: 'secret', email: 'a@b.com' },
    SchedulerUserId: 'spoof',
    TriggeredByUserId: 'spoof',
    Status: 'succeeded',
    Attempt: 9,
    ResultJson: { forged: true },
  } as any);
  const reloaded = await Job.GetJob(job.Id as any, [
    'Id',
    'Status',
    'Attempt',
    'SchedulerUserId',
    'TriggeredByUserId',
    'PayloadJson',
    'ResultJson',
  ] as any);
  expect(reloaded.Status).toBe('queued');
  expect(reloaded.Attempt).toBe(0);
  expect(reloaded.SchedulerUserId).toBe('admin');
  expect(reloaded.TriggeredByUserId).toBe('admin');
  expect((reloaded.PayloadJson as any)?.password).toBe('***');
  expect(reloaded.ResultJson == null || Object.keys((reloaded.ResultJson as any) || {}).length === 0).toBe(true);
});

test('task.Job interactive Update rejects worker fields and cancel of finished jobs', async () => {
  resetRequestContext();
  const job = await Job.EnqueueJob({
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    Payload: {},
  });
  let workerWrite: unknown;
  try {
    await Job.UpdateById(job.Id as any, { Status: 'succeeded' } as any);
  } catch (err) {
    workerWrite = err;
  }
  expect(String((workerWrite as Error)?.message || workerWrite)).toMatch(/worker fields|JOB_WRITE_FORBIDDEN/i);

  await Job.CancelJob({ JobId: job.Id as any, Reason: 'done' });
  let cancelAgain: unknown;
  try {
    await Job.CancelJob({ JobId: job.Id as any });
  } catch (err) {
    cancelAgain = err;
  }
  expect(String((cancelAgain as Error)?.message || cancelAgain)).toMatch(/queued or dispatching|JOB_NOT_CANCELLABLE/i);
});

test('task.Job queued Update sanitizes payload and allows RunAfter', async () => {
  resetRequestContext();
  const job = await Job.EnqueueJob({
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    Payload: { email: 'a@b.com' },
  });
  const runAfter = new Date('2026-02-01T00:00:00Z');
  await Job.UpdateById(job.Id as any, {
    PayloadJson: { token: 'abc', email: 'b@b.com' },
    RunAfter: runAfter,
  } as any);
  const reloaded = await Job.GetJob(job.Id as any, ['Id', 'PayloadJson', 'RunAfter'] as any);
  expect((reloaded.PayloadJson as any)?.token).toBe('***');
  expect((reloaded.PayloadJson as any)?.email).toBe('b@b.com');
});

test('task.JobExecution Search returns BaseModel Id', async () => {
  resetRequestContext();
  const job = await Job.EnqueueJob({
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    Payload: {},
  });
  const execId = uid('exec').slice(0, 20);
  const db = (globalThis as any).$choysum?.db;
  if (db?.execute == null) throw new Error('db.execute is required to seed JobExecution');
  await db.execute(
    'INSERT INTO task_job_execution (id, job_id, status) VALUES (?, ?, ?)',
    JSON.stringify([execId, job.Id, 'running']),
  );
  const rows = await JobExecution.Search(['JobId', '=', job.Id] as any, { limit: 5 } as any);
  expect(rows.length).toBeGreaterThan(0);
  expect(String(rows[0].Id || '').trim().length).toBeGreaterThan(0);
  expect(String(rows[0].JobId || '').trim()).toBe(String(job.Id));
});

test('task.Job write guards cover CreateMany, Update, Cancel, and Delete', async () => {
  resetRequestContext();
  const created = await Job.CreateMany([
    {
      TargetApp: 'auth',
      FullMethod: 'auth.User/Login',
      PayloadJson: ['not-an-object'],
    },
  ] as any);
  expect(Array.isArray(created) ? created.length : 1).toBeGreaterThan(0);

  const job = await Job.EnqueueJob({
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    Payload: {},
  });

  await Job.Update(['Id', '=', job.Id] as any, { TimeoutMs: 15, MaxAttempts: 2 } as any);
  const updated = await Job.GetJob(job.Id as any, ['TimeoutMs', 'MaxAttempts'] as any);
  expect(Number((updated as any).TimeoutMs)).toBe(15);
  expect(Number((updated as any).MaxAttempts)).toBe(2);

  await Job.Update(['Id', '=', 'missing-job'] as any, { TimeoutMs: 1 } as any);
  await withTrustedJobLifecycleWrite(() =>
    Job.Update(['Id', '=', job.Id] as any, { PayloadJson: ['trusted'], Status: 'queued' } as any),
  );

  let missingTarget: unknown;
  try {
    await Job.UpdateById(job.Id as any, { TargetApp: '  ' } as any);
  } catch (err) {
    missingTarget = err;
  }
  expect(String((missingTarget as Error)?.message || missingTarget)).toMatch(/TargetApp and FullMethod|INVALID_ARGUMENT/i);

  let missingMethod: unknown;
  try {
    await Job.UpdateById(job.Id as any, { FullMethod: '' } as any);
  } catch (err) {
    missingMethod = err;
  }
  expect(String((missingMethod as Error)?.message || missingMethod)).toMatch(/TargetApp and FullMethod|INVALID_ARGUMENT/i);

  await Job.UpdateById(job.Id as any, { TargetApp: 'auth', FullMethod: 'auth.User/Login' } as any);

  let missingCancel: unknown;
  try {
    await Job.CancelJob({ JobId: '' });
  } catch (err) {
    missingCancel = err;
  }
  expect(String((missingCancel as Error)?.message || missingCancel)).toMatch(/JobId is required|INVALID_ARGUMENT/i);

  let notFoundCancel: unknown;
  try {
    await Job.CancelJob({ JobId: 'missing-job' });
  } catch (err) {
    notFoundCancel = err;
  }
  expect(String((notFoundCancel as Error)?.message || notFoundCancel)).toMatch(/not found|NOT_FOUND/i);

  let missingBrowse: unknown;
  try {
    await Job.UpdateById('missing-job', { TimeoutMs: 1 } as any);
  } catch (err) {
    missingBrowse = err;
  }
  expect(String((missingBrowse as Error)?.message || missingBrowse)).toMatch(/not found|NOT_FOUND/i);

  await Job.CancelJob({ JobId: job.Id as any });
  let queuedOnly: unknown;
  try {
    await Job.UpdateById(job.Id as any, { FullMethod: 'auth.User/Logout' } as any);
  } catch (err) {
    queuedOnly = err;
  }
  expect(String((queuedOnly as Error)?.message || queuedOnly)).toMatch(/queued jobs|JOB_WRITE_FORBIDDEN/i);

  const disposable = await Job.EnqueueJob({
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    Payload: {},
  });
  await Job.DeleteById(disposable.Id as any);
  let gone: unknown;
  try {
    await Job.GetJob(disposable.Id as any, ['Id'] as any);
  } catch (err) {
    gone = err;
  }
  expect(String((gone as Error)?.message || gone)).toMatch(/not found/i);

  const batch = await Job.EnqueueJob({
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    Payload: {},
  });
  await Job.Delete(['Id', '=', batch.Id] as any);
});

test('task.Job covers empty queued updates, missing Browse rows, and cancel races', async () => {
  resetRequestContext();
  assertJobCancelLifecycleValues({ Status: 'cancelled', LastErrorJson: { reason: 'ok' } });
  let forbiddenCancelField: unknown;
  try {
    assertJobCancelLifecycleValues({ Status: 'cancelled', Attempt: 1 });
  } catch (err) {
    forbiddenCancelField = err;
  }
  expect(String((forbiddenCancelField as Error)?.message || forbiddenCancelField)).toMatch(/worker fields|JOB_WRITE_FORBIDDEN/i);

  let emptyUpdate: unknown;
  try {
    await Job.Update([] as any, { TimeoutMs: 3 } as any);
  } catch (err) {
    emptyUpdate = err;
  }
  expect(String((emptyUpdate as Error)?.message || emptyUpdate)).toMatch(/condition is required|INVALID_ARGUMENT/i);
  let nullUpdate: unknown;
  try {
    await Job.Update(null as any, { TimeoutMs: 3 } as any);
  } catch (err) {
    nullUpdate = err;
  }
  expect(String((nullUpdate as Error)?.message || nullUpdate)).toMatch(/condition is required|INVALID_ARGUMENT/i);
  let trustedEmpty: unknown;
  try {
    await withTrustedJobLifecycleWrite(() => Job.Update([] as any, { Status: 'queued' } as any));
  } catch (err) {
    trustedEmpty = err;
  }
  expect(String((trustedEmpty as Error)?.message || trustedEmpty)).toMatch(/condition is required|INVALID_ARGUMENT/i);

  const job = await Job.EnqueueJob({
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    Payload: {},
  });

  const originalBrowse = Job.Browse.bind(Job);
  (Job as any).Browse = async () => null;
  try {
    let missingUpdate: unknown;
    try {
      await Job.UpdateById(job.Id as any, { TimeoutMs: 4 } as any);
    } catch (err) {
      missingUpdate = err;
    }
    expect(String((missingUpdate as Error)?.message || missingUpdate)).toMatch(/not found|NOT_FOUND/i);

    let missingCancel: unknown;
    try {
      await Job.CancelJob({ JobId: job.Id as any });
    } catch (err) {
      missingCancel = err;
    }
    expect(String((missingCancel as Error)?.message || missingCancel)).toMatch(/not found|NOT_FOUND/i);
  } finally {
    (Job as any).Browse = originalBrowse;
  }

  const originalSearch = Job.Search.bind(Job);
  (Job as any).Search = async (condition: any, options: any) => {
    const rows = await originalSearch(condition, options);
    await Job.CancelJob({ JobId: job.Id as any });
    return rows;
  };
  try {
    let racedUpdate: unknown;
    try {
      await Job.Update(['Id', '=', job.Id] as any, { TimeoutMs: 9 } as any);
    } catch (err) {
      racedUpdate = err;
    }
    expect(String((racedUpdate as Error)?.message || racedUpdate)).toMatch(/queued jobs|JOB_WRITE_FORBIDDEN/i);
  } finally {
    (Job as any).Search = originalSearch;
  }

  const raced = await Job.EnqueueJob({
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    Payload: {},
  });
  let browseCalls = 0;
  (Job as any).Browse = async (id: string, fields?: any) => {
    browseCalls += 1;
    const row = await originalBrowse(id, fields);
    if (browseCalls === 1) {
      await Job.CancelJob({ JobId: raced.Id as any });
    }
    return row;
  };
  try {
    let racedById: unknown;
    try {
      await Job.UpdateById(raced.Id as any, { TimeoutMs: 11 } as any);
    } catch (err) {
      racedById = err;
    }
    expect(String((racedById as Error)?.message || racedById)).toMatch(/queued jobs|JOB_WRITE_FORBIDDEN/i);
  } finally {
    (Job as any).Browse = originalBrowse;
  }
});
