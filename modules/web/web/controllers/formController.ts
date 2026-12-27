// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

// FormController: drives FormView (display/edit/create)
// VM: { mode, draft, original, loading, error }
// Methods: beginDisplay/beginEdit/beginCreate/reset/validate/submit/delete/provideToChildren

import { reactive, toRaw, provide } from 'vue';
import { buildUpdatePayload } from '@/core/utils/diff';
import { runWithLoading } from '@/core/web/client/loadingRegistry';
import { buildDiffFieldsMeta } from '@/web/web/composables/useOnchange';
import type { ModelStore } from '@/web/web/stores/modelStore';
import { createModelStore } from '@/web/web/stores/registry';
import { buildBrowseContext } from '@/web/web/query/context';
import { buildPlan } from '@/web/web/query/planner';
import { execute } from '@/web/web/query/executor';
import { exportFieldSelection, pathsToFieldSelection, ensureRootId } from '@/web/web/query/utils/registry/field';
import { awaitFieldSelection } from '@/web/web/query/utils/registry/fieldReady';
import type { RecordRow, DataSetSnapshot, FormViewModel, FormMode, IFormViewController } from '@/web/web/query/types';
import { createAbortableRequests, isCancellation, CancellationError } from '@/web/web/query/utils/abortable';
import { handoffCache, flashRead } from '@/web/web/query/utils/handoff';
import { getCurrentRequestContext } from '@/core/rpc/context';
import { getTokenProvider, getCSRFProvider } from '@/core/web/rpc/providers';
import { assertEnumValue, normalizeOptionalString } from '@/core/service/utils/normalization';

// FormMode & FormViewModel centralized in query/types.ts

function clone<T>(v: T): T {
  try {
    return JSON.parse(JSON.stringify(v));
  } catch {
    return v;
  }
}

/** Extract ManyToOne / ManyToOneId id from string or `{ Id }` display object. */
function relationIdOf(value: unknown): string | null {
  if (value == null || value === '') return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (typeof value === 'object' && value) {
    const id = (value as { Id?: unknown }).Id;
    if (typeof id === 'string' && id.trim()) return id.trim();
    if (typeof id === 'number' && Number.isFinite(id)) return String(id);
  }
  return null;
}

type MonetaryFieldMeta = { type?: string; currencyField?: string };

/**
 * When a monetary field is in the write payload, ensure its currencyField companion is a
 * resolvable string id. Prefer payload, then draft, then original — so a display-only
 * CurrencyId ({ DisplayName } without Id) that diff turned into null cannot clear the FK
 * and trip scale-stamp E1.
 */
function attachMonetaryCurrencyCompanions(
  payload: Record<string, unknown>,
  draft: Record<string, unknown>,
  resolveMeta: (fieldName: string) => MonetaryFieldMeta | undefined,
  original?: Record<string, unknown>
): void {
  if (!payload || typeof resolveMeta !== 'function') return;
  for (const [fieldName, value] of Object.entries(payload)) {
    if (value == null || value === '') continue;
    const fm = resolveMeta(fieldName);
    if (!fm || fm.type !== 'monetary') continue;
    const currencyField = typeof fm.currencyField === 'string' ? fm.currencyField.trim() : '';
    if (!currencyField) continue;
    const existingId = relationIdOf(payload[currencyField]);
    if (existingId) {
      payload[currencyField] = existingId;
      continue;
    }
    const fromDraft = relationIdOf(draft?.[currencyField]);
    if (fromDraft) {
      payload[currencyField] = fromDraft;
      continue;
    }
    const fromOriginal = relationIdOf(original?.[currencyField]);
    if (fromOriginal) payload[currencyField] = fromOriginal;
  }
}

function resolveStoreFieldMeta(store: { getFieldMeta?: (name: string) => MonetaryFieldMeta | undefined; metadata?: { fields?: Record<string, MonetaryFieldMeta> } }, fieldName: string): MonetaryFieldMeta | undefined {
  try {
    if (typeof store.getFieldMeta === 'function') {
      const merged = store.getFieldMeta(fieldName);
      if (merged) return merged;
    }
  } catch {
    /* ignore */
  }
  return store.metadata?.fields?.[fieldName];
}

/** Drop select-only / deny-write / declarative readonly keys from a write payload. */
function omitReadonlyWriteFields(
  values: Record<string, unknown>,
  store: { getFieldMeta?: (name: string) => { isReadonly?: boolean } | undefined; metadata?: { fields?: Record<string, { isReadonly?: boolean }> } }
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...values };
  for (const key of Object.keys(out)) {
    if (!key || key.startsWith('__')) continue;
    const meta = resolveStoreFieldMeta(store as any, key) as { isReadonly?: boolean } | undefined;
    if (meta?.isReadonly === true) delete out[key];
  }
  return out;
}

function setByPath(obj: any, path: string, value: any) {
  const parts = path.split('.').filter(Boolean);
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (cur[k] == null || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k];
  }
  cur[parts[parts.length - 1]] = value;
}

function getByPath(obj: any, path: string) {
  const parts = path.split('.').filter(Boolean);
  let cur = obj;
  for (const k of parts) {
    if (cur == null) return undefined;
    cur = cur[k];
  }
  return cur;
}

