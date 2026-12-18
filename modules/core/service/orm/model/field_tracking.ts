// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Field tracking → audit.RecordEvent.
 *
 * Failure policy (frozen): audit AppendMany failures **block** the business write
 * (fail-closed) so compliance history is not silently dropped. Skip quietly when
 * the model is audit.RecordEvent itself (avoid recursion) or when no tracked fields
 * participate in the write.
 *
 * Delete / unlink: Append runs only after a successful repository delete. If
 * Append then fails, the error is rethrown. Model-level delete and Append are
 * not one shared unit of work; an enclosing request transaction may still roll
 * both back when the tracking error escapes the RPC.
 *
 * Under install_mode, AppendMany is resolved only in-process from `globalThis.pool`
 * (same isolate as EnsureInitdataRuntime). Dial/gRPC is forbidden then because newly
 * installed apps are not registry children until process reload ("no children to
 * pick from"). If the Model is not in the pool yet, tracking soft-skips so install
 * can finish; seed history is written when audit is already loaded into that pool.
 *
 * Callers that set `@Field({ tracking: true })` must ensure `audit` is installed
 * in the same closure (module depends or install profile); otherwise Create /
 * Update / Delete on that model fail closed when dialing RecordEvent (outside
 * install_mode).
 */

import { dial } from './model_pool';
import { MetadataStorage } from '../metadata';
import type { FieldMetadata } from '../metadata/field';
import type { ModelCtor } from './types';
import { pickRecordDisplayLabel } from './record_display_label';
import { getRuntimeAuditRecordEventCtorValue, getRuntimeGlobalPoolValue } from '@/core/utils/env';
import { asObjectRecord, asRuntimeCarrier } from '@/core/utils/object';
import type { ObjectRecord } from '../../../utils/types';
import { isInstallModeContext } from '../repository/authz';
import {
  getActiveCompanyId,
  getCurrentReq,
  getOrInitReqServiceState,
  withBypassDepths,
} from '../../runtime/context';
import type { ModelConstructor } from '../../../rpc/types';

const AUDIT_RECORD_EVENT = 'audit.RecordEvent';

/** Request-scoped depth: delete tracking may Append unlink after the target row is gone. */
const UNLINK_APPEND_AFTER_DELETE_DEPTH = 'unlinkAppendAfterDeleteDepth';
/** Fallback when no request carrier (same QuickJS isolate; shared across dual bundles). */
const UNLINK_APPEND_AFTER_DELETE_GLOBAL = '__choysumUnlinkAppendAfterDeleteDepth';

/** Request-scoped depth: create tracking may Append create without a cross-app Search probe. */
const CREATE_APPEND_AFTER_CREATE_DEPTH = 'createAppendAfterCreateDepth';
/** Fallback when no request carrier (same QuickJS isolate; shared across dual bundles). */
const CREATE_APPEND_AFTER_CREATE_GLOBAL = '__choysumCreateAppendAfterCreateDepth';

/**
 * Models already logged for install_mode soft-skip in this isolate (avoid one WARN
 * per seed row when upgrading auth before audit is in the same initdata pool).
 */
const INSTALL_MODE_SKIP_WARNED_GLOBAL = '__choysumFieldTrackingInstallSkipWarned';

export type TrackedValueEnvelope = { t: string; v: unknown };

type AppendEvent = {
  Type: string;
  FieldName?: string | null;
  Action?: string | null;
  OldValue?: TrackedValueEnvelope | null;
  NewValue?: TrackedValueEnvelope | null;
};

type AppendManyFn = (req: {
  Model: string;
  ResId: string;
  CompanyId?: string | null;
  ChangeSetId?: string | null;
  /** Human label from the write entity; avoids create-after-create dial Search misses. */
  TargetDisplayName?: string | null;
  Events: AppendEvent[];
}) => Promise<unknown>;

type RecordEventModelStub = ModelConstructor & { AppendMany: AppendManyFn };
type DialFn = (fullModelName: string) => { AppendMany?: AppendManyFn };
type ActiveCompanyIdFn = () => string | undefined;

/** Test seam: undefined = live dial; null = force missing; function = stub AppendMany. */
let appendManyOverride: AppendManyFn | null | undefined;
let dialOverride: DialFn | undefined;
let activeCompanyIdOverride: ActiveCompanyIdFn | undefined;

/**
 * True while field tracking is appending unlink events after a successful delete.
 * Survives dial serialize/deserialize (unlike payload object marks) and dual-bundle
 * copies of this module by living on the shared request state / globalThis.
 */
export function isUnlinkAppendAfterDelete(): boolean {
  return readTrackingDepthFlag(UNLINK_APPEND_AFTER_DELETE_DEPTH, UNLINK_APPEND_AFTER_DELETE_GLOBAL);
}

/** Runs fn with unlink-after-delete AppendMany allowed (request-scoped; globalThis only as fallback). */
export async function withUnlinkAppendAfterDelete<T>(fn: () => Promise<T>): Promise<T> {
  return withTrackingDepthFlag(UNLINK_APPEND_AFTER_DELETE_DEPTH, UNLINK_APPEND_AFTER_DELETE_GLOBAL, fn);
}

/**
 * True while field tracking is appending create events after a successful create.
 * Skips the target-record Search probe (the write already authorized the row; a
 * cross-app dial Search can miss dual-bundle service factories during install).
 */
export function isCreateAppendAfterCreate(): boolean {
  return readTrackingDepthFlag(CREATE_APPEND_AFTER_CREATE_DEPTH, CREATE_APPEND_AFTER_CREATE_GLOBAL);
}

/** Runs fn with create-after-create AppendMany allowed (request-scoped; globalThis only as fallback). */
export async function withCreateAppendAfterCreate<T>(fn: () => Promise<T>): Promise<T> {
  return withTrackingDepthFlag(CREATE_APPEND_AFTER_CREATE_DEPTH, CREATE_APPEND_AFTER_CREATE_GLOBAL, fn);
}

function readTrackingDepthFlag(reqKey: string, globalKey: string): boolean {
  const state = getOrInitReqServiceState(getCurrentReq());
  const reqDepth = state?.[reqKey];
  if (typeof reqDepth === 'number' && reqDepth > 0) return true;
  const g = globalThis as Record<string, unknown>;
  const globalDepth = g[globalKey];
  return typeof globalDepth === 'number' && globalDepth > 0;
}

async function withTrackingDepthFlag<T>(reqKey: string, globalKey: string, fn: () => Promise<T>): Promise<T> {
  const state = getOrInitReqServiceState(getCurrentReq());
  if (state) {
    return withBypassDepths(state, [reqKey], fn);
  }
  // No request carrier (rare / dual-bundle bare isolate): process-local depth on globalThis.
  const g = globalThis as Record<string, unknown>;
  const prev = typeof g[globalKey] === 'number' ? (g[globalKey] as number) : 0;
  g[globalKey] = prev + 1;
  try {
    return await fn();
  } finally {
    const cur = typeof g[globalKey] === 'number' ? (g[globalKey] as number) : 0;
    if (cur > 1) g[globalKey] = cur - 1;
    else delete g[globalKey];
  }
}

/**
 * Test-only override for audit AppendMany resolution.
 */
export function __setFieldTrackingAppendForTest(fn: AppendManyFn | null | undefined): void {
  appendManyOverride = fn;
}

/**
 * Test-only override for cross-app dial used when AppendMany override is unset.
 */
export function __setFieldTrackingDialForTest(fn: DialFn | undefined): void {
  dialOverride = fn;
}

/**
 * Test-only override for active-company fallback used in RecordEvent.CompanyId.
 */
export function __setFieldTrackingActiveCompanyIdForTest(fn: ActiveCompanyIdFn | undefined): void {
  activeCompanyIdOverride = fn;
}

export type FieldTrackingWriteEvent = {
  childCtor: ModelCtor;
  operation: 'create' | 'update' | 'delete';
  changedFields?: string[];
  beforeEntity?: ObjectRecord;
  afterEntity?: ObjectRecord;
};

function fullModelName(ModelCtor: ModelCtor): string {
  const meta = MetadataStorage.instance.getModelMetadata(ModelCtor);
  // Prefer decorator fullModelName/modelName — class `.name` is minified in bundles.
  const full = String(meta?.fullModelName || '').trim();
  if (full) return full;
  const app = String(meta?.application || '').trim();
  const name = String(meta?.modelName || ModelCtor?.name || '').trim();
  return app && name ? `${app}.${name}` : name;
}

function isTrackableScalar(fm: FieldMetadata | undefined): boolean {
  if (!fm || fm.tracking !== true) return false;
  const t = String(fm.type || '');
  if (t === 'OneToMany' || t === 'ManyToMany' || t === 'properties') return false;
  return true;
}

/** One WARN per model per isolate when install_mode cannot Append to audit. */
function warnInstallModeTrackingSkipOnce(trackedModel: string): void {
  const g = globalThis as Record<string, unknown>;
  let warned = g[INSTALL_MODE_SKIP_WARNED_GLOBAL];
  if (!(warned instanceof Set)) {
    warned = new Set<string>();
    g[INSTALL_MODE_SKIP_WARNED_GLOBAL] = warned;
  }
  const set = warned as Set<string>;
  if (set.has(trackedModel)) return;
  set.add(trackedModel);
  // eslint-disable-next-line no-console
  console.warn(
    `[FieldTracking] skip ${trackedModel} tracking under install_mode: ${AUDIT_RECORD_EVENT} not in local pool`
  );
}

function newChangeSetId(): string {
  const xid = (globalThis as { $choysum?: { xid?: { New?: () => string } } }).$choysum?.xid?.New?.();
  const token = typeof xid === 'string' && xid.trim() ? xid.trim() : `${Date.now()}${Math.random()}`;
  return token.slice(0, 20);
}

/** Envelope for a tracked field value. Fail-closed on JSON stringify failure. */
export function serializeTrackedValue(value: unknown, fieldType?: string): TrackedValueEnvelope | null {
  const t = String(fieldType || '').trim() || 'unknown';
  if (value === undefined || value === null) {
    return { t, v: null };
  }
  if (t === 'ManyToOne' || t === 'ManyToOneId') {
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      const id = String((value as { Id?: unknown }).Id ?? '').trim();
      return { t, v: id ? { id } : null };
    }
    const id = String(value).trim();
    return { t, v: id ? { id } : null };
  }
  if (value instanceof Date) return { t, v: value.toISOString() };
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return { t, v: value };
  }
  if (typeof value === 'bigint') return { t, v: String(value) };
  try {
    const json = JSON.stringify(value);
    if (json === undefined) return { t, v: null };
    return { t, v: JSON.parse(json) as unknown };
  } catch {
    throw new Error(`[FieldTracking] failed to serialize tracked value for type ${t}`);
  }
}

