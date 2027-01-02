// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getUserId, withUser } from '@/core/service/api/context';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { condition } from '@/core/service/api/query';
import { createServiceByModel } from '@/core/service/rpc';
import type ScheduleModel from '@/task/service/models/schedule';
import { AuthSessionExpireHooks } from './ready';

const Schedule = createServiceByModel<typeof ScheduleModel>('task.Schedule');
const scheduleName = 'auth.session.expire';

async function listExpireSchedules(): Promise<Array<Record<string, unknown>>> {
  const items = await withPermissionGraphBypass(() =>
    Schedule.Search(condition<ScheduleModel>({ And: [['Name', '=', scheduleName]] }), {
      fields: [
        'Id',
        'IsActive',
        'CronExpr',
        'Timezone',
        'TargetApp',
        'FullMethod',
        'PayloadTemplateJson',
        'SchedulerUserId',
        'TriggeredByUserId',
      ],
    } as any),
  );
  return Array.isArray(items) ? (items as Array<Record<string, unknown>>) : [];
}

async function deleteExpireSchedules(): Promise<void> {
  const items = await listExpireSchedules();
  for (const item of items) {
    const id = String(item.Id || '').trim();
    if (!id) continue;
    await withPermissionGraphBypass(() => Schedule.DeleteById(id));
  }
}

test('ensureSessionExpireSchedule requires a principal', async () => {
  const jsCtx = ((globalThis as any).$choysum.request.context ||= {});
  const prev = jsCtx.identity;
  jsCtx.identity = {};
  let threw = '';
  try {
    await AuthSessionExpireHooks.ensureSessionExpireSchedule();
  } catch (err: any) {
    threw = String(err?.message || err);
  } finally {
    jsCtx.identity = prev;
  }
  expect(threw.includes('authenticated principal')).toBe(true);
});

test('ensureSessionExpireSchedule creates, updates, and leaves a matching cron', async () => {
  const actorUserId = String(getUserId() || '').trim();
  expect(actorUserId.length > 0).toBe(true);

  await deleteExpireSchedules();
  await AuthSessionExpireHooks.ensureSessionExpireSchedule();
  let items = await listExpireSchedules();
  expect(items.length).toBe(1);
  expect(String(items[0].SchedulerUserId || '')).toBe(actorUserId);
  expect(String(items[0].CronExpr || '')).toBe('0 * * * *');

  const scheduleId = String(items[0].Id || '');
  await withPermissionGraphBypass(() =>
    Schedule.UpdateById(scheduleId, {
      PayloadTemplateJson: [],
    } as any),
  );
  await AuthSessionExpireHooks.ensureSessionExpireSchedule();
  items = await listExpireSchedules();
  expect(items.length).toBe(1);
  expect(items[0].IsActive).toBe(true);
  expect(String(items[0].CronExpr || '')).toBe('0 * * * *');

  const before = JSON.stringify(items[0]);
  await AuthSessionExpireHooks.ensureSessionExpireSchedule();
  items = await listExpireSchedules();
  expect(JSON.stringify(items[0])).toBe(before);
});

test('ensureSessionExpireSchedule updates when any schedule field drifts', async () => {
  const actorUserId = String(getUserId() || '').trim();
  await AuthSessionExpireHooks.ensureSessionExpireSchedule();
  let items = await listExpireSchedules();
  expect(items.length).toBe(1);
  const scheduleId = String(items[0].Id || '');

  const drifts: Array<Record<string, unknown>> = [
    { IsActive: false },
    { CronExpr: '1 * * * *' },
    { Timezone: 'Asia/Shanghai' },
    { TargetApp: 'task' },
    { FullMethod: 'auth.Session/Other' },
    { PayloadTemplateJson: { x: 1 } },
    { SchedulerUserId: 'other-user' },
    { TriggeredByUserId: 'other-user' },
  ];
  for (const drift of drifts) {
    if (drift.IsActive === false) {
      await withPermissionGraphBypass(() => Schedule.Deactivate({ Ids: [scheduleId] }));
    } else {
      await withPermissionGraphBypass(() => Schedule.UpdateById(scheduleId, drift as any));
    }
    await withUser(actorUserId, () => AuthSessionExpireHooks.ensureSessionExpireSchedule());
    items = await listExpireSchedules();
    expect(items.length).toBe(1);
    expect(items[0].IsActive).toBe(true);
    expect(String(items[0].CronExpr || '')).toBe('0 * * * *');
    expect(String(items[0].Timezone || '')).toBe('UTC');
    expect(String(items[0].TargetApp || '')).toBe('auth');
    expect(String(items[0].FullMethod || '')).toBe('auth.Session/CleanExpiredSessions');
    expect(String(items[0].SchedulerUserId || '')).toBe(actorUserId);
    expect(String(items[0].TriggeredByUserId || '')).toBe(actorUserId);
  }
});