type UploadOperation = 'create' | 'update';

type PrepareUploadReq = {
  OwnerModel: string;
  FieldName: string;
  Operation: UploadOperation;
  OwnerRecordId?: string;
  BusinessRequestId: string;
  ProposedFileName?: string;
  ProposedContentType?: string;
  ProposedSizeBytes?: number;
  ChecksumSha256?: string;
  OriginalFileName?: string;
  ClientContentType?: string;
};

type PrepareUploadResp = {
  UploadId?: string;
  UploadTarget?: {
    Method?: string;
    Url?: string;
    Headers?: Record<string, string>;
  };
};

type FinalizeUploadResp = {
  AttachmentContentId?: string;
};

type AttachmentContentServiceLike = {
  PrepareUpload(req: PrepareUploadReq): Promise<PrepareUploadResp>;
  FinalizeUpload(req: { UploadId: string; BusinessRequestId: string }): Promise<FinalizeUploadResp>;
  setContext?: (ctx: Record<string, string>) => void;
  withContext?: <T>(ctx: Record<string, string>, fn: () => Promise<T>) => Promise<T>;
};

type AttachmentResolutionContext = {
  operation: UploadOperation;
  ownerModel: string;
  ownerRecordId?: string;
  fieldName: string;
  /** Required only when resolving Blob/File uploads. */
  service?: AttachmentContentServiceLike;
  store: ModelStore<any>;
};

type AttachmentResolution = { kind: 'omit' } | { kind: 'clear' } | { kind: 'set'; attachmentObjectId: string };
type AttachmentDownloadDisposition = 'inline' | 'attachment';

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function normalizeAttachmentDownloadDisposition(value: unknown): AttachmentDownloadDisposition | undefined {
  const normalized = normalizeOptionalString(value, { lower: true });
  if (!normalized) return undefined;
  return assertEnumValue(normalized, ['inline', 'attachment'] as const);
}

function resolveAttachmentDisplayFileName(raw: unknown): string | undefined {
  if (typeof File !== 'undefined' && raw instanceof File) {
    return normalizeOptionalString(raw.name);
  }

  if (!isRecord(raw)) {
    return undefined;
  }

  const fileLike = raw.file ?? raw.blob ?? raw.data;
  const fileLikeName = isRecord(fileLike) ? normalizeOptionalString(fileLike.name) : undefined;

  const displayFileName = normalizeOptionalString(raw.displayFileName);
  if (displayFileName) return displayFileName;
  const displayName = normalizeOptionalString(raw.displayName);
  if (displayName) return displayName;
  const fileName = normalizeOptionalString(raw.fileName);
  if (fileName) return fileName;
  const originalFileName = normalizeOptionalString(raw.originalFileName);
  if (originalFileName) return originalFileName;
  const proposedFileName = normalizeOptionalString(raw.proposedFileName);
  if (proposedFileName) return proposedFileName;
  return fileLikeName;
}

function resolveAttachmentFieldType(store: ModelStore<any>, fieldName: string): string | undefined {
  const metas = (store as any)?.metadata?.fields as Record<string, { type?: string }> | undefined;
  const raw = metas?.[fieldName]?.type;
  return typeof raw === 'string' ? raw.trim().toLowerCase() : undefined;
}

function buildAttachmentWritePayload(
  raw: unknown,
  attachmentObjectId: string,
  fieldType?: string
): string | Record<string, unknown> {
  const displayFileName = resolveAttachmentDisplayFileName(raw);
  let downloadDisposition = isRecord(raw) ? normalizeAttachmentDownloadDisposition(raw.downloadDisposition) : undefined;
  // Image fields render in <img>; default Bind disposition to inline when omitted.
  if (!downloadDisposition && fieldType === 'image') {
    downloadDisposition = 'inline';
  }

  if (!displayFileName && !downloadDisposition) {
    return attachmentObjectId;
  }

  const payload: Record<string, unknown> = {
    attachmentObjectId,
  };
  if (displayFileName) {
    payload.displayFileName = displayFileName;
  }
  if (downloadDisposition) {
    payload.downloadDisposition = downloadDisposition;
  }
  return payload;
}

function buildBaggage(items: Record<string, string>): string {
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(items || {})) {
    let normalizedKey = key.trim().toLowerCase();
    if (normalizedKey && !normalizedKey.startsWith('ctx.')) {
      normalizedKey = `ctx.${normalizedKey}`;
    }

    const normalizedValue = normalizeOptionalString(value);
    if (!normalizedKey || !normalizedValue) {
      continue;
    }

    pairs.push(`${encodeURIComponent(normalizedKey)}=${encodeURIComponent(normalizedValue)}`);
  }
  return pairs.join(',');
}

function isInternalDocumentUploadTarget(url: string): boolean {
  const trimmed = normalizeOptionalString(url);
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('/_document/uploads/');
  }

  const locationHref = typeof globalThis !== 'undefined' ? globalThis.location?.href : undefined;
  const locationOrigin = typeof globalThis !== 'undefined' ? globalThis.location?.origin : undefined;
  if (!locationHref || !locationOrigin) {
    return false;
  }

  try {
    const parsed = new URL(trimmed, locationHref);
    return parsed.origin === locationOrigin && parsed.pathname.startsWith('/_document/uploads/');
  } catch {
    return false;
  }
}

