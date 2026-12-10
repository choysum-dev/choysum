// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  assertRecordReadable,
  dial as defaultDial,
  pickRecordDisplayLabel,
  type RecordProbeDialFn,
} from '@/core/service/orm/model';
import { getModelCtorFromGlobalPool } from '@/core/service/orm/model/model_ctor_lookup';
import { MetadataStorage } from '@/core/service/api/metadata';
import { GrpcCode, MessageErrCode, newMessageError } from './error';

export type TargetRecordAuthFn = (model: string, resId: string) => Promise<void>;
export type TargetRecordDialFn = RecordProbeDialFn;

let targetRecordAuthOverride: TargetRecordAuthFn | null | undefined;
let targetRecordDialOverride: TargetRecordDialFn | undefined;

type DisplayNameSearchable = {
  Search?: (condition: unknown, options?: unknown) => Promise<unknown>;
};

const TARGET_LABEL_FIELDS = ['Id', 'DisplayName', 'Name', 'Title', 'NameChar', 'Username'] as const;

/**
 * Selection for target Search: only fields that exist on the model.
 * Unknown selection keys throw in the ORM.
 */
export function resolveTargetLabelFields(modelName: string): string[] {
  // Id-only when metadata is unavailable — requesting DisplayName on models that
  // lack the field throws in ORM selection.
  const idOnly = ['Id'];
  const ctor = getModelCtorFromGlobalPool(String(modelName || '').trim());
  if (!ctor) return idOnly;
  try {
    const meta = MetadataStorage.instance.getModelMetadata(ctor as any) as {
      fields?: Map<string, unknown>;
    };
    const fields = meta?.fields;
    if (!(fields instanceof Map)) return idOnly;
    const selected: string[] = ['Id'];
    for (const name of TARGET_LABEL_FIELDS) {
      if (name === 'Id') continue;
      if (fields.has(name)) selected.push(name);
    }
    return selected;
  } catch {
    return idOnly;
  }
}

/**
 * Best-effort DisplayName for the business record identified by Model/ResId.
 * Returns null when the target cannot be read or has no label (caller falls back).
 */
export async function resolveTargetDisplayName(model: string, resId: string): Promise<string | null> {
  const modelName = String(model ?? '').trim();
  const id = String(resId ?? '').trim();
  if (!modelName || !id) return null;

  try {
    const dialFn = (targetRecordDialOverride || defaultDial) as TargetRecordDialFn;
    const svc = dialFn<DisplayNameSearchable | null | undefined>(modelName);
    if (!svc || typeof svc.Search !== 'function') return null;
    const rows = await svc.Search(['Id', '=', id], {
      fields: resolveTargetLabelFields(modelName),
      limit: 1,
    });
    if (!Array.isArray(rows) || rows.length === 0) return null;
    return pickRecordDisplayLabel(rows[0] as Record<string, unknown>, id);
  } catch {
    return null;
  }
}

/**
 * Label for an auth.User token that may be either Id or Username (legacy chat pairs).
 * Prefer Id lookup; fall back to exact Username match.
 */
export async function resolveAuthUserLabel(token: unknown): Promise<string | null> {
  const raw = String(token ?? '').trim();
  if (!raw) return null;
  const byId = await resolveTargetDisplayName('auth.User', raw);
  if (byId) return byId;

  try {
    const dialFn = (targetRecordDialOverride || defaultDial) as TargetRecordDialFn;
    const svc = dialFn<DisplayNameSearchable | null | undefined>('auth.User');
    if (!svc || typeof svc.Search !== 'function') return null;
    const rows = await svc.Search(['Username', '=', raw], {
      fields: resolveTargetLabelFields('auth.User'),
      limit: 1,
    });
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const id = String((rows[0] as { Id?: unknown }).Id ?? '').trim() || raw;
    return pickRecordDisplayLabel(rows[0] as Record<string, unknown>, id);
  } catch {
    return null;
  }
}

/**
 * Test-only override for target-record read checks.
 * undefined = live dial Search; null = force deny; function = stub.
 */
export function __setMessageTargetRecordAuthForTest(fn: TargetRecordAuthFn | null | undefined): void {
  targetRecordAuthOverride = fn;
}

/**
 * Test-only override for the live target dial used when auth override is unset.
 */
export function __setMessageTargetRecordDialForTest(fn: TargetRecordDialFn | undefined): void {
  targetRecordDialOverride = fn;
}

/** Backward-compatible aliases used by Follower tests. */
export const __setMessageFollowTargetAuthForTest = __setMessageTargetRecordAuthForTest;
export const __setMessageFollowDialForTest = __setMessageTargetRecordDialForTest;

function permissionDenied(message: string) {
  return newMessageError({ code: MessageErrCode.PERMISSION_DENIED, message }).withGrpcCode(GrpcCode.PermissionDenied);
}

/**
 * Confirms the caller can Search the underlying business record identified by Model/ResId.
 * Delegates the dial Search probe to core {@link assertRecordReadable}; wraps failures as message PERMISSION_DENIED.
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
