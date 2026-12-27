// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { test, expect, page, runtime } from '@choysum/e2e';
import { createClient, type Interceptor } from '@connectrpc/connect';
import { createGrpcWebTransport } from '@connectrpc/connect-web';
import { create } from '@bufbuild/protobuf';
import { ValueSchema, ListValueSchema, StructSchema, NullValue, type Value } from '@bufbuild/protobuf/wkt';
import { loginAsE2EAdmin } from '../../auth/e2e/utils/login.ts';

/**
 * Minimal task protobuf module surface needed by the e2e smoke test.
 */
type TaskPbModule = {
  Job: any;
  Schedule: any;
  JobGetJobReqSchema: any;
  ScheduleCreateReqSchema: any;
  ScheduleTriggerScheduleReqSchema: any;
  ScheduleDeleteByIdReqSchema: any;
};

let taskPbModulePromise: Promise<TaskPbModule> | null = null;

/**
 * Loads the generated task protobuf module (bundle remaps *.generated).
 */
async function loadTaskPbModule(): Promise<TaskPbModule> {
  const mod = (await import(
    /* @vite-ignore */ './.generated/task_pb.ts' as string
  )) as TaskPbModule;
  return mod;
}

/**
 * Reuses the generated task protobuf module across test steps.
 */
async function getTaskPbModule(): Promise<TaskPbModule> {
  if (!taskPbModulePromise) {
    taskPbModulePromise = loadTaskPbModule();
  }
  return await taskPbModulePromise;
}

/**
 * Reads the persisted auth state from browser storage.
 */
async function readAuthState(): Promise<{ accessToken: string }> {
  return page.evaluate(() => {
    const raw = localStorage.getItem('choysum.auth') || sessionStorage.getItem('choysum.auth');
    if (!raw) return { accessToken: '' };
    try {
      const data = JSON.parse(raw);
      return {
        accessToken: String(data?.tokens?.accessToken || ''),
      };
    } catch {
      return { accessToken: '' };
    }
  });
}

/**
 * Converts plain JavaScript values into protobuf Value messages.
 */
function toValue(val: any): Value {
  if (val === null || val === undefined) {
    return create(ValueSchema, {
      kind: { case: 'nullValue', value: NullValue.NULL_VALUE },
    });
  }

  if (typeof val === 'string') {
    return create(ValueSchema, { kind: { case: 'stringValue', value: val } });
  }

  if (typeof val === 'number') {
    return create(ValueSchema, { kind: { case: 'numberValue', value: val } });
  }

  if (typeof val === 'boolean') {
    return create(ValueSchema, { kind: { case: 'boolValue', value: val } });
  }

  if (Array.isArray(val)) {
    const values = val.map(item => toValue(item));
    return create(ValueSchema, {
      kind: {
        case: 'listValue',
        value: create(ListValueSchema, { values }),
      },
    });
  }

  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      fields[k] = toValue(v);
    }
    return create(ValueSchema, {
      kind: {
        case: 'structValue',
        value: create(StructSchema, { fields }),
      },
    });
  }

  return create(ValueSchema, {
    kind: { case: 'nullValue', value: NullValue.NULL_VALUE },
  });
}

/**
 * Converts protobuf Value messages back into plain JavaScript values.
 */
function fromValue(v?: Value): any {
  const toJs = (x: any): any => {
    if (!x || typeof x !== 'object' || !x.kind) return x;
    switch (x.kind.case) {
      case 'nullValue':
        return null;
      case 'stringValue':
      case 'numberValue':
      case 'boolValue':
        return x.kind.value;
      case 'listValue': {
        const arr = x.kind.value?.values ?? [];
        return arr.map((it: any) => toJs(it));
      }
      case 'structValue': {
        const fields = x.kind.value?.fields ?? {};
        const obj: Record<string, any> = {};
        for (const [k, vv] of Object.entries(fields)) obj[k] = toJs(vv);
        return obj;
      }
      default:
        return null;
    }
  };
  return toJs(v);
}

/**
 * Builds an auth interceptor for gRPC-web clients.
 */
function makeAuthInterceptor(accessToken: string): Interceptor {
  return next => async req => {
    if (accessToken) {
      req.header.set('Authorization', `Bearer ${accessToken}`);
    }
    return await next(req);
  };
}

/**
 * Creates task schedule and job gRPC-web clients.
 */
function makeTaskClients(
  baseURL: string,
  accessToken: string,
  services: { Schedule: any; Job: any }
): { scheduleClient: any; jobClient: any } {
  const transport = createGrpcWebTransport({
    baseUrl: baseURL,
    interceptors: [makeAuthInterceptor(accessToken)],
  });
  return {
    scheduleClient: createClient(services.Schedule as any, transport) as any,
    jobClient: createClient(services.Job as any, transport) as any,
  };
}

test('task: create schedule and trigger job via gRPC-web', async () => {
  test.setTimeout(120_000);
  test.skip(runtime.scenario !== 'default', 'only runs under default scenario');

  const baseURL = runtime.baseURL;
  const taskPb = await getTaskPbModule();

  await loginAsE2EAdmin(page, baseURL);

  const { accessToken } = await readAuthState();
  expect(accessToken).not.toBe('');

  const clients = makeTaskClients(baseURL, accessToken, {
    Schedule: taskPb.Schedule,
    Job: taskPb.Job,
  });
  const scheduleClient: any = clients.scheduleClient;
  const jobClient: any = clients.jobClient;

  const name = `e2e-schedule-${Date.now()}`;
  const createResp: any = await (scheduleClient as any).create(
    create(taskPb.ScheduleCreateReqSchema, {
      value: toValue({
        Active: true,
        Name: name,
        TargetApp: 'auth',
        FullMethod: 'auth.User/Login',
        PayloadTemplateJson: { email: 'e2e@choysum.test' },
        CronExpr: '* * * * *',
        Timezone: 'UTC',
      }),
    })
  );

  const schedule = fromValue(createResp.result);
  const scheduleId = String(schedule?.Id || '');
  expect(scheduleId).not.toBe('');

  const triggerResp: any = await (scheduleClient as any).triggerSchedule(
    create(taskPb.ScheduleTriggerScheduleReqSchema, {
      req: toValue({
        ScheduleId: scheduleId,
        PayloadOverride: { email: 'e2e-trigger@choysum.test' },
      }),
    })
  );

  const triggerResult = fromValue(triggerResp.result);
  const jobId = String(triggerResult?.jobId || triggerResult?.JobId || triggerResult?.jobID || '');
  expect(jobId).not.toBe('');

  const jobResp: any = await (jobClient as any).getJob(
    create(taskPb.JobGetJobReqSchema, {
      jobId,
      fields: toValue(['Id', 'TargetApp', 'FullMethod', 'PayloadJson']),
    })
  );

  const job = fromValue(jobResp.result);
  expect(job?.TargetApp || job?.targetApp).toBe('auth');
  expect(job?.FullMethod || job?.fullMethod).toBe('auth.User/Login');

  await (scheduleClient as any).deleteById(
    create(taskPb.ScheduleDeleteByIdReqSchema, {
      id: scheduleId,
    })
  );
});
