// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import DataTransferJob, {
  DATA_TRANSFER_JOB_EXECUTE_EXPORT_FULL_METHOD,
  DATA_TRANSFER_JOB_EXECUTE_IMPORT_FULL_METHOD,
} from '@/task/service/models/data_transfer_job';
import { getQueueStatus } from '@/task/service/models/data_transfer_job_queue';
import { executeExport, executeImport } from '@/task/service/models/data_transfer_job_worker';
import Job from '@/task/service/models/job';
import JobExecution from '@/task/service/models/execution';
import { withTrustedTransferWrite } from '@/task/service/models/_lifecycle_write';

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');
const CTX_OVERRIDE_KEY = Symbol.for('choysum.ctx.override');
const CTX_FROZEN_KEY = Symbol.for('choysum.ctx.frozen');

function ensureRequestContext(): any {
  const root: any = (globalThis as any).$choysum;
  if (!root) {
    throw new Error('missing global $choysum');
  }
  if (!root.request) root.request = {};
  if (!root.request.context) root.request.context = {};
  const jsCtx = root.request.context;
  if (!jsCtx.ctx) jsCtx.ctx = {};
  if (!jsCtx.req) jsCtx.req = {};
  if (!jsCtx.identity) jsCtx.identity = {};
  return jsCtx;
}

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
      'task.DataTransferJob:create',
      'task.DataTransferJob:read',
      'task.DataTransferJob:write',
      'task.DataTransferJob:delete',
      'DataTransferJob:create',
      'DataTransferJob:read',
      'DataTransferJob:write',
      'DataTransferJob:delete',
      'task.JobExecution:create',
      'task.JobExecution:read',
      'task.JobExecution:write',
      'task.JobExecution:delete',
      'JobExecution:create',
      'JobExecution:read',
      'JobExecution:write',
      'JobExecution:delete',
    ],
    fieldRuleMode: 'skip',
  };
  jsCtx.identity = { userId: 'admin' };
  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
  delete (jsCtx as any)[CTX_OVERRIDE_KEY];
  delete (jsCtx as any)[CTX_FROZEN_KEY];
}

function sampleSnapshot(sourceRef: string) {
  return {
    profile: 'record',
    caller: 'user',
    policy: 'atomic',
    model: 'base.Country',
    source: { format: 'csv', document_ref: sourceRef },
  };
}

function sampleExportSnapshot(model: string) {
  return {
    profile: 'record',
    caller: 'user',
    async: true,
    model,
    format: 'csv',
    mode: 'data',
  };
}

function relationId(value: unknown): string {
  if (value && typeof value === 'object' && !Array.isArray(value) && 'Id' in (value as Record<string, unknown>)) {
    return String((value as { Id?: unknown }).Id ?? '').trim();
  }
  return String(value ?? '').trim();
}

async function expectAsyncError(run: () => Promise<unknown>, pattern: RegExp): Promise<void> {
  let thrown: any;
  try {
    await run();
  } catch (err) {
    thrown = err;
  }
  expect(thrown).toBeTruthy();
  expect(String(thrown?.message || thrown)).toMatch(pattern);
}

test('DataTransferJob model has no State field metadata', () => {
  resetRequestContext();
  const fields = (DataTransferJob as any).$meta?.fields;
  expect(fields?.has?.('State') ?? fields?.State).toBeFalsy();
});

test('DataTransferJob Direction is required and defaults to import', async () => {
  resetRequestContext();
  const enqueued = await DataTransferJob.EnqueueRecordImport({
    TargetModel: 'base.Country',
    SourceRef: 'doc-direction-required',
    SpecSnapshot: sampleSnapshot('doc-direction-required'),
  });
  const row = await DataTransferJob.Browse(enqueued.DataTransferJobId, ['Direction'] as any);
  expect((row as any).Direction).toBe('import');

  await expectAsyncError(
    () => DataTransferJob.ExecuteExport(enqueued.JobId),
    /ExecuteExport requires Direction=export/,
  );
});

test('DataTransferJob.EnqueueRecordImport creates linked task job', async () => {
  resetRequestContext();
  const result = await DataTransferJob.EnqueueRecordImport({
    TargetModel: 'base.Country',
    SourceRef: 'doc-ref-1',
    Policy: 'atomic',
    SpecSnapshot: sampleSnapshot('doc-ref-1'),
  });
  expect(result.DataTransferJobId).toBeTruthy();
  expect(result.JobId).toBeTruthy();

  const row = await DataTransferJob.Browse(result.DataTransferJobId, ['JobId', 'TargetModel', 'Policy', 'Direction'] as any);
  expect(relationId((row as any).JobId)).toBe(result.JobId);
  expect((row as any).TargetModel).toBe('base.Country');
  expect((row as any).Policy).toBe('atomic');
  expect((row as any).Direction).toBe('import');

  const taskJob = await Job.GetJob(result.JobId, ['FullMethod', 'PayloadJson'] as any);
  expect((taskJob as any).FullMethod).toBe(DATA_TRANSFER_JOB_EXECUTE_IMPORT_FULL_METHOD);
  expect((taskJob as any).PayloadJson?.dataTransferJobId).toBeUndefined();
});