async function applyInternalUploadAuthHeaders(headers: Headers): Promise<void> {
  if (!headers.has('x-xsrf-token')) {
    const csrfProvider = getCSRFProvider();
    if (csrfProvider) {
      try {
        const csrfToken = normalizeOptionalString(await csrfProvider.getCSRFToken());
        if (csrfToken) {
          headers.set('X-XSRF-TOKEN', csrfToken);
        }
      } catch {
        // Keep best-effort behavior consistent with RPC CSRF interceptor.
      }
    }
  }

  if (!headers.has('authorization')) {
    const tokenProvider = getTokenProvider();
    if (tokenProvider) {
      try {
        const needRefresh = await tokenProvider.shouldRefreshToken?.();
        if (needRefresh) {
          await tokenProvider.refreshToken();
        }
      } catch {
        // Keep best-effort behavior consistent with RPC auth interceptor.
      }

      try {
        const token = normalizeOptionalString(await tokenProvider.getToken());
        if (token) {
          headers.set('Authorization', `Bearer ${token}`);
        }
      } catch {
        // Fall back to existing headers/cookies if token provider is unavailable at runtime.
      }
    }
  }

  if (!headers.has('baggage')) {
    try {
      const baggage = buildBaggage(getCurrentRequestContext());
      if (baggage) {
        headers.set('baggage', baggage);
      }
    } catch {
      // Ignore context propagation failures and let server-side auth decide.
    }
  }
}

async function describeUploadError(response: Response): Promise<string | undefined> {
  let text = '';
  try {
    text = (await response.text()).trim();
  } catch {
    return undefined;
  }

  if (!text) return undefined;

  try {
    const payload = JSON.parse(text) as {
      code?: unknown;
      message?: unknown;
      metadata?: Record<string, unknown>;
    };
    const code = normalizeOptionalString(payload?.code);
    const message = normalizeOptionalString(payload?.message);
    const reason = normalizeOptionalString(payload?.metadata?.reason);
    const stage = normalizeOptionalString(payload?.metadata?.stage);

    const details = [code, message, reason ? `reason=${reason}` : undefined, stage ? `stage=${stage}` : undefined].filter(Boolean);
    if (details.length > 0) {
      return details.join(' | ');
    }
  } catch {
    // Keep raw text fallback when response body is not JSON.
  }

  return text;
}

function isBlobLike(value: unknown): value is Blob {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { arrayBuffer?: unknown; size?: unknown };
  return typeof candidate.arrayBuffer === 'function' && typeof candidate.size === 'number';
}

function looksLikeUploadEnvelope(value: unknown): boolean {
  if (isBlobLike(value)) return true;
  if (!isRecord(value)) return false;
  if (Array.isArray(value)) return true;
  if ('attachmentObjectId' in value) return true;
  if ('file' in value || 'blob' in value || 'data' in value) return true;
  const kind = normalizeOptionalString(value.kind)?.toLowerCase();
  return kind === 'set' || kind === 'clear' || kind === 'noop';
}

/** True when normalize must call document.AttachmentContent (Prepare/Finalize upload). */
function attachmentFieldNeedsContentService(value: unknown): boolean {
  if (isBlobLike(value)) return true;
  if (!isRecord(value) || Array.isArray(value)) return false;
  const fileLike = (value as { file?: unknown; blob?: unknown; data?: unknown }).file
    ?? (value as { blob?: unknown }).blob
    ?? (value as { data?: unknown }).data;
  return isBlobLike(fileLike);
}

function isNoopAttachmentEnvelope(value: unknown): boolean {
  if (!isRecord(value) || Array.isArray(value)) return false;
  return normalizeOptionalString(value.kind)?.toLowerCase() === 'noop';
}

function attachmentFieldNames(store: ModelStore<any>): string[] {
  const metas = (store as any)?.metadata?.fields as Record<string, { type?: string }> | undefined;
  if (!metas) return [];
  return Object.entries(metas)
    .filter(([, meta]) => {
      const t = String(meta?.type || '').toLowerCase();
      return t === 'binary' || t === 'image';
    })
    .map(([fieldName]) => fieldName);
}

function hasAttachmentFieldMutation(payload: Record<string, unknown>, fields: string[]): boolean {
  if (!payload || !fields.length) return false;
  return fields.some(fieldName => Object.prototype.hasOwnProperty.call(payload, fieldName));
}

function resolveOwnerModel(store: ModelStore<any>): string {
  const fullModelName = store.fullModelName;
  if (!fullModelName) {
    throw new Error('[Attachment] store.fullModelName is required.');
  }
  return fullModelName;
}