/** Resolves the model company ownership field used for RecordEvent.CompanyId. */
export function resolveTrackingCompanyField(meta: { companyField?: string } | undefined | null): string {
  const configured = String(meta?.companyField ?? '').trim();
  return configured || 'CompanyId';
}

function valuesEqual(a: unknown, b: unknown, fieldType?: string): boolean {
  if (a === b) return true;
  if (a == null && b == null) return true;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  try {
    return (
      JSON.stringify(serializeTrackedValue(a, fieldType)) ===
      JSON.stringify(serializeTrackedValue(b, fieldType))
    );
  } catch {
    return false;
  }
}

/** Test-only export for valuesEqual branch coverage. */
export function __valuesEqualForTest(a: unknown, b: unknown): boolean {
  return valuesEqual(a, b);
}

function resolveAppendMany(): AppendManyFn | null {
  if (appendManyOverride !== undefined) return appendManyOverride;
  try {
    const svc: { AppendMany?: AppendManyFn } = dialOverride
      ? dialOverride(AUDIT_RECORD_EVENT)
      : dial<RecordEventModelStub>(AUDIT_RECORD_EVENT);
    if (typeof svc?.AppendMany !== 'function') return null;
    return svc.AppendMany.bind(svc);
  } catch {
    return null;
  }
}