test('DataTransferJob.EnqueueRecordExport creates linked export task job', async () => {
  resetRequestContext();
  const result = await DataTransferJob.EnqueueRecordExport({
    TargetModel: 'base.Country',
    SourceRef: 'export:base.Country',
    SpecSnapshot: sampleExportSnapshot('base.Country'),
  });
  expect(result.DataTransferJobId).toBeTruthy();
  expect(result.JobId).toBeTruthy();

  const row = await DataTransferJob.Browse(result.DataTransferJobId, ['JobId', 'TargetModel', 'Direction', 'SourceRef'] as any);
  expect(relationId((row as any).JobId)).toBe(result.JobId);
  expect((row as any).TargetModel).toBe('base.Country');
  expect((row as any).Direction).toBe('export');
  expect((row as any).SourceRef).toBe('export:base.Country');

  const taskJob = await Job.GetJob(result.JobId, ['FullMethod', 'PayloadJson'] as any);
  expect((taskJob as any).FullMethod).toBe(DATA_TRANSFER_JOB_EXECUTE_EXPORT_FULL_METHOD);
  expect((taskJob as any).PayloadJson?.dataTransferJobId).toBeUndefined();
});

test('DataTransferJob.EnqueueRecordExport validation paths', async () => {
  resetRequestContext();
  const jsCtx = ensureRequestContext();
  const previousUserId = jsCtx.identity.userId;
  jsCtx.identity.userId = '';
  try {
    await expectAsyncError(
      () =>
        DataTransferJob.EnqueueRecordExport({
          TargetModel: 'base.Country',
          SourceRef: 'export:base.Country',
          SpecSnapshot: sampleExportSnapshot('base.Country'),
        }),
      /authenticated user/,
    );
  } finally {
    jsCtx.identity.userId = previousUserId;
  }

  await expectAsyncError(
    () =>
      DataTransferJob.EnqueueRecordExport({
        TargetModel: '',
        SourceRef: 'export:base.Country',
        SpecSnapshot: sampleExportSnapshot('base.Country'),
      } as any),
    /TargetModel and SourceRef/,
  );
  await expectAsyncError(
    () =>
      DataTransferJob.EnqueueRecordExport({
        TargetModel: 'base.Country',
        SourceRef: '',
        SpecSnapshot: sampleExportSnapshot('base.Country'),
      } as any),
    /TargetModel and SourceRef/,
  );
  await expectAsyncError(
    () =>
      DataTransferJob.EnqueueRecordExport({
        TargetModel: 'base.Country',
        SourceRef: 'export:base.Country',
        SpecSnapshot: null as any,
      }),
    /SpecSnapshot/,
  );
});

test('DataTransferJob.EnqueueRecordExport rejects non-record profiles', async () => {
  resetRequestContext();
  await expectAsyncError(
    () =>
      DataTransferJob.EnqueueRecordExport({
        TargetModel: 'base.Country',
        SourceRef: 'export:base.Country',
        Profile: 'terminology',
        SpecSnapshot: sampleExportSnapshot('base.Country'),
      }),
    /unsupported data transfer profile/,
  );
  await expectAsyncError(
    () =>
      DataTransferJob.EnqueueRecordExport({
        TargetModel: 'base.Country',
        SourceRef: 'export:base.Country',
        Profile: 'initdata',
        SpecSnapshot: sampleExportSnapshot('base.Country'),
      }),
    /unsupported data transfer profile/,
  );
});

test('DataTransferJob.EnqueueRecordImport rolls back when EnqueueJob fails', async () => {
  resetRequestContext();
  const enqueueJob = (Job as any).EnqueueJob.bind(Job);
  (Job as any).EnqueueJob = async () => {
    throw new Error('enqueue boom');
  };
  try {
    await expectAsyncError(
      () =>
        DataTransferJob.EnqueueRecordImport({
          TargetModel: 'base.Country',
          SourceRef: 'doc-enqueue-fail',
          SpecSnapshot: sampleSnapshot('doc-enqueue-fail'),
        }),
      /enqueue boom/,
    );
    const leftover = await DataTransferJob.Search(['SourceRef', '=', 'doc-enqueue-fail'] as any, {
      fields: ['Id'] as any,
      limit: 1,
    });
    expect(leftover?.length || 0).toBe(0);
  } finally {
    (Job as any).EnqueueJob = enqueueJob;
  }
});

