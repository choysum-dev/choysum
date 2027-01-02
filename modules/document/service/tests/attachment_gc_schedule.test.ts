// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getUserId } from '@/core/service/api/context';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { condition } from '@/core/service/api/query';
import { createServiceByModel } from '@/core/service/rpc';
import type ScheduleModel from '@/task/service/models/schedule';

const Schedule = createServiceByModel<typeof ScheduleModel>('task.Schedule');
const scheduleName = 'document.attachment.gc';

function registeredGcHook(): () => Promise<void> {
  const g = globalThis as any;
  const root =
    g.__choysum_hook_module_roots__?.document?.document ||
    g.document?.document ||
    {};
  const fn = root?.hook?.ensureAttachmentGcSchedule;
  if (typeof fn !== 'function') {
    throw new Error('ensureAttachmentGcSchedule is not registered');
  }
  return fn as () => Promise<void>;
}

async function listGcSchedules(): Promise<Array<Record<string, unknown>>> {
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

async function deleteGcSchedules(): Promise<void> {
  const items = await listGcSchedules();
  for (const item of items) {
    const id = String(item.Id || '').trim();
    if (!id) continue;
    await withPermissionGraphBypass(() => Schedule.DeleteById(id));
  }
}

test('ensureAttachmentGcSchedule requires an authenticated principal', async () => {
  const jsCtx = ((globalThis as any).$choysum.request.context ||= {});
  const prev = jsCtx.identity;
  jsCtx.identity = {};
  let threw = false;
  try {
    await registeredGcHook()();
  } catch (err) {
    threw = String(err).includes('authenticated principal');
  } finally {
    jsCtx.identity = prev;
  }
  expect(threw).toBe(true);
});

test('ensureAttachmentGcSchedule reactivates an inactive drifted cron', async () => {
  const actorUserId = String(getUserId() || '').trim();
  expect(actorUserId.length > 0).toBe(true);

  await deleteGcSchedules();
  await withPermissionGraphBypass(() =>
    Schedule.Create({
      IsActive: false,
      Name: scheduleName,
      TargetApp: 'document',
      FullMethod: 'document.Attachment/RunGarbageCollection',
      PayloadTemplateJson: {},
      SchedulerUserId: actorUserId,
      TriggeredByUserId: actorUserId,
      CronExpr: '* * * * *',
      Timezone: 'UTC',
      TimeoutMs: 0,
    } as any),
  );

  await registeredGcHook()();
  const items = await listGcSchedules();
  expect(items.length).toBe(1);
  expect(items[0].IsActive).toBe(true);
  expect(String(items[0].CronExpr || '')).toBe('*/5 * * * *');
});
