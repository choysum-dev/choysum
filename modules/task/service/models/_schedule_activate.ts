// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getCurrentReq, getOrInitReqServiceState } from '@/core/service/api/context';
import { GrpcCode, TaskErrCode, throwTaskError } from '../error';
import { _t } from '../i18n';

/** Schedule row loaded for Activate/Deactivate. */
export type ScheduleActiveRow = {
  Id: string;
  Name: string;
  IsActive: boolean;
};

function reqState(): Record<string, unknown> | undefined {
  const req = getCurrentReq();
  return req ? (getOrInitReqServiceState(req) as Record<string, unknown>) : undefined;
}

function writeKey(id: string): string {
  return `task.Schedule.isActiveWrite:${id}`;
}

/** True when Activate/Deactivate authorized an IsActive write for this row. */
export function isScheduleIsActiveInternalWrite(id: string | null | undefined): boolean {
  const rid = String(id || '').trim();
  if (!rid) return false;
  const state = reqState();
  if (!state) return false;
  return Number(state[writeKey(rid)] || 0) > 0;
}

/** Run `fn` while this row may flip IsActive. Nested calls share the same gate. */
export async function withScheduleIsActiveInternalWrite<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const rid = String(id || '').trim();
  const state = reqState();
  if (!rid || !state) return await fn();
  const key = writeKey(rid);
  state[key] = Number(state[key] || 0) + 1;
  try {
    return await fn();
  } finally {
    const next = Number(state[key] || 0) - 1;
    if (next <= 0) delete state[key];
    else state[key] = next;
  }
}

/** After create, refuse flipping IsActive unless Activate/Deactivate authorized the write. */
export function assertScheduleIsActiveWriteAllowed(opts: {
  currentId: string;
  nextIsActive: unknown;
  prevActive: boolean;
}): void {
  if (opts.nextIsActive === undefined) return;
  if (Boolean(opts.nextIsActive) === opts.prevActive) return;
  if (!isScheduleIsActiveInternalWrite(opts.currentId)) {
    throwTaskError(
      TaskErrCode.INVALID_ARGUMENT,
      _t('Use Schedule.Activate or Schedule.Deactivate to change active state', {
        scope: 'service/models/schedule',
      }),
    );
  }
}

/** Trim, drop blanks, and keep the first occurrence of each Id. */
export function normalizeScheduleIds(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const id = String(item || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

async function scheduleModel() {
  const { default: Schedule } = await import('./schedule');
  return Schedule;
}

/** Load Activate/Deactivate rows in request order; missing ids fail the batch. */
export async function loadScheduleActiveRows(ids: string[]): Promise<ScheduleActiveRow[]> {
  const Schedule = await scheduleModel();
  const found = await Schedule.Search(['Id', 'in', ids] as any, {
    fields: ['Id', 'Name', 'IsActive'],
    limit: ids.length,
  } as any);
  const byId = new Map<string, ScheduleActiveRow>();
  for (const row of found || []) {
    const id = String((row as { Id?: unknown }).Id || '').trim();
    if (!id) continue;
    byId.set(id, {
      Id: id,
      Name: String((row as { Name?: unknown }).Name || ''),
      IsActive: (row as { IsActive?: unknown }).IsActive !== false,
    });
  }
  const ordered: ScheduleActiveRow[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) {
      throwTaskError(
        TaskErrCode.NOT_FOUND,
        _t('schedule not found', { scope: 'service/models/schedule' }),
        GrpcCode.NotFound,
        { scheduleId: id },
      );
    }
    ordered.push(row!);
  }
  return ordered;
}