test('DataTransferJob.EnqueueRecordExport rolls back job when ledger Create fails', async () => {
  resetRequestContext();
  const create = (DataTransferJob as any).Create.bind(DataTransferJob);
  let jobId = '';
  (DataTransferJob as any).Create = async (values: Partial<DataTransferJob>) => {
    jobId = relationId((values as any).JobId);
    throw new Error('create boom');
  };
  try {
    await expectAsyncError(
      () =>
        DataTransferJob.EnqueueRecordExport({
          TargetModel: 'base.Country',
          SourceRef: 'export:base.Country',
          SpecSnapshot: sampleExportSnapshot('base.Country'),
        }),
      /create boom/,
    );
    expect(jobId).toBeTruthy();
    await expectAsyncError(() => Job.GetJob(jobId, ['Id'] as any), /not found/i);
  } finally {
    (DataTransferJob as any).Create = create;
  }
});

test('DataTransferJob.EnqueueRecordExport omits blank companyId', async () => {
  resetRequestContext();
  const result = await DataTransferJob.EnqueueRecordExport({
    TargetModel: 'base.Country',
    SourceRef: 'export:base.Country',
    CompanyId: '   ',
    SpecSnapshot: sampleExportSnapshot('base.Country'),
  });
  const row = await DataTransferJob.Browse(result.DataTransferJobId, ['CompanyId'] as any);
  expect((row as any).CompanyId == null).toBe(true);
});

test('DataTransferJob.EnqueueRecordImport validation paths', async () => {
  resetRequestContext();
  const jsCtx = ensureRequestContext();
  const previousUserId = jsCtx.identity.userId;
  jsCtx.identity.userId = '';
  await expectAsyncError(
    () =>
      DataTransferJob.EnqueueRecordImport({
        TargetModel: 'base.Country',
        SourceRef: 'doc',
        SpecSnapshot: sampleSnapshot('doc'),
      }),
    /authenticated user/,
  );
  jsCtx.identity.userId = previousUserId;

  await expectAsyncError(
    () =>
      DataTransferJob.EnqueueRecordImport({
        TargetModel: '',
        SourceRef: 'doc',
        SpecSnapshot: sampleSnapshot('doc'),
      } as any),
    /TargetModel and SourceRef/,
  );

  await expectAsyncError(
    () =>
      DataTransferJob.EnqueueRecordImport({
        TargetModel: 'base.Country',
        SourceRef: '',
        SpecSnapshot: sampleSnapshot('doc'),
      } as any),
    /TargetModel and SourceRef/,
  );

  await expectAsyncError(
    () =>
      DataTransferJob.EnqueueRecordImport({
        TargetModel: 'base.Country',
        SourceRef: 'doc',
        SpecSnapshot: null as any,
      }),
    /SpecSnapshot/,
  );

  await expectAsyncError(
    () =>
      DataTransferJob.EnqueueRecordImport({
        TargetModel: 'base.Country',
        SourceRef: 'doc',
        Profile: 'nope',
        SpecSnapshot: sampleSnapshot('doc'),
      }),
    /unsupported data transfer profile/,
  );

  await expectAsyncError(
    () =>
      DataTransferJob.EnqueueRecordImport({
        TargetModel: 'base.Country',
        SourceRef: 'doc',
        Policy: 'nope',
        SpecSnapshot: sampleSnapshot('doc'),
      }),
    /unsupported data transfer policy/,
  );

  const defaults = await DataTransferJob.EnqueueRecordImport({
    TargetModel: 'base.Country',
    SourceRef: 'doc-defaults',
    Profile: '  ',
    Policy: '',
    SpecSnapshot: sampleSnapshot('doc-defaults'),
  });
  const row = await DataTransferJob.Browse(defaults.DataTransferJobId, ['Profile', 'Policy'] as any);
  expect((row as any).Profile).toBe('record');
  expect((row as any).Policy).toBe('atomic');
});

test('DataTransferJob interactive Create is rejected', async () => {
  resetRequestContext();
  await expectAsyncError(
    () =>
      DataTransferJob.Create({
        TargetModel: 'base.Country',
        SourceRef: 'doc-interactive-create',
        SpecSnapshotJson: sampleSnapshot('doc-interactive-create'),
      } as Partial<DataTransferJob>),
    /created by enqueue|TRANSFER_WRITE_FORBIDDEN/i,
  );
});