function bindAppendManyFromModel(model: unknown): AppendManyFn | null {
  const modelRecord = asRuntimeCarrier(model) ?? asObjectRecord(model);
  const appendMany = modelRecord?.AppendMany;
  if (typeof appendMany !== 'function') return null;
  return (appendMany as AppendManyFn).bind(model);
}

/**
 * Install-mode AppendMany: bind the Model static in-process only.
 * Prefer the globalThis ctor stash (survives dual-bundle pool Maps), then pool.get.
 * Never dial — the generated client falls through to gRPC when local misses.
 */
function resolveLocalAppendMany(): AppendManyFn | null {
  if (appendManyOverride !== undefined) return appendManyOverride;

  const stashed = bindAppendManyFromModel(getRuntimeAuditRecordEventCtorValue());
  if (stashed) return stashed;

  const poolValue = getRuntimeGlobalPoolValue();
  const poolRecord = asRuntimeCarrier(poolValue) ?? asObjectRecord(poolValue);
  const get = poolRecord?.get;
  if (typeof get !== 'function') return null;

  let model: unknown;
  try {
    model = (get as (this: unknown, name: string) => unknown).call(poolValue, AUDIT_RECORD_EVENT);
  } catch {
    return null;
  }
  return bindAppendManyFromModel(model);
}

