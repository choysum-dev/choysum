// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { HookReady } from '@/core/service/api/model';
import { getUserId } from '@/core/service/api/context';
import { createServiceByModel, getServiceFactory } from '@/core/service/rpc';
import type Schedule from '@/task/service/models/schedule';
import { condition } from '@/core/service/api/query';

/** Worker routing key for issued-number expiry (not a public interactive RPC). */
export const BASE_SEQUENCE_IDEMPOTENCY_EXPIRE_FULL_METHOD = 'base.Sequence/CleanExpiredIdempotency';

const scheduleName = 'base.sequence.idempotency.expire';
const targetApp = 'base';
const fullMethod = BASE_SEQUENCE_IDEMPOTENCY_EXPIRE_FULL_METHOD;
const cronExpr = '0 * * * *';
const timezone = 'UTC';
const payloadTemplate: Record<string, unknown> = {};

function normalizePayload(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function payloadEquals(left: unknown, right: unknown): boolean {
  return JSON.stringify(normalizePayload(left)) === JSON.stringify(normalizePayload(right));
}

function needsUpdate(existing: Partial<Schedule>, actorUserId: string): boolean {
  if (existing.IsActive !== true) return true;
  if ((existing.CronExpr || '').trim() !== cronExpr) return true;
  if ((existing.Timezone || '').trim() !== timezone) return true;
  if ((existing.TargetApp || '').trim() !== targetApp) return true;
  if ((existing.FullMethod || '').trim() !== fullMethod) return true;
  if (Number(existing.TimeoutMs ?? 0) !== 0) return true;
  if (!payloadEquals(existing.PayloadTemplateJson, payloadTemplate)) return true;
  if ((existing.SchedulerUserId || '').trim() !== actorUserId) return true;
  if ((existing.TriggeredByUserId || '').trim() !== actorUserId) return true;
  return false;
}

/**
 * Ensures the issued-number expiry cron via task.Schedule after services
 * are registered. Skips when task is not installed.
 */
export class BaseSequenceIdempotencyExpireHooks {
  @HookReady()
  static async ensureSequenceIdempotencyExpireSchedule(): Promise<void> {
    if (!getServiceFactory('task.Schedule')) {
      return;
    }
    const ScheduleService = createServiceByModel<typeof Schedule>('task.Schedule');
    const actorUserId = String(getUserId() || '').trim();
    if (!actorUserId) {
      throw new Error('SchedulerUserId requires an authenticated principal (system user Id)');
    }
    const items = await ScheduleService.Search(condition<Schedule>({ And: [['Name', '=', scheduleName]] }), { limit: 1 });
    const existing = (Array.isArray(items) ? items : [])[0];
    if (!existing?.Id) {
      await ScheduleService.Create({
        IsActive: true,
        Name: scheduleName,
        TargetApp: targetApp,
        FullMethod: fullMethod,
        PayloadTemplateJson: payloadTemplate,
        SchedulerUserId: actorUserId,
        TriggeredByUserId: actorUserId,
        CronExpr: cronExpr,
        Timezone: timezone,
        TimeoutMs: 0,
      });
      return;
    }
    if (needsUpdate(existing, actorUserId)) {
      if (existing.IsActive !== true) {
        await ScheduleService.Activate({ Ids: [existing.Id] });
      }
      await ScheduleService.UpdateById(existing.Id, {
        CronExpr: cronExpr,
        Timezone: timezone,
        TargetApp: targetApp,
        FullMethod: fullMethod,
        TimeoutMs: 0,
        PayloadTemplateJson: payloadTemplate,
        SchedulerUserId: actorUserId,
        TriggeredByUserId: actorUserId,
      });
    }
  }
}