test('DataTransferJob interactive Update cannot forge JobId or Report', async () => {
  resetRequestContext();
  const enqueued = await DataTransferJob.EnqueueRecordImport({
    TargetModel: 'base.Country',
    SourceRef: 'doc-forged-ledger',
    SpecSnapshot: sampleSnapshot('doc-forged-ledger'),
  });
  await expectAsyncError(
    () => DataTransferJob.UpdateById(enqueued.DataTransferJobId, { JobId: 'forged-job' } as any),
    /ledger fields|TRANSFER_WRITE_FORBIDDEN/i,
  );
  await expectAsyncError(
    () => DataTransferJob.UpdateById(enqueued.DataTransferJobId, { ReportJson: { forged: true } } as any),
    /ledger fields|TRANSFER_WRITE_FORBIDDEN/i,
  );
});

test('JobExecution interactive writes are rejected', async () => {
  resetRequestContext();
  await expectAsyncError(() => JobExecution.Create({ JobId: 'job-x', Status: 'queued' } as any), /task worker|EXECUTION_WRITE_FORBIDDEN/i);
  await expectAsyncError(() => JobExecution.CreateMany([{ JobId: 'job-x' }] as any), /task worker|EXECUTION_WRITE_FORBIDDEN/i);
  await expectAsyncError(() => JobExecution.Update(['Id', '=', 'x'] as any, { Status: 'failed' } as any), /task worker|EXECUTION_WRITE_FORBIDDEN/i);
  await expectAsyncError(() => JobExecution.UpdateById('x', { Status: 'failed' } as any), /task worker|EXECUTION_WRITE_FORBIDDEN/i);
  await expectAsyncError(() => JobExecution.Delete(['Id', '=', 'x'] as any), /task worker|EXECUTION_WRITE_FORBIDDEN/i);
  await expectAsyncError(() => JobExecution.DeleteById('x'), /task worker|EXECUTION_WRITE_FORBIDDEN/i);
});

test('DataTransferJob trusted Create requires TargetModel and SourceRef', async () => {
  resetRequestContext();
  await expectAsyncError(
    () => withTrustedTransferWrite(() => DataTransferJob.Create({ SourceRef: 'doc-missing-model' } as any)),
    /TargetModel and SourceRef|INVALID_ARGUMENT/i,
  );
  await expectAsyncError(
    () => DataTransferJob.CreateMany([{ TargetModel: 'base.Country', SourceRef: 'doc-many' }] as any),
    /created by enqueue|TRANSFER_WRITE_FORBIDDEN/i,
  );
});

test('DataTransferJob trusted CreateMany stores JobId and CompanyId updates can clear company', async () => {
  resetRequestContext();
  const job = await Job.EnqueueJob({
    TargetApp: 'task',
    FullMethod: 'task.DataTransferJob/ExecuteImport',
    Payload: {},
  });
  const created = await withTrustedTransferWrite(() =>
    DataTransferJob.CreateMany([
      {
        TargetModel: 'base.Country',
        SourceRef: 'doc-create-many',
        SpecSnapshotJson: sampleSnapshot('doc-create-many'),
        JobId: job.Id,
        CompanyId: '',
      },
    ] as any),
  );
  const row = Array.isArray(created) ? created[0] : created;
  const id = String((row as any)?.Id || '').trim();
  expect(id.length).toBeGreaterThan(0);
  const loaded = await DataTransferJob.Browse(id, ['JobId', 'CompanyId'] as any);
  expect(relationId((loaded as any).JobId)).toBe(String(job.Id));

  const jsCtx = ensureRequestContext();
  jsCtx.ctx.activeCompanyId = 'company-a';
  await DataTransferJob.Update(['Id', '=', id] as any, { CompanyId: null } as any);
  const cleared = await DataTransferJob.Browse(id, ['CompanyId'] as any);
  expect(String((cleared as any).CompanyId || '').trim()).toBe('');

  await Job.CancelJob({ JobId: job.Id as any });
  await DataTransferJob.Delete(['Id', '=', id] as any);
});

test('DataTransferJob enqueue unwraps savepoint cause and rethrows plain errors', async () => {
  resetRequestContext();
  const original = (DataTransferJob as any).withSavepoint.bind(DataTransferJob);
  (DataTransferJob as any).withSavepoint = async () => {
    const err: any = new Error('outer');
    err.cause = new Error('inner-cause');
    throw err;
  };
  try {
    await expectAsyncError(
      () =>
        DataTransferJob.EnqueueRecordImport({
          TargetModel: 'base.Country',
          SourceRef: 'doc-cause',
          SpecSnapshot: sampleSnapshot('doc-cause'),
        }),
      /inner-cause/,
    );
  } finally {
    (DataTransferJob as any).withSavepoint = original;
  }

  (DataTransferJob as any).withSavepoint = async () => {
    throw new Error('plain-enqueue-failure');
  };
  try {
    await expectAsyncError(
      () =>
        DataTransferJob.EnqueueRecordImport({
          TargetModel: 'base.Country',
          SourceRef: 'doc-plain',
          SpecSnapshot: sampleSnapshot('doc-plain'),
        }),
      /plain-enqueue-failure/,
    );
  } finally {
    (DataTransferJob as any).withSavepoint = original;
  }
});