/**
 * After a successful scalar write, append RecordEvent rows for tracked fields.
 * Fail-closed outside install_mode. Under install_mode, in-process Append only;
 * soft-skip when audit.RecordEvent is not in the initdata pool yet.
 */
export async function recordFieldTrackingEvents(event: FieldTrackingWriteEvent): Promise<void> {
  const ModelCtor = event.childCtor;
  if (!ModelCtor) return;

  const trackedModel = fullModelName(ModelCtor);
  if (!trackedModel || trackedModel === AUDIT_RECORD_EVENT) return;

  const meta = MetadataStorage.instance.getModelMetadata(ModelCtor);
  const fields = meta?.fields;
  if (!fields?.size) return;

  const hasAnyTracking = Array.from(fields.values()).some(fm => isTrackableScalar(fm));
  if (!hasAnyTracking) return;

  const resId = String(event.afterEntity?.Id ?? event.beforeEntity?.Id ?? '').trim();
  if (!resId) return;

  const companyField = resolveTrackingCompanyField(meta);
  const companyId = (() => {
    const fromRow = event.afterEntity?.[companyField] ?? event.beforeEntity?.[companyField];
    if (fromRow != null && String(fromRow).trim()) return String(fromRow).trim();
    try {
      const resolveActive = activeCompanyIdOverride || getActiveCompanyId;
      const active = String(resolveActive() || '').trim();
      return active || null;
    } catch {
      return null;
    }
  })();

  const installMode = isInstallModeContext();
  const appendMany = installMode ? resolveLocalAppendMany() : resolveAppendMany();
  if (!appendMany) {
    if (installMode) {
      warnInstallModeTrackingSkipOnce(trackedModel);
      return;
    }
    throw new Error(`[FieldTracking] ${AUDIT_RECORD_EVENT} is not available but ${trackedModel} has tracking fields`);
  }

  const events: AppendEvent[] = [];
  if (event.operation === 'create') {
    events.push({ Type: 'create', FieldName: null, OldValue: null, NewValue: null });
  } else if (event.operation === 'delete') {
    events.push({ Type: 'unlink', FieldName: null, OldValue: null, NewValue: null });
  } else {
    const changed = event.changedFields || [];
    for (const name of changed) {
      const fm = fields.get(name);
      if (!isTrackableScalar(fm)) continue;
      const before = event.beforeEntity?.[name];
      const after = event.afterEntity?.[name];
      const fieldType = String(fm?.type || '');
      if (valuesEqual(before, after, fieldType)) continue;
      events.push({
        Type: 'update',
        FieldName: name,
        OldValue: serializeTrackedValue(before, fieldType),
        NewValue: serializeTrackedValue(after, fieldType),
      });
    }
  }

  if (!events.length) return;

  // Create-after-create Append runs before dial Search can see the new row, so stash
  // a write-entity label. Update/delete entities may be partial — omit the hint and
  // let Append resolve DisplayName via dial Search instead.
  const targetDisplayName =
    event.operation === 'create'
      ? pickRecordDisplayLabel(
          (event.afterEntity || event.beforeEntity) as Record<string, unknown> | undefined,
          resId
        )
      : null;

  const payload = {
    Model: trackedModel,
    ResId: resId,
    CompanyId: companyId,
    ChangeSetId: newChangeSetId(),
    TargetDisplayName: targetDisplayName,
    Events: events,
  };
  if (event.operation === 'delete') {
    await withUnlinkAppendAfterDelete(() => appendMany(payload));
  } else if (event.operation === 'create') {
    await withCreateAppendAfterCreate(() => appendMany(payload));
  } else {
    await appendMany(payload);
  }
}
