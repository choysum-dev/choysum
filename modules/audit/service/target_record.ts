// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  assertRecordReadable,
  dial as defaultDial,
  getModelRepository,
  pickRecordDisplayLabel,
  type RecordProbeDialFn,
} from '@/core/service/orm/model';
import { getModelCtorFromGlobalPool } from '@/core/service/orm/model/model_ctor_lookup';
import { MetadataStorage } from '@/core/service/api/metadata';
import { getCurrentReq, getOrInitReqServiceState } from '@/core/service/runtime/context';
import { AuditErrCode, GrpcCode, newAuditError } from './error';

export type TargetRecordAuthFn = (model: string, resId: string) => Promise<void>;
export type TargetRecordDialFn = RecordProbeDialFn;

let targetRecordAuthOverride: TargetRecordAuthFn | null | undefined;
let targetRecordDialOverride: TargetRecordDialFn | undefined;
/** Test-only deny-read field names for label candidates (undefined = live repo). */
let targetDenyReadFieldsOverride: string[] | undefined;

/** Request-scoped hints from field tracking (create-after-create cannot dial Search). */
const TARGET_DISPLAY_NAME_HINTS = 'audit.recordEvent.targetDisplayNameHints';
/** Fallback when no request carrier (install TaskWorker / dual-bundle bare isolate). */
const TARGET_DISPLAY_NAME_HINTS_GLOBAL = '__choysumAuditTargetDisplayNameHints';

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

/**
 * Test-only deny-read field names applied before picking a target label.
 * undefined = resolve via the target model repository.
 */
export function __setTargetDenyReadFieldsForTest(fields: string[] | undefined): void {
  targetDenyReadFieldsOverride = fields;
}

/** Label fields that may encode a deny-read source into DisplayName. */
const LABEL_SOURCE_FIELDS = ['Name', 'Title', 'NameChar', 'Username'] as const;

/**
 * Drop deny-read label candidates so sudo/nested Search cannot leak them through DisplayName.
 */
async function stripDenyReadLabelFields(
  modelName: string,
  row: Record<string, unknown>
): Promise<Record<string, unknown>> {
  let deny: string[] = [];
  if (targetDenyReadFieldsOverride !== undefined) {
    deny = targetDenyReadFieldsOverride;
  } else {
    const ctor = getModelCtorFromGlobalPool(modelName);
    // No ctor: keep dial row (selection may already be pruned); cannot evaluate deny list.
    if (!ctor) return row;
    try {
      const spec = await getModelRepository(ctor as any).getDenyReadFields();
      deny = Array.isArray(spec?.denyReadFields) ? spec.denyReadFields.map(String) : [];
    } catch {
      // Spec lookup failed (e.g. auth unavailable in isolated tests). Keep the dial
      // row: non-sudo Search already prunes deny-read fields; Append pre-resolves
      // outside sudo so this path is mainly Browse/list.
      return row;
    }
  }
  if (!deny.length) return row;
  const denySet = new Set(deny.map(name => String(name || '').trim()).filter(Boolean));
  const out: Record<string, unknown> = { ...row };
  for (const key of denySet) {
    if (key in out) delete out[key];
  }
  // DisplayName may be derived from a deny-read Name/Title/… — drop it too.
  if (LABEL_SOURCE_FIELDS.some(name => denySet.has(name))) {
    delete out.DisplayName;
  }
  return out;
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

function hintKey(model: string, resId: string): string {
  return `${model}\0${resId}`;
}

function getHintMap(): Map<string, string> {
  const state = getOrInitReqServiceState(getCurrentReq());
  if (state) {
    let map = state[TARGET_DISPLAY_NAME_HINTS];
    if (!(map instanceof Map)) {
      map = new Map<string, string>();
      state[TARGET_DISPLAY_NAME_HINTS] = map;
    }
    return map as Map<string, string>;
  }
  const g = globalThis as Record<string, unknown>;
  let map = g[TARGET_DISPLAY_NAME_HINTS_GLOBAL];
  if (!(map instanceof Map)) {
    map = new Map<string, string>();
    g[TARGET_DISPLAY_NAME_HINTS_GLOBAL] = map;
  }
  return map as Map<string, string>;
}

/**
 * Stash a target label for the next RecordEvent DisplayName compute.
 * Uses request service state when available; otherwise globalThis in this isolate.
 */
export function stashTargetDisplayNameHint(model: string, resId: string, label: string): void {
  const modelName = String(model ?? '').trim();
  const id = String(resId ?? '').trim();
  const text = String(label ?? '').trim();
  if (!modelName || !id || !text) return;
  getHintMap().set(hintKey(modelName, id), text);
}

/**
 * Read a stashed target label without clearing (CreateMany may compute many rows).
 */
export function peekTargetDisplayNameHint(model: string, resId: string): string | null {
  const modelName = String(model ?? '').trim();
  const id = String(resId ?? '').trim();
  if (!modelName || !id) return null;
  const text = String(getHintMap().get(hintKey(modelName, id)) ?? '').trim();
  return text || null;
}

/**
 * Clear a stashed target label after Append CreateMany finishes.
 */
export function clearTargetDisplayNameHint(model: string, resId: string): void {
  const modelName = String(model ?? '').trim();
  const id = String(resId ?? '').trim();
  if (!modelName || !id) return;
  getHintMap().delete(hintKey(modelName, id));
}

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

export {
  normalizeRecordDisplayLabel as normalizeTargetLabel,
  pickRecordDisplayLabel as pickTargetLabel,
} from '@/core/service/orm/model';

/**
 * Best-effort DisplayName for the business record identified by Model/ResId.
 * Returns null when the target cannot be read or has no label (caller falls back to ResId).
 */
export async function resolveTargetDisplayName(model: string, resId: string): Promise<string | null> {
  const modelName = String(model ?? '').trim();
  const id = String(resId ?? '').trim();
  if (!modelName || !id) return null;

  const hinted = peekTargetDisplayNameHint(modelName, id);
  if (hinted) return hinted;

  try {
    const dialFn = (targetRecordDialOverride || defaultDial) as TargetRecordDialFn;
    const svc = dialFn<DisplayNameSearchable | null | undefined>(modelName);
    if (!svc || typeof svc.Search !== 'function') return null;
    const rows = await svc.Search(['Id', '=', id], {
      fields: resolveTargetLabelFields(modelName),
      limit: 1,
    });
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const filtered = await stripDenyReadLabelFields(
      modelName,
      rows[0] as Record<string, unknown>
    );
    return pickRecordDisplayLabel(filtered, id);
  } catch {
    return null;
  }
}
