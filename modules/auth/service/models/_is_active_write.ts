// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getCurrentReq, getOrInitReqServiceState } from '@/core/service/api/context';
import { newAuthError, GrpcCode, AuthErrCode } from '../error';

type AuthActiveModel = 'User' | 'Role';

function reqState(): Record<string, unknown> | undefined {
  const req = getCurrentReq();
  return req ? (getOrInitReqServiceState(req) as Record<string, unknown>) : undefined;
}

function writeKey(model: AuthActiveModel, id: string): string {
  return `auth.${model}.isActiveWrite:${id}`;
}

/** True when Activate/Deactivate authorized an IsActive write for this row. */
export function isAuthIsActiveInternalWrite(model: AuthActiveModel, id: string | null | undefined): boolean {
  const rid = String(id || '').trim();
  if (!rid) return false;
  const state = reqState();
  if (!state) return false;
  return Number(state[writeKey(model, rid)] || 0) > 0;
}

/** Run `fn` while this row may flip IsActive. Nested calls share the same gate. */
export async function withAuthIsActiveInternalWrite<T>(
  model: AuthActiveModel,
  id: string,
  fn: () => Promise<T>,
): Promise<T> {
  const rid = String(id || '').trim();
  const state = reqState();
  if (!rid || !state) return await fn();
  const key = writeKey(model, rid);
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
export function assertAuthIsActiveWriteAllowed(opts: {
  model: AuthActiveModel;
  currentId: string;
  nextIsActive: unknown;
  prevActive: boolean;
  message: string;
}): void {
  if (opts.nextIsActive === undefined) return;
  if (Boolean(opts.nextIsActive) === opts.prevActive) return;
  if (!isAuthIsActiveInternalWrite(opts.model, opts.currentId)) {
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: opts.message,
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }
}

/** Trim, drop blanks, and keep the first occurrence of each Id. */
export function normalizeAuthIds(raw: unknown): string[] {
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