test('DataTransferJob DeleteById covers missing and queued rows', async () => {
  resetRequestContext();
  await expectAsyncError(() => DataTransferJob.DeleteById('missing-transfer'), /not found/i);
  const browseNullRow = await DataTransferJob.EnqueueRecordImport({
    TargetModel: 'base.Country',
    SourceRef: 'doc-delete-browse-null',
    SpecSnapshot: sampleSnapshot('doc-delete-browse-null'),
  });
  const originalBrowse = DataTransferJob.Browse.bind(DataTransferJob);
  (DataTransferJob as any).Browse = async () => null;
  try {
    await DataTransferJob.DeleteById(browseNullRow.DataTransferJobId);
  } finally {
    (DataTransferJob as any).Browse = originalBrowse;
  }
  await expectAsyncError(() => DataTransferJob.Browse(browseNullRow.DataTransferJobId, ['Id'] as any), /not found/i);
  const enqueued = await DataTransferJob.EnqueueRecordImport({
    TargetModel: 'base.Country',
    SourceRef: 'doc-delete-queued',
    SpecSnapshot: sampleSnapshot('doc-delete-queued'),
  });
  await expectAsyncError(() => DataTransferJob.DeleteById(enqueued.DataTransferJobId), /queued or dispatching|TRANSFER_WRITE_FORBIDDEN/i);
});

test('DataTransferJob field defaults apply on enqueue', async () => {
  resetRequestContext();
  const enqueued = await DataTransferJob.EnqueueRecordImport({
    TargetModel: 'base.Country',
    SourceRef: 'doc-field-defaults',
    SpecSnapshot: sampleSnapshot('doc-field-defaults'),
  });
  const loaded = await DataTransferJob.Browse(enqueued.DataTransferJobId, ['Profile', 'Policy', 'DryRun', 'Direction'] as any);
  expect((loaded as any).Profile).toBe('record');
  expect((loaded as any).Policy).toBe('atomic');
  expect((loaded as any).DryRun).toBe(false);
  expect((loaded as any).Direction).toBe('import');
});

test('queued transfer and linked job cannot be deleted', async () => {
  resetRequestContext();
  const enqueued = await DataTransferJob.EnqueueRecordImport({
    TargetModel: 'base.Country',
    SourceRef: 'doc-delete-guard',
    SpecSnapshot: sampleSnapshot('doc-delete-guard'),
  });
  await expectAsyncError(
    () => DataTransferJob.DeleteById(enqueued.DataTransferJobId),
    /queued or dispatching|TRANSFER_WRITE_FORBIDDEN/i,
  );
  await expectAsyncError(() => Job.DeleteById(enqueued.JobId), /data transfer ledger|JOB_WRITE_FORBIDDEN/i);
});

test('getQueueStatus joins DataTransferJob with Job.Status', async () => {
  resetRequestContext();
  const enqueued = await DataTransferJob.EnqueueRecordImport({
    TargetModel: 'base.Country',
    SourceRef: 'doc-ref-2',
    SpecSnapshot: sampleSnapshot('doc-ref-2'),
  });
  const status = await getQueueStatus(enqueued.DataTransferJobId);
  expect(status.queueStatus).toBe('queued');
  expect(status.jobId).toBe(enqueued.JobId);
});

test('getQueueStatus error paths', async () => {
  resetRequestContext();
  await expectAsyncError(() => getQueueStatus(''), /dataTransferJobId is required/);
  await expectAsyncError(() => getQueueStatus('missing-import-job'), /not found/i);

  const browse = (DataTransferJob as any).Browse.bind(DataTransferJob);
  (DataTransferJob as any).Browse = async () => null;
  try {
    await expectAsyncError(() => getQueueStatus('ghost-import-job'), /data transfer job ghost-import-job not found/);
  } finally {
    (DataTransferJob as any).Browse = browse;
  }

  const getJob = (Job as any).GetJob.bind(Job);
  (DataTransferJob as any).Browse = async () =>
    ({
      Id: 'import-missing-job',
      JobId: 'gone-job',
      ProgressDone: 0,
      ProgressTotal: 0,
    }) as any;
  (Job as any).GetJob = async () => null;
  try {
    const status = await getQueueStatus('import-missing-job');
    expect(status.jobId).toBe('gone-job');
    expect(status.queueStatus).toBe('');
  } finally {
    (DataTransferJob as any).Browse = browse;
    (Job as any).GetJob = getJob;
  }

  (DataTransferJob as any).Browse = async () =>
    ({
      Id: 'import-purged',
      JobId: null,
      ProgressDone: 1,
      ProgressTotal: 1,
      ReportJson: { stats: { ok: 1 } },
      ReportRef: 'art-purged',
    }) as any;
  try {
    const status = await getQueueStatus('import-purged');
    expect(status.jobId).toBe('');
    expect(status.queueStatus).toBe('');
    expect(status.progressDone).toBe(1);
    expect(status.reportRef).toBe('art-purged');
  } finally {
    (DataTransferJob as any).Browse = browse;
  }
});

