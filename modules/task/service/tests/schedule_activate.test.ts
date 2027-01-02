// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Schedule from '@/task/service/models/schedule';
import { withScheduleIsActiveInternalWrite } from '@/task/service/models/_schedule_activate';
import { ChoysumError } from '@/core/service/error';
import { getCurrentReq, getOrInitReqServiceState } from '@/core/service/api/context';

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');
const CTX_OVERRIDE_KEY = Symbol.for('choysum.ctx.override');
const CTX_FROZEN_KEY = Symbol.for('choysum.ctx.frozen');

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

function resetRequestContext(): void {
  const jsCtx = ensureRequestContext();
  jsCtx.ctx = {};
  jsCtx.req = {
    depth: 0,
    companyMode: 'skip',
    recordRuleMode: 'allowlist',
    recordRuleAllow: [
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

async function createTestSchedule(isActive = true): Promise<{ id: string; name: string }> {
  const name = `activate_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
  const created = await Schedule.Create({
    IsActive: isActive,
    Name: name,
    TargetApp: 'auth',
    FullMethod: 'auth.User/Login',
    PayloadTemplateJson: {},
    CronExpr: '* * * * *',
    Timezone: 'UTC',
  });
  return { id: String(created.Id), name };
}

test('task.Schedule: UpdateById cannot change IsActive; Activate/Deactivate can', async () => {
  resetRequestContext();
  const { id, name } = await createTestSchedule(true);

  let bypassErr: unknown;
  try {
    await Schedule.UpdateById(id, { IsActive: false } as any, ['Id', 'IsActive'] as any);
  } catch (err) {
    bypassErr = err;
  }
  expect(bypassErr instanceof ChoysumError).toBe(true);
  expect(String((bypassErr as ChoysumError).message || '')).toMatch(/Activate|Deactivate/i);
  expect(Boolean((await Schedule.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);

  const deactivated = await Schedule.Deactivate({ Ids: [id] });
  expect(deactivated.Records).toEqual([{ Id: id, Name: name, IsActive: false }]);
  const afterOff = await Schedule.Browse(id, ['IsActive', 'NextRunAt'] as any);
  expect(Boolean(afterOff.IsActive)).toBe(false);
  expect(Boolean(afterOff.NextRunAt)).toBe(false);

  const activated = await Schedule.Activate({ Ids: [id] });
  expect(activated.Records).toEqual([{ Id: id, Name: name, IsActive: true }]);
  const afterOn = await Schedule.Browse(id, ['IsActive', 'NextRunAt'] as any);
  expect(Boolean(afterOn.IsActive)).toBe(true);
  expect(Boolean(afterOn.NextRunAt)).toBe(true);
});

test('task.Schedule: Create can set IsActive false', async () => {
  resetRequestContext();
  const { id } = await createTestSchedule(false);
  expect(Boolean((await Schedule.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(false);
  const activated = await Schedule.Activate({ Ids: [id] });
  expect(activated.Records[0]?.IsActive).toBe(true);
});

test('task.Schedule: Update can change Name without flipping IsActive', async () => {
  resetRequestContext();
  const { id, name } = await createTestSchedule(true);
  const nextName = `${name}_renamed`;
  await Schedule.Update(['Id', '=', id] as any, { Name: nextName } as any, ['Id', 'Name', 'IsActive'] as any);
  const row = await Schedule.Browse(id, ['Name', 'IsActive'] as any);
  expect(String((row as any).Name)).toBe(nextName);
  expect(Boolean((row as any).IsActive)).toBe(true);
});

test('task.Schedule: Activate/Deactivate fail closed on a missing Id', async () => {
  resetRequestContext();
  let missingErr: unknown;
  try {
    await Schedule.Activate({ Ids: ['schedule-missing'] });
  } catch (err) {
    missingErr = err;
  }
  expect(String((missingErr as Error)?.message || missingErr)).toMatch(/not found|NOT_FOUND/i);

  const { id } = await createTestSchedule(true);
  const originalBrowse = Schedule.Browse;
  Schedule.Browse = (async () => null) as typeof Schedule.Browse;
  let activateBrowseErr: unknown;
  try {
    await Schedule.Activate({ Ids: [id] });
  } catch (err) {
    activateBrowseErr = err;
  }
  expect(String((activateBrowseErr as Error)?.message || activateBrowseErr)).toMatch(/not found|NOT_FOUND/i);

  let deactivateBrowseErr: unknown;
  try {
    await Schedule.Deactivate({ Ids: [id] });
  } catch (err) {
    deactivateBrowseErr = err;
  } finally {
    Schedule.Browse = originalBrowse;
  }
  expect(String((deactivateBrowseErr as Error)?.message || deactivateBrowseErr)).toMatch(/not found|NOT_FOUND/i);
});

test('task.Schedule: nested IsActive write gate stays open until the outer call finishes', async () => {
  resetRequestContext();
  const req = getCurrentReq();
  const state = getOrInitReqServiceState(req) as Record<string, unknown>;
  const key = 'task.Schedule.isActiveWrite:sched-nested';
  await withScheduleIsActiveInternalWrite('sched-nested', async () => {
    await withScheduleIsActiveInternalWrite('sched-nested', async () => {
      expect(Number(state[key] || 0)).toBe(2);
    });
    expect(Number(state[key] || 0)).toBe(1);
  });
  expect(state[key]).toBeUndefined();
});

test('task.Schedule: Activate/Deactivate require Ids', async () => {
  resetRequestContext();
  let activateErr: unknown;
  try {
    await Schedule.Activate({ Ids: [] });
  } catch (err) {
    activateErr = err;
  }
  expect(String((activateErr as Error)?.message || activateErr)).toMatch(/Ids is required|INVALID_ARGUMENT/i);

  let deactivateErr: unknown;
  try {
    await Schedule.Deactivate({ Ids: [''] });
  } catch (err) {
    deactivateErr = err;
  }
  expect(String((deactivateErr as Error)?.message || deactivateErr)).toMatch(/Ids is required|INVALID_ARGUMENT/i);
});
