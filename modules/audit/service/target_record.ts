// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  assertRecordReadable,
  dial as defaultDial,
  type RecordProbeDialFn,
} from '@/core/service/orm/model';
import { AuditErrCode, GrpcCode, newAuditError } from './error';

export type TargetRecordAuthFn = (model: string, resId: string) => Promise<void>;
export type TargetRecordDialFn = RecordProbeDialFn;

let targetRecordAuthOverride: TargetRecordAuthFn | null | undefined;
let targetRecordDialOverride: TargetRecordDialFn | undefined;

/**
 * Test-only override for RecordEvent target-record read checks.
 * undefined = live dial Search; null = force deny; function = stub.
 */
export function __setRecordEventTargetAuthForTest(fn: TargetRecordAuthFn | null | undefined): void {
  targetRecordAuthOverride = fn;
}

/**
 * Test-only override for the live target dial used when auth override is unset.
 */
export function __setRecordEventTargetDialForTest(fn: TargetRecordDialFn | undefined): void {
  targetRecordDialOverride = fn;
}

function permissionDenied(message: string) {
  return newAuditError({ code: AuditErrCode.PERMISSION_DENIED, message }).withGrpcCode(GrpcCode.PermissionDenied);
}

/**
 * Confirms the caller can Search the underlying business record identified by Model/ResId.
 * Delegates the dial Search probe to core {@link assertRecordReadable}; wraps failures as audit PERMISSION_DENIED.
 */
export async function assertTargetRecordReadable(model: string, resId: string, deniedMessage: string): Promise<void> {
  if (targetRecordAuthOverride !== undefined) {
    if (targetRecordAuthOverride === null) {
      throw permissionDenied(deniedMessage);
    }
    await targetRecordAuthOverride(model, resId);
    return;
  }

  try {
    await assertRecordReadable(model, resId, {
      dial: targetRecordDialOverride,
      message: deniedMessage,
    });
  } catch {
    throw permissionDenied(deniedMessage);
  }
}

type DisplayNameSearchable = {
  Search?: (condition: unknown, options?: unknown) => Promise<unknown>;
};

/**
 * Best-effort DisplayName for the business record identified by Model/ResId.
 * Returns null when the target cannot be read or has no label (caller falls back to ResId).
 */
export async function resolveTargetDisplayName(model: string, resId: string): Promise<string | null> {
  const modelName = String(model ?? '').trim();
  const id = String(resId ?? '').trim();
  if (!modelName || !id) return null;

  try {
    const dialFn = (targetRecordDialOverride || defaultDial) as TargetRecordDialFn;
    const svc = dialFn<DisplayNameSearchable | null | undefined>(modelName);
    if (!svc || typeof svc.Search !== 'function') return null;
    const rows = await svc.Search(['Id', '=', id], { fields: ['Id', 'DisplayName'], limit: 1 });
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const label = String((rows[0] as { DisplayName?: unknown })?.DisplayName ?? '').trim();
    return label || null;
  } catch {
    return null;
  }
}