test('getQueueStatus joins empty progress and report fallbacks', async () => {
  resetRequestContext();
  const browse = (DataTransferJob as any).Browse.bind(DataTransferJob);
  const getJob = (Job as any).GetJob.bind(Job);
  (DataTransferJob as any).Browse = async () =>
    ({
      Id: 'import-fallback',
      JobId: 'task-fallback',
      ProgressDone: null,
      ProgressTotal: undefined,
      ReportJson: null,
      ReportRef: '',
    }) as any;
  (Job as any).GetJob = async () => ({ Id: 'task-fallback', Status: '' }) as any;
  try {
    const status = await getQueueStatus('import-fallback');
    expect(status.queueStatus).toBe('');
    expect(status.progressDone).toBe(0);
    expect(status.progressTotal).toBe(0);
    expect(status.reportJson).toBeUndefined();
    expect(status.reportRef).toBeUndefined();
  } finally {
    (DataTransferJob as any).Browse = browse;
    (Job as any).GetJob = getJob;
  }
});

test('executeImport writes report via import bridge', async () => {
  resetRequestContext();
  const root: any = (globalThis as any).$choysum;
  const previousImport = root.import;
  try {
    root.import = {
      run: async () => ({
        Profile: 'record',
        Policy: 'atomic',
        stats: { total: 2, ok: 2, error: 0, skip: 0 },
        messages: [],
        artifact_ref: 'art-1',
      }),
    };

    const enqueued = await DataTransferJob.EnqueueRecordImport({
      TargetModel: 'base.Country',
      SourceRef: 'doc-ref-3',
      SpecSnapshot: sampleSnapshot('doc-ref-3'),
    });

    const report = (await DataTransferJob.ExecuteImport(enqueued.JobId)) as Record<string, any>;
    expect(report?.stats?.ok).toBe(2);

    const row = await DataTransferJob.Browse(enqueued.DataTransferJobId, [
      'ReportJson',
      'ReportRef',
      'ProgressDone',
      'ProgressTotal',
    ] as any);
    expect((row as any).ReportJson?.stats?.ok).toBe(2);
    expect((row as any).ReportRef).toBe('art-1');
    expect((row as any).ProgressDone).toBe(2);
    expect((row as any).ProgressTotal).toBe(2);

    const status = await getQueueStatus(enqueued.DataTransferJobId);
    expect(status.reportRef).toBe('art-1');
    expect((status.reportJson as Record<string, any> | undefined)?.stats?.ok).toBe(2);
  } finally {
    if (previousImport === undefined) {
      delete root.import;
    } else {
      root.import = previousImport;
    }
  }
});

test('executeExport writes report via export bridge', async () => {
  resetRequestContext();
  const root: any = (globalThis as any).$choysum;
  const previousExport = root.export;
  let replayed: any;
  try {
    root.export = {
      run: async (spec: any) => {
        replayed = spec;
        return {
          Profile: 'record',
          stats: { total: 2, ok: 2, error: 0, skip: 0 },
          messages: [],
          artifact_ref: 'export-art-1',
        };
      },
    };

    const enqueued = await DataTransferJob.EnqueueRecordExport({
      TargetModel: 'base.Country',
      SourceRef: 'export:base.Country',
      SpecSnapshot: sampleExportSnapshot('base.Country'),
    });

    const report = (await DataTransferJob.ExecuteExport(enqueued.JobId)) as Record<string, any>;
    expect(report?.stats?.ok).toBe(2);
    expect(replayed).toBeTruthy();

    const row = await DataTransferJob.Browse(enqueued.DataTransferJobId, [
      'ReportJson',
      'ReportRef',
      'ProgressDone',
      'ProgressTotal',
      'Direction',
    ] as any);
    expect((row as any).Direction).toBe('export');
    expect((row as any).ReportJson?.stats?.ok).toBe(2);
    expect((row as any).ReportRef).toBe('export-art-1');
    expect((row as any).ProgressDone).toBe(2);
    expect((row as any).ProgressTotal).toBe(2);
  } finally {
    if (previousExport === undefined) {
      delete root.export;
    } else {
      root.export = previousExport;
    }
  }
});