function newBusinessRequestId(fieldName: string): string {
  const base =
    (typeof globalThis !== 'undefined' && typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2)}`) || `${Date.now()}`;
  const safeField = fieldName.replace(/[^a-zA-Z0-9_.-]/g, '_');
  return `attach.${safeField}.${base}`;
}

async function sha256Hex(blob: Blob): Promise<string | undefined> {
  if (typeof globalThis === 'undefined') return undefined;
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof subtle.digest !== 'function') return undefined;
  try {
    const bytes = await blob.arrayBuffer();
    const digest = await subtle.digest('SHA-256', bytes);
    const hash = Array.from(new Uint8Array(digest))
      .map(v => v.toString(16).padStart(2, '0'))
      .join('');
    return hash || undefined;
  } catch {
    return undefined;
  }
}

type CreateModelStore = typeof createModelStore;

function resolveAttachmentContentService(
  store: ModelStore<any>,
  createStore: CreateModelStore = createModelStore
): AttachmentContentServiceLike {
  const service = createStore('document.AttachmentContent') as unknown as AttachmentContentServiceLike;
  if (!service || typeof service.PrepareUpload !== 'function' || typeof service.FinalizeUpload !== 'function') {
    throw new Error(
      "[Attachment] document.AttachmentContent service is unavailable. Ensure module 'document' is installed and web dist artifacts are up to date."
    );
  }

  const context = typeof store.getContext === 'function' ? store.getContext() : {};
  if (context && Object.keys(context).length > 0 && typeof service.setContext === 'function') {
    service.setContext(context);
  }
  return service;
}

async function runWithStoreContext<T>(store: ModelStore<any>, service: AttachmentContentServiceLike, fn: () => Promise<T>): Promise<T> {
  const context = typeof store.getContext === 'function' ? store.getContext() : {};
  if (context && Object.keys(context).length > 0 && typeof service.withContext === 'function') {
    return await service.withContext(context, fn);
  }
  return await fn();
}

async function uploadToTarget(fieldName: string, target: NonNullable<PrepareUploadResp['UploadTarget']>, body: Blob): Promise<void> {
  const url = normalizeOptionalString(target?.Url);
  if (!url) {
    throw new Error(`[Attachment] ${fieldName}: upload target url is empty.`);
  }

  const method = (normalizeOptionalString(target?.Method) || 'PUT').toUpperCase();
  if (method !== 'PUT') {
    throw new Error(`[Attachment] ${fieldName}: unsupported upload target method '${method}'.`);
  }

  const headers = new Headers();
  const rawHeaders = target?.Headers || {};
  for (const [k, v] of Object.entries(rawHeaders)) {
    const key = normalizeOptionalString(k);
    const value = normalizeOptionalString(v);
    if (!key || !value) continue;
    headers.set(key, value);
  }

  const internalUploadTarget = isInternalDocumentUploadTarget(url);
  if (internalUploadTarget) {
    await applyInternalUploadAuthHeaders(headers);
  }

  const requestInit: RequestInit = {
    method,
    headers,
    body,
  };
  if (internalUploadTarget) {
    requestInit.credentials = 'include';
  }

  const response = await fetch(url, requestInit);

  if (!response.ok) {
    const detail = await describeUploadError(response);
    throw new Error(`[Attachment] ${fieldName}: upload failed with HTTP ${response.status}${detail ? ` (${detail})` : ''}.`);
  }
}

async function resolveUploadInputToObjectId(
  fieldName: string,
  blob: Blob,
  recordLike: Record<string, unknown> | undefined,
  ctx: AttachmentResolutionContext
): Promise<string> {
  const service = ctx.service;
  if (!service) {
    throw new Error(
      `[Attachment] ${fieldName}: document module is not installed; binary/image upload is unavailable.`
    );
  }
  const operation = ctx.operation;
  const ownerModel = ctx.ownerModel;
  const ownerRecordId = normalizeOptionalString(ctx.ownerRecordId);

  const preferredFileName = (() => {
    const fromProposed = normalizeOptionalString(recordLike?.proposedFileName);
    if (fromProposed) return fromProposed;
    const fromFileName = normalizeOptionalString(recordLike?.fileName);
    if (fromFileName) return fromFileName;
    const fromOriginal = normalizeOptionalString(recordLike?.originalFileName);
    if (fromOriginal) return fromOriginal;
    if (typeof File !== 'undefined' && blob instanceof File) {
      return normalizeOptionalString(blob.name);
    }
    return undefined;
  })();

  const contentType = (() => {
    const fromProposed = normalizeOptionalString(recordLike?.proposedContentType);
    if (fromProposed) return fromProposed;
    const fromContentType = normalizeOptionalString(recordLike?.contentType);
    if (fromContentType) return fromContentType;
    const fromClient = normalizeOptionalString(recordLike?.clientContentType);
    if (fromClient) return fromClient;
    const fromBlob = normalizeOptionalString((blob as any)?.type);
    if (fromBlob) return fromBlob;
    return 'application/octet-stream';
  })();

  const businessRequestId = normalizeOptionalString(recordLike?.businessRequestId) || newBusinessRequestId(fieldName);
  const checksumSha256 = normalizeOptionalString(recordLike?.checksumSha256) || (await sha256Hex(blob));

  const prepareReq: PrepareUploadReq = {
    OwnerModel: ownerModel,
    FieldName: fieldName,
    Operation: operation,
    OwnerRecordId: ownerRecordId,
    BusinessRequestId: businessRequestId,
    ProposedFileName: preferredFileName,
    ProposedContentType: contentType,
    ProposedSizeBytes: Number.isFinite((blob as any)?.size) ? Number((blob as any)?.size) : undefined,
    ChecksumSha256: checksumSha256,
    OriginalFileName: preferredFileName,
    ClientContentType: contentType,
  };

  const prepared = await runWithStoreContext(ctx.store, service, async () => {
    return await service.PrepareUpload(prepareReq);
  });

  const uploadId = normalizeOptionalString(prepared?.UploadId);
  const uploadTarget = prepared?.UploadTarget;
  if (!uploadId || !uploadTarget) {
    throw new Error(`[Attachment] ${fieldName}: PrepareUpload returned invalid upload target.`);
  }

  await uploadToTarget(fieldName, uploadTarget, blob);

  const finalized = await runWithStoreContext(ctx.store, service, async () => {
    return await service.FinalizeUpload({
      UploadId: uploadId,
      BusinessRequestId: businessRequestId,
    });
  });

  const attachmentObjectId = normalizeOptionalString(finalized?.AttachmentContentId);
  if (!attachmentObjectId) {
    throw new Error(`[Attachment] ${fieldName}: FinalizeUpload did not return AttachmentContentId.`);
  }

  return attachmentObjectId;
}

async function resolveAttachmentFieldValue(raw: unknown, ctx: AttachmentResolutionContext): Promise<AttachmentResolution> {
  if (raw === undefined) return { kind: 'omit' };
  if (raw === null) return { kind: 'clear' };

  const text = typeof raw === 'string' ? normalizeOptionalString(raw) : undefined;
  if (text) {
    return { kind: 'set', attachmentObjectId: text };
  }

  if (Array.isArray(raw)) {
    throw new Error(`[Attachment] ${ctx.fieldName}: array payload is not supported for binary/image fields.`);
  }

  if (isBlobLike(raw)) {
    const attachmentObjectId = await resolveUploadInputToObjectId(ctx.fieldName, raw, undefined, ctx);
    return { kind: 'set', attachmentObjectId };
  }

  if (!isRecord(raw)) {
    throw new Error(`[Attachment] ${ctx.fieldName}: expected attachmentObjectId string | null | omitted.`);
  }

  const kind = normalizeOptionalString(raw.kind)?.toLowerCase();
  if (kind === 'noop') return { kind: 'omit' };
  if (kind === 'clear') return { kind: 'clear' };

  const attachmentObjectId = normalizeOptionalString(raw.attachmentObjectId);
  if (attachmentObjectId) {
    return { kind: 'set', attachmentObjectId };
  }

  const fileLike = raw.file ?? raw.blob ?? raw.data;
  if (isBlobLike(fileLike)) {
    const objectId = await resolveUploadInputToObjectId(ctx.fieldName, fileLike, raw, ctx);
    return { kind: 'set', attachmentObjectId: objectId };
  }

  if (kind === 'set') {
    throw new Error(`[Attachment] ${ctx.fieldName}: kind='set' requires attachmentObjectId or file/blob payload.`);
  }

  throw new Error(`[Attachment] ${ctx.fieldName}: invalid attachment payload.`);
}

type AttachmentNormalizeDeps = {
  createModelStore?: CreateModelStore;
};

async function normalizeAttachmentFieldsInPayload(
  store: ModelStore<any>,
  payload: Record<string, unknown>,
  options: {
    operation: UploadOperation;
    ownerModel: string;
    ownerRecordId?: string;
    fields: string[];
  },
  deps: AttachmentNormalizeDeps = {}
): Promise<Record<string, unknown>> {
  if (!options.fields.length) return payload;

  const nextPayload: Record<string, unknown> = { ...payload };
  const needsUpload = options.fields.some(fieldName => {
    if (!Object.prototype.hasOwnProperty.call(nextPayload, fieldName)) return false;
    return attachmentFieldNeedsContentService(nextPayload[fieldName]);
  });

  // Defer AttachmentContent dial until a field actually needs Prepare/Finalize.
  // Models with binary/image metadata must still save without document installed.
  const service = needsUpload
    ? resolveAttachmentContentService(store, pickDep(deps.createModelStore, createModelStore))
    : undefined;

  for (const fieldName of options.fields) {
    if (!Object.prototype.hasOwnProperty.call(nextPayload, fieldName)) continue;

    const sourceValue = nextPayload[fieldName];

    const resolved = await resolveAttachmentFieldValue(sourceValue, {
      operation: options.operation,
      ownerModel: options.ownerModel,
      ownerRecordId: options.ownerRecordId,
      fieldName,
      service,
      store,
    });

    if (resolved.kind === 'omit') {
      delete nextPayload[fieldName];
      continue;
    }
    if (resolved.kind === 'clear') {
      nextPayload[fieldName] = null;
      continue;
    }
    nextPayload[fieldName] = buildAttachmentWritePayload(
      sourceValue,
      resolved.attachmentObjectId,
      resolveAttachmentFieldType(store, fieldName)
    );
  }

  return nextPayload;
}

async function preNormalizeDraftForDiff(
  store: ModelStore<any>,
  payload: Record<string, unknown>,
  options: {
    ownerModel: string;
    ownerRecordId?: string;
    fields: string[];
  },
  deps: AttachmentNormalizeDeps = {}
): Promise<Record<string, unknown>> {
  if (!options.fields.length) return payload;
  const candidatePayload: Record<string, unknown> = { ...payload };
  // Keep `kind: 'noop'` in the draft so buildUpdatePayload sees no change.
  // Normalizing noop → omit would drop the field and risk emitting a clear.
  const candidateFields = options.fields.filter(fieldName => {
    if (!Object.prototype.hasOwnProperty.call(candidatePayload, fieldName)) return false;
    const value = candidatePayload[fieldName];
    if (isNoopAttachmentEnvelope(value)) return false;
    return looksLikeUploadEnvelope(value);
  });
  if (!candidateFields.length) return candidatePayload;

  return await normalizeAttachmentFieldsInPayload(
    store,
    candidatePayload,
    {
      operation: 'update',
      ownerModel: options.ownerModel,
      ownerRecordId: options.ownerRecordId,
      fields: candidateFields,
    },
    deps
  );
}

/** Optional overrides used by unit tests; production callers omit this. */
export type FormControllerDeps = {
  createModelStore?: CreateModelStore;
  buildBrowseContext?: typeof buildBrowseContext;
  buildPlan?: typeof buildPlan;
  execute?: typeof execute;
  flashRead?: typeof flashRead;
  awaitFieldSelection?: typeof awaitFieldSelection;
  exportFieldSelection?: typeof exportFieldSelection;
  handoffSet?: (id: string, record: unknown) => void;
};

function pickDep<T>(override: T | undefined, fallback: T): T {
  return override !== undefined ? override : fallback;
}

function defaultHandoffSet(id: string, record: unknown): void {
  handoffCache.set(id, record);
}

export function createFormController(store: ModelStore<any>, deps: FormControllerDeps = {}): IFormViewController {
  const createStore = pickDep(deps.createModelStore, createModelStore);
  const runBuildBrowseContext = pickDep(deps.buildBrowseContext, buildBrowseContext);
  const runBuildPlan = pickDep(deps.buildPlan, buildPlan);
  const runExecute = pickDep(deps.execute, execute);
  const runFlashRead = pickDep(deps.flashRead, flashRead);
  const runAwaitFieldSelection = pickDep(deps.awaitFieldSelection, awaitFieldSelection);
  const runExportFieldSelection = pickDep(deps.exportFieldSelection, exportFieldSelection);
  const runHandoffSet = pickDep(deps.handoffSet, defaultHandoffSet);
  const attachmentDeps: AttachmentNormalizeDeps = { createModelStore: createStore };

  const vm = reactive<FormViewModel>({
    mode: 'display',
    draft: null,
    original: null,
    loading: false,
    error: null,
    result: null,
    hasAppliedOnce: false,
  });

  const aborts = createAbortableRequests();
  let loadSeq = 0;

  function formLoadingTarget(): string {
    return `form:${String((store as any).storeId ?? (store as any).model ?? 'default')}`;
  }

  async function beginDisplay(recordId: string) {
    // Do not peek handoff via flashRead here — it is one-shot and consumed in beginDisplayImpl.
    const hasFrame = !!(vm.draft || vm.original) || handoffCache.has(String(recordId));
    // `return await` so QuickJS adopts rejections (bare `return promise` can unhandle).
    return await runWithLoading(
      {
        layer: 'surface',
        target: formLoadingTarget(),
        mode: hasFrame ? 'stale' : 'block',
      },
      () => beginDisplayImpl(recordId),
    );
  }

  async function beginDisplayImpl(recordId: string) {
    const seq = ++loadSeq;
    vm.loading = true;
    vm.error = null;
    vm.mode = 'display';

    // Handoff Optimization: Check if we have a fresh object passed from a previous action
    const cached = runFlashRead(recordId);
    if (cached) {
      vm.original = clone(cached);
      vm.draft = clone(cached);
      // Construct synthetic snapshot for consistency
      const snap: DataSetSnapshot = {
        kind: 'search',
        rows: [{ kind: 'record', key: recordId, payload: cached, raw: cached } as RecordRow],
        total: 1,
        ts: Date.now(),
      };
      vm.result = snap;
      store.state.result = snap;
      vm.loading = false;
      vm.hasAppliedOnce = true;
      return cached;
    }

    try {
      // Wait once for field registration so the request can use a reduced field selection.
      try {
        if (!runExportFieldSelection((store as any).storeId)?.length) {
          await runAwaitFieldSelection(store as any, { maxTries: 5, requireNonEmpty: false });
        }
      } catch {}
      const ctx = runBuildBrowseContext(store, recordId);
      const bundle = runBuildPlan(ctx);
      const snap = await aborts.execute('form.load', async signal => {
        const r = await runExecute(bundle, store, 'form', { signal, createModelStore: createStore });
        if (signal.aborted) throw new CancellationError();
        return r;
      });
      const payload = (snap.rows?.[0] as RecordRow | undefined)?.payload ?? null;
      if (seq !== loadSeq) throw new CancellationError('Superseded');
      vm.original = payload ? clone(payload) : null;
      vm.draft = payload ? clone(payload) : null;
      vm.result = snap;
      store.state.result = snap;
      return payload;
    } catch (e) {
      if (isCancellation(e)) return; // swallow
      vm.error = e;
      throw e;
    } finally {
      if (seq === loadSeq) {
        vm.loading = false;
        // Mark settled even on failure so BusyHost can show surface error (not empty form).
        vm.hasAppliedOnce = true;
      }
    }
  }

  function beginEdit() {
    if (!vm.original) return;
    vm.mode = 'edit';
    vm.draft = clone(vm.original);
  }

  /**
   * Enter create mode and prefetch server DefaultGet into the draft.
   * Opens immediately with seed; merges server defaults with seed priority; failures keep seed.
   * DefaultGet runs under a surface frame so navigation chrome hands off instead of
   * waiting for the 2s content idle settle when create pages never called beginDisplay.
   */
  async function beginCreate(initial?: any): Promise<void> {
    const seq = ++loadSeq;
    const seed = clone(initial || {});
    vm.mode = 'create';
    vm.original = null;
    vm.draft = seed;
    vm.result = null;
    vm.error = null;
    // Bumping loadSeq supersedes beginDisplay, which then skips its finally reset.
    vm.loading = false;

    return await runWithLoading(
      { layer: 'surface', target: formLoadingTarget(), mode: 'stale' },
      () => beginCreatePrefetch(seq, seed),
    );
  }

  async function beginCreatePrefetch(seq: number, seed: Record<string, unknown>): Promise<void> {
    try {
      if (typeof (store as any).DefaultGet !== 'function') return;
      const defaults = await (store as any).DefaultGet(seed);
      if (seq !== loadSeq) return;

      const server =
        defaults && typeof defaults === 'object' && !Array.isArray(defaults)
          ? ({ ...(defaults as object) } as Record<string, unknown>)
          : {};
      // Seed wins. `clone` drops undefined keys, so explicit null / values are preserved.
      vm.draft = { ...server, ...(seed as Record<string, unknown>) };
    } catch (e) {
      if (seq !== loadSeq) return;
      console.warn('[FormController] DefaultGet prefetch failed', e);
      vm.draft = seed;
    }
  }

  function reset() {
    vm.draft = vm.original ? clone(vm.original) : null;
  }

  async function validate(): Promise<{ valid: boolean; errors: any[] }> {
    return { valid: true, errors: [] };
  }

  async function submit(): Promise<any> {
    return await runWithLoading(
      { layer: 'control', target: formLoadingTarget(), pendingLabel: 'Saving…' },
      () => submitImpl(),
    );
  }

  async function submitImpl(): Promise<any> {
    vm.loading = true;
    vm.error = null;
    try {
      const { valid, errors } = await validate();
      if (!valid) throw { message: 'Validation failed', errors };
      const payload = toRaw(vm.draft) as Record<string, unknown>;
      let result: any = null;
      let newId: string | undefined;
      const ownerModel = resolveOwnerModel(store);
      const attachmentFields = attachmentFieldNames(store);

      // Use the currently registered view fields to request fresh data from the backend.
      const rawPaths = runExportFieldSelection(store.storeId);
      const returnFields = ensureRootId(pathsToFieldSelection(rawPaths));

      if (vm.mode === 'create') {
        let createPayload = { ...(payload || {}) } as Record<string, unknown>;
        await (store as any).ensureFieldsGet?.().catch(() => undefined);
        createPayload = omitReadonlyWriteFields(createPayload, store as any);
        attachMonetaryCurrencyCompanions(createPayload, createPayload, name => resolveStoreFieldMeta(store as any, name), undefined);
        const normalizedPayload = await normalizeAttachmentFieldsInPayload(
          store,
          createPayload,
          {
            operation: 'create',
            ownerModel,
            fields: attachmentFields,
          },
          attachmentDeps
        );

        // Create(payload, returnFields) -> T
        const createRes = await store.Create(normalizedPayload, returnFields);
        result = createRes;

        if (createRes && typeof createRes === 'object') {
          // Reuse the returned record directly instead of querying again.
          const record = createRes as any;
          newId = record.Id;
          if (newId) {
            vm.original = clone(record);
            vm.draft = clone(record);
            // The outer route decides when to leave create mode, but the data is ready now.
            runHandoffSet(String(newId), record);
          }
        } else if (typeof createRes === 'string') {
          // Compatibility fallback for the legacy id-only response shape.
          newId = String(createRes);
          if (newId) {
            const draftWithId = { ...(normalizedPayload || {}), Id: newId };
            vm.original = clone(draftWithId);
            vm.draft = clone(draftWithId);
          }
        }
      } else {
        const id = vm.original?.Id;
        const ownerRecordId = normalizeOptionalString(id);
        if (!ownerRecordId) {
          throw new Error('Update failed: record id is empty.');
        }

        const original = toRaw(vm.original);
        // FieldsGet overlay must load before diff so select-only computes get isReadonly.
        await (store as any).ensureFieldsGet?.().catch(() => undefined);
        // Normalize like onchange: codegen meta has type + relationModel, not relation.
        const fieldsMeta = buildDiffFieldsMeta(store as any);
        const draftForDiff = await preNormalizeDraftForDiff(
          store,
          payload,
          {
            ownerModel,
            ownerRecordId,
            fields: attachmentFields,
          },
          attachmentDeps
        );
        let patch = buildUpdatePayload(original || {}, draftForDiff || {}, fieldsMeta) as Record<string, unknown>;
        patch = omitReadonlyWriteFields(patch, store as any);
        attachMonetaryCurrencyCompanions(
          patch,
          draftForDiff || {},
          name => resolveStoreFieldMeta(store as any, name),
          (original || {}) as Record<string, unknown>
        );
        const normalizedPatch = await normalizeAttachmentFieldsInPayload(
          store,
          patch,
          {
            operation: 'update',
            ownerModel,
            ownerRecordId,
            fields: attachmentFields,
          },
          attachmentDeps
        );
        const touchedAttachmentFields = hasAttachmentFieldMutation(normalizedPatch, attachmentFields);

        // UpdateById(id, patch, returnFields) -> Partial<T>
        // Use UpdateById and apply the returned object directly.
        const updateRes = await store.UpdateById(id, normalizedPatch, returnFields);
        result = updateRes;

        if (updateRes && typeof updateRes === 'object') {
          // Merge updated fields into original and draft state.
          // ManyToOneId bare ids keep their labels via field-local Browse/options (cross-app).
          const updated = { ...original, ...updateRes };
          vm.original = clone(updated);
          vm.draft = clone(updated);
          vm.mode = 'display';
          const recordId = updated.Id;
          if (recordId) {
            if (touchedAttachmentFields) {
              try {
                await beginDisplay(String(recordId));
              } catch (refreshError) {
                console.warn('[FormController] post-submit attachment refresh failed', refreshError);
                vm.error = null;
                vm.original = clone(updated);
                vm.draft = clone(updated);
                vm.mode = 'display';
              }
            }
            runHandoffSet(String(recordId), (vm.original as any) ?? updated);
          }
        } else {
          // Fallback to a reload when the backend does not return an updated object.
          newId = id ? String(id) : undefined;
          if (newId) {
            await beginDisplay(String(newId));
            vm.mode = 'display';
          }
        }
      }
      return result;
    } catch (e) {
      vm.error = e;
      throw e;
    } finally {
      vm.loading = false;
    }
  }

  async function remove(): Promise<any> {
    return await runWithLoading({ layer: 'control', target: formLoadingTarget() }, () => removeImpl());
  }

  async function removeImpl(): Promise<any> {
    vm.loading = true;
    vm.error = null;
    try {
      const id = vm.original?.Id;
      if (id == null) return null;
      const res = await store.DeleteById(id);
      vm.original = null;
      vm.draft = null;
      vm.mode = 'display';
      vm.result = null;
      return res;
    } catch (e) {
      vm.error = e;
      throw e;
    } finally {
      vm.loading = false;
    }
  }

  function restore(): Promise<any> {
    return runWithLoading({ layer: 'control', target: formLoadingTarget() }, restoreImpl);
  }

  async function restoreImpl(): Promise<any> {
    vm.loading = true;
    vm.error = null;
    try {
      const id = vm.original?.Id;
      if (id == null) return null;
      const res = await store.RestoreById(String(id));
      await beginDisplay(String(id));
      return res;
    } catch (e) {
      vm.error = e;
      throw e;
    } finally {
      vm.loading = false;
    }
  }

  function provideToChildren(key = 'form-root') {
    const api = {
      get mode() {
        return vm.mode;
      },
      get draft() {
        return vm.draft;
      },
      get original() {
        return vm.original;
      },
      setField(path: string, value: any) {
        if (!vm.draft) vm.draft = {};
        setByPath(vm.draft, path, value);
      },
      getField(path: string) {
        return vm.draft ? getByPath(vm.draft, path) : undefined;
      },
      onChange(_cb: (nextDraft: any) => void) {
        // Reserved for a future event queue.
      },
    };
    provide(key, api);
    return api;
  }

  const restoreAction = restore;

  const api: IFormViewController = {
    vm,
    beginDisplay,
    beginEdit,
    beginCreate,
    reset,
    validate,
    submit,
    delete: remove,
    restore: restoreAction,
    provideToChildren,
  };
  return api;
}

export type FormController = ReturnType<typeof createFormController>;

// Test hooks: lock attachment orchestration protocol without coupling to full controller lifecycle.
export const __resolveAttachmentFieldValueForTest = resolveAttachmentFieldValue;
export const __normalizeAttachmentFieldsInPayloadForTest = normalizeAttachmentFieldsInPayload;
export const __preNormalizeDraftForDiffForTest = preNormalizeDraftForDiff;
export const __looksLikeUploadEnvelopeForTest = looksLikeUploadEnvelope;
export const __attachmentFieldNeedsContentServiceForTest = attachmentFieldNeedsContentService;
export const __attachMonetaryCurrencyCompanionsForTest = attachMonetaryCurrencyCompanions;
