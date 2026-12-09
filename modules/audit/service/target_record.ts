// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  assertRecordReadable,
  dial as defaultDial,
  type RecordProbeDialFn,
} from '@/core/service/orm/model';
import { getModelCtorFromGlobalPool } from '@/core/service/orm/model/model_ctor_lookup';
import { MetadataStorage } from '@/core/service/api/metadata';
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

const TARGET_LABEL_FIELDS = ['Id', 'DisplayName', 'Name', 'Title', 'NameChar', 'Username'] as const;

/**
 * Selection for target Search: only fields that exist on the model.
 * Unknown selection keys throw in the ORM; Partner has no Title/NameChar.
 */
export function resolveTargetLabelFields(modelName: string): string[] {
  const fallback = ['Id', 'DisplayName'];
  const ctor = getModelCtorFromGlobalPool(String(modelName || '').trim());
  if (!ctor) return fallback;
  try {
    const meta = MetadataStorage.instance.getModelMetadata(ctor as any) as {
      fields?: Map<string, unknown>;
    };
    const fields = meta?.fields;
    if (!(fields instanceof Map)) return fallback;
    const selected: string[] = ['Id'];
    for (const name of TARGET_LABEL_FIELDS) {
      if (name === 'Id') continue;
      if (fields.has(name)) selected.push(name);
    }
    return selected.length > 1 ? selected : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Normalize a candidate label from Search/Browse.
 * Accepts plain strings and translate lang maps (`{ zh_CN, en_US, ... }`).
 */
export function normalizeTargetLabel(raw: unknown): string {
  if (raw == null) return '';
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const map = raw as Record<string, unknown>;
    for (const key of ['zh_CN', 'en_US']) {
      const hit = String(map[key] ?? '').trim();
      if (hit) return hit;
    }
    for (const value of Object.values(map)) {
      const hit = String(value ?? '').trim();
      if (hit) return hit;
    }
    return '';
  }
  return String(raw).trim();
}

/**
 * Pick a human label the same way ChoyReferenceField does for polymorphic targets:
 * prefer DisplayName when it is not just the id, then Name / Title / NameChar / Username.
 */
export function pickTargetLabel(row: Record<string, unknown> | null | undefined, id: string): string | null {
  const rid = String(id ?? '').trim();
  if (!row || !rid) return null;
  const candidates = [row.DisplayName, row.Name, row.Title, row.NameChar, row.Username];
  for (const raw of candidates) {
    const label = normalizeTargetLabel(raw);
    if (!label || label === rid) continue;
    return label;
  }
  return null;
}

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
    const rows = await svc.Search(['Id', '=', id], {
      fields: resolveTargetLabelFields(modelName),
      limit: 1,
    });
    if (!Array.isArray(rows) || rows.length === 0) return null;
    return pickTargetLabel(rows[0] as Record<string, unknown>, id);
  } catch {
    return null;
  }
}