test('executeImport and FinalizeReport error paths', async () => {
  resetRequestContext();
  const root: any = (globalThis as any).$choysum;
  const previousImport = root.import;
  try {
    await expectAsyncError(() => executeImport(''), /jobId is required/);
    await expectAsyncError(() => executeImport('   '), /jobId is required/);
    await expectAsyncError(() => executeImport(null as any), /jobId is required/);
    await expectAsyncError(() => executeExport(''), /jobId is required/);
    await expectAsyncError(() => executeExport('   '), /jobId is required/);
    await expectAsyncError(() => executeExport(undefined as any), /jobId is required/);
    await expectAsyncError(() => executeImport('missing-job-id'), /not found/);
    await expectAsyncError(() => DataTransferJob.FinalizeReport({ DataTransferJobId: '', Report: {} }), /DataTransferJobId is required/);

    const exportDirection = await DataTransferJob.EnqueueRecordExport({
      TargetModel: 'base.Country',
      SourceRef: 'export:doc-export-direction',
      SpecSnapshot: sampleExportSnapshot('base.Country'),
    });
    await expectAsyncError(() => executeImport(exportDirection.JobId), /ExecuteImport requires Direction=import/);
    delete root.export;
    await expectAsyncError(() => executeExport(exportDirection.JobId), /export bridge is not available/);

    const importDirection = await DataTransferJob.EnqueueRecordImport({
      TargetModel: 'base.Country',
      SourceRef: 'doc-import-direction',
      SpecSnapshot: sampleSnapshot('doc-import-direction'),
    });
    await expectAsyncError(() => executeExport(importDirection.JobId), /ExecuteExport requires Direction=export/);

    const missingDirection = await DataTransferJob.EnqueueRecordImport({
      TargetModel: 'base.Country',
      SourceRef: 'doc-missing-direction',
      SpecSnapshot: sampleSnapshot('doc-missing-direction'),
    });
    const search = (DataTransferJob as any).Search.bind(DataTransferJob);
    (DataTransferJob as any).Search = async (...args: any[]) => {
      const rows = await search(...args);
      return (rows || []).map((row: any) => ({ ...row, Direction: '' }));
    };
    root.import = {
      run: async () => ({ stats: { total: 0, ok: 0, error: 0, skip: 0 } }),
    };
    try {
      const report = (await executeImport(missingDirection.JobId)) as Record<string, any>;
      expect(report?.stats?.total).toBe(0);
    } finally {
      (DataTransferJob as any).Search = search;
    }

    const missingExportDirection = await DataTransferJob.EnqueueRecordExport({
      TargetModel: 'base.Country',
      SourceRef: 'export:doc-missing-export-direction',
      SpecSnapshot: sampleExportSnapshot('base.Country'),
    });
    (DataTransferJob as any).Search = async (...args: any[]) => {
      const rows = await search(...args);
      return (rows || []).map((row: any) => ({ ...row, Direction: '' }));
    };
    root.export = {
      run: async () => ({ stats: { total: 0, ok: 0, error: 0, skip: 0 } }),
    };
    try {
      const exportReport = (await executeExport(missingExportDirection.JobId)) as Record<string, any>;
      expect(exportReport?.stats?.total).toBe(0);
    } finally {
      (DataTransferJob as any).Search = search;
    }

    const withoutSnapshot = await DataTransferJob.EnqueueRecordImport({
      TargetModel: 'base.Country',
      SourceRef: 'doc-no-snapshot',
      SpecSnapshot: sampleSnapshot('doc-no-snapshot'),
    });
    await (DataTransferJob as any).UpdateById(withoutSnapshot.DataTransferJobId, { SpecSnapshotJson: 0 } as any);
    await expectAsyncError(() => executeImport(withoutSnapshot.JobId), /missing spec snapshot/);

    const withoutExportSnapshot = await DataTransferJob.EnqueueRecordExport({
      TargetModel: 'base.Country',
      SourceRef: 'export:doc-no-export-snapshot',
      SpecSnapshot: sampleExportSnapshot('base.Country'),
    });
    await (DataTransferJob as any).UpdateById(withoutExportSnapshot.DataTransferJobId, { SpecSnapshotJson: 0 } as any);
    await expectAsyncError(() => executeExport(withoutExportSnapshot.JobId), /missing spec snapshot/);

    delete root.import;
    const enqueued = await DataTransferJob.EnqueueRecordImport({
      TargetModel: 'base.Country',
      SourceRef: 'doc-no-bridge',
      SpecSnapshot: sampleSnapshot('doc-no-bridge'),
    });
    await expectAsyncError(() => executeImport(enqueued.JobId), /import bridge is not available/);

    root.import = {
      run: async () => null,
    };
    const nullReportJob = await DataTransferJob.EnqueueRecordImport({
      TargetModel: 'base.Country',
      SourceRef: 'doc-null-report',
      SpecSnapshot: sampleSnapshot('doc-null-report'),
    });
    const empty = await executeImport(nullReportJob.JobId);
    expect(empty).toEqual({});

    await DataTransferJob.FinalizeReport({
      DataTransferJobId: nullReportJob.DataTransferJobId,
      Report: {
        Stats: { Total: 3 },
        artifactRef: 'art-alt',
      },
    });
    const finalized = await DataTransferJob.Browse(nullReportJob.DataTransferJobId, ['ProgressTotal', 'ReportRef'] as any);
    expect((finalized as any).ProgressTotal).toBe(3);
    expect((finalized as any).ReportRef).toBe('art-alt');

    await DataTransferJob.FinalizeReport({ DataTransferJobId: nullReportJob.DataTransferJobId, Report: null as any });
    const cleared = await DataTransferJob.Browse(nullReportJob.DataTransferJobId, ['ReportJson', 'ProgressTotal'] as any);
    expect((cleared as any).ReportJson).toEqual({});
    expect((cleared as any).ProgressTotal).toBe(0);

    delete root.export;
    const exportJob = await DataTransferJob.EnqueueRecordExport({
      TargetModel: 'base.Country',
      SourceRef: 'export:base.Country',
      SpecSnapshot: sampleExportSnapshot('base.Country'),
    });
    await expectAsyncError(() => executeExport(exportJob.JobId), /export bridge is not available/);

    root.export = {
      run: async () => null,
    };
    const nullExportJob = await DataTransferJob.EnqueueRecordExport({
      TargetModel: 'base.Country',
      SourceRef: 'export:null-report',
      SpecSnapshot: sampleExportSnapshot('base.Country'),
    });
    const emptyExport = await executeExport(nullExportJob.JobId);
    expect(emptyExport).toEqual({});

    root.export = {
      run: async () => undefined,
    };
    const undefinedExportJob = await DataTransferJob.EnqueueRecordExport({
      TargetModel: 'base.Country',
      SourceRef: 'export:undefined-report',
      SpecSnapshot: sampleExportSnapshot('base.Country'),
    });
    const undefinedExport = await executeExport(undefinedExportJob.JobId);
    expect(undefinedExport).toEqual({});

    const originalSearch = DataTransferJob.Search.bind(DataTransferJob);
    const originalFinalize = DataTransferJob.FinalizeReport.bind(DataTransferJob);
    const replayed: any[] = [];
    (DataTransferJob as any).FinalizeReport = async () => ({});
    root.export = {
      run: async (spec: any) => {
        replayed.push(spec);
        return { stats: { total: 0, ok: 0, error: 0, skip: 0 } };
      },
    };
    const exportCases: Array<{ snapshot: unknown; company: unknown }> = [
      { snapshot: sampleExportSnapshot('base.Country'), company: 'co-ledger' },
      { snapshot: JSON.stringify(sampleExportSnapshot('base.Country')), company: 'co-string' },
      { snapshot: { ...sampleExportSnapshot('base.Country'), options: { company_id: 'co-frozen' } }, company: 'co-ledger' },
      { snapshot: { ...sampleExportSnapshot('base.Country'), options: { CompanyID: 'co-camel' } }, company: 'co-ledger' },
      { snapshot: '{not-json', company: 'co-bad' },
      { snapshot: JSON.stringify(['not-object']), company: 'co-array' },
      { snapshot: sampleExportSnapshot('base.Country'), company: { Id: 'co-rel' } },
      { snapshot: sampleExportSnapshot('base.Country'), company: '' },
    ];
    try {
      for (const item of exportCases) {
        (DataTransferJob as any).Search = async () => [
          {
            Id: 'dt-export-company',
            Direction: 'export',
            SpecSnapshotJson: item.snapshot,
            CompanyId: item.company,
          },
        ];
        await executeExport('job-export-company');
      }
    } finally {
      (DataTransferJob as any).Search = originalSearch;
      (DataTransferJob as any).FinalizeReport = originalFinalize;
    }
    expect(replayed[0]?.options?.company_id).toBe('co-ledger');
    expect(JSON.parse(String(replayed[1])).options.company_id).toBe('co-string');
    expect(replayed[2]?.options?.company_id).toBe('co-frozen');
    expect(replayed[3]?.options?.CompanyID).toBe('co-camel');
    expect(replayed[4]).toBe('{not-json');
    expect(replayed[5]).toBe(JSON.stringify(['not-object']));
    expect(replayed[6]?.options?.company_id).toBe('co-rel');
    expect(replayed[7]?.options?.company_id).toBeUndefined();
  } finally {
    if (previousImport === undefined) {
      delete root.import;
    } else {
      root.import = previousImport;
    }
    if (root.export) {
      delete root.export;
    }
  }
});
