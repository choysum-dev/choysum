// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { normalizeOptionalString, normalizeOptionalNonNegativeInt, normalizeRefId, asRecord } from '@/core/service/utils/normalization';
import { parseISODate, toDate } from '@/core/service/utils/datetime';
import { getBackendEnvPositiveInt } from '@/core/service/runtime/env/backend_env';
import { resolveChoysum } from '@/core/service/runtime/choysum_runtime';
import { computeRetryBackoffSeconds } from '@/core/service/utils/backoff';
import { resolveGcBatchSize } from './_gc_config';
import type { UntypedQueryCondition } from '@/core/service/api/query';

const DEFAULT_UNBOUND_OBJECT_GRACE_SECONDS = 24 * 60 * 60;
const DEFAULT_CLEANUP_MAX_ATTEMPTS = 8;
const DEFAULT_CLEANUP_RETRY_BASE_SECONDS = 30;

type CleanupStateValue = 'retrying' | 'failed' | 'deleted';

type CleanupState = {
  state?: CleanupStateValue;
  attempts?: number;
  nextRetryAt?: string;
  lastError?: string;
  at?: string;
};

export type GcModelOps = {
  Search(condition: unknown, options?: unknown): Promise<unknown[]>;
  UpdateById(id: string, values: unknown, fields?: unknown): Promise<unknown>;
  DeleteById(id: string): Promise<unknown>;
};

function readCleanupState(metadata: Record<string, unknown> | undefined): CleanupState {
  const cleanup = asRecord(metadata?.cleanup);
  if (!cleanup) {
    return {};
  }
  const state = normalizeOptionalString(cleanup.state) as CleanupStateValue | undefined;
  const attempts = normalizeOptionalNonNegativeInt(cleanup.attempts);
  const nextRetryAt = normalizeOptionalString(cleanup.nextRetryAt);
  const lastError = normalizeOptionalString(cleanup.lastError);
  const at = normalizeOptionalString(cleanup.at);
  return { state, attempts, nextRetryAt, lastError, at };
}

function writeCleanupState(metadata: Record<string, unknown> | undefined, state: CleanupState): Record<string, unknown> {
  const nextMetadata: Record<string, unknown> = {
    ...(metadata || {}),
    cleanup: {
      state: state.state,
      attempts: state.attempts,
      nextRetryAt: state.nextRetryAt,
      lastError: state.lastError,
      at: state.at,
    },
  };
  return nextMetadata;
}

export async function garbageCollectUnboundObjects(
  modelOps: GcModelOps,
  nowISO?: string
): Promise<{ scannedCount: number; deletedCount: number; retriedCount: number; failedCount: number; skippedCount: number }> {
  const now = parseISODate(nowISO);
  const nowAt = now.toISOString();
  const batch = resolveGcBatchSize();
  const unboundGraceSeconds = getBackendEnvPositiveInt(
    ['CHOYSUM_DOCUMENT_ATTACHMENT_UNBOUND_OBJECT_GRACE_SECONDS', 'CHOYSUM_DOCUMENT_UNBOUND_OBJECT_GRACE_SECONDS'],
    DEFAULT_UNBOUND_OBJECT_GRACE_SECONDS
  );
  const maxAttempts = getBackendEnvPositiveInt(['CHOYSUM_DOCUMENT_CLEANUP_MAX_ATTEMPTS'], DEFAULT_CLEANUP_MAX_ATTEMPTS);
  const retryBaseSeconds = getBackendEnvPositiveInt(['CHOYSUM_DOCUMENT_CLEANUP_RETRY_BASE_SECONDS'], DEFAULT_CLEANUP_RETRY_BASE_SECONDS);
  const graceCutoff = new Date(now.getTime() - unboundGraceSeconds * 1000);

  const AttachmentBinding = (await import('./attachment_binding')).default;
  const unbindLedgersByBindingId = await loadSucceededUnbindLedgersByBindingId(batch);

  let scannedCount = 0;
  let deletedCount = 0;
  let retriedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let lastId: string | null = null;

  for (;;) {
    const baseConditions: UntypedQueryCondition[] = [['UpdatedAt', '<', graceCutoff]];
    if (lastId) {
      baseConditions.push(['Id', '>', lastId]);
    }

    const candidates = await modelOps.Search(
      { And: baseConditions },
      { limit: batch, orderBy: { field: 'Id', order: 'asc' }, fields: ['Id', 'StoredContentId', 'MetadataJson', 'UpdatedAt', 'CompanyId'] }
    );
    if (!candidates.length) break;

    const candidateIds = candidates.map(c => normalizeOptionalString((c as { Id?: unknown })?.Id)).filter((id): id is string => Boolean(id));
    const activeBindings =
      candidateIds.length > 0
        ? await AttachmentBinding.Search(
            {
              And: [
                ['AttachmentContentId', 'in', candidateIds],
                ['Status', '=', 'active'],
              ],
            },
            { fields: ['AttachmentContentId'] as const }
          )
        : [];
    const activeContentIds = new Set(activeBindings.map(b => normalizeRefId(b.AttachmentContentId)).filter((id): id is string => Boolean(id)));

    for (const candidate of candidates) {
      scannedCount += 1;
      const contentId = normalizeOptionalString((candidate as { Id?: unknown })?.Id);
      if (!contentId) {
        skippedCount += 1;
        continue;
      }

      if (activeContentIds.has(contentId)) {
        skippedCount += 1;
        continue;
      }

      const metadata = asRecord((candidate as { MetadataJson?: unknown })?.MetadataJson) ?? undefined;
      const cleanup = readCleanupState(metadata);
      const attempts = Math.max(0, Math.trunc(Number(cleanup.attempts || 0)));
      const state = normalizeOptionalString(cleanup.state)?.toLowerCase();
      if (state === 'failed' && attempts >= maxAttempts) {
        skippedCount += 1;
        continue;
      }

      const nextRetryAt = toDate(cleanup.nextRetryAt);
      if (nextRetryAt && nextRetryAt.getTime() > now.getTime()) {
        skippedCount += 1;
        continue;
      }

      const nextAttempt = attempts + 1;
      try {
        const storedContentId = normalizeRefId((candidate as { StoredContentId?: unknown })?.StoredContentId);
        if (!storedContentId) throw new Error('attachment content missing storedContentId');
        const companyId = normalizeOptionalString((candidate as { CompanyId?: unknown })?.CompanyId);

        const unboundConditions: UntypedQueryCondition[] = [
          ['AttachmentContentId', '=', contentId],
          ['Status', '=', 'unbound'],
        ];
        if (companyId) unboundConditions.push(['CompanyId', '=', companyId]);
        const unboundBindings = await AttachmentBinding.Search(
          { And: unboundConditions } as any,
          { fields: ['Id', 'OwnerModel', 'OwnerRecordId', 'FieldName'] as const }
        );
        for (const binding of unboundBindings) {
          const bindingId = normalizeOptionalString((binding as { Id?: unknown })?.Id);
          if (!bindingId) continue;
          await backfillUnbindLedgerOwnerFields(bindingId, binding as Record<string, unknown>, unbindLedgersByBindingId);
          await AttachmentBinding.DeleteById(bindingId);
        }

        await modelOps.DeleteById(contentId);

        const remainingContent = await modelOps.Search(
          { And: [['StoredContentId', '=', storedContentId]] },
          { limit: 1, fields: ['Id'] as const }
        );
        if (!remainingContent.length) {
          try {
            await deleteStoredContentPayload(storedContentId);
          } catch (payloadError) {
            await recordStoredContentCleanupFailure(storedContentId, payloadError, now, nowAt);
            throw payloadError;
          }
        }
        deletedCount += 1;
      } catch (error) {
        const message = String((error as { message?: unknown })?.message || error || 'attachment cleanup failed');
        const terminal = nextAttempt >= maxAttempts;
        const nextRetryAtISO = terminal ? undefined : new Date(now.getTime() + computeRetryBackoffSeconds(nextAttempt, retryBaseSeconds) * 1000).toISOString();
        try {
          const errorStateValues: Record<string, unknown> = {
            MetadataJson: writeCleanupState(metadata, {
              state: terminal ? 'failed' : 'retrying',
              attempts: nextAttempt,
              nextRetryAt: nextRetryAtISO,
              lastError: message.slice(0, 1024),
              at: nowAt,
            }),
          };
          const errorStateFields: string[] = ['Id', 'MetadataJson'];
          if (terminal) {
            errorStateValues.UpdatedAt = now;
            errorStateFields.push('UpdatedAt');
          }
          await modelOps.UpdateById(contentId, errorStateValues, errorStateFields);
        } catch {
          // Metadata update is best-effort; don't abort the entire GC run.
        }
        if (terminal) failedCount += 1;
        else retriedCount += 1;
      }
    }
    const lastCandidate = candidates[candidates.length - 1];
    const nextLastId = normalizeOptionalString((lastCandidate as { Id?: unknown })?.Id);
    if (!nextLastId) {
      throw new Error('Garbage collection aborted: candidate is missing a valid Id');
    }
    lastId = nextLastId;
    if (candidates.length < batch) break;
  }

  return { scannedCount, deletedCount, retriedCount, failedCount, skippedCount };
}

type UnbindLedgerRef = { id: string; requestJson: Record<string, unknown> };

function readUnbindRequestBindingId(requestJson: Record<string, unknown>): string | undefined {
  return normalizeOptionalString(requestJson.AttachmentBindingId ?? requestJson.attachmentBindingId);
}

function ledgerHasUnbindOwnerFields(requestJson: Record<string, unknown>): boolean {
  return Boolean(
    normalizeOptionalString(requestJson.OwnerModel ?? requestJson.ownerModel) &&
      normalizeOptionalString(requestJson.OwnerRecordId ?? requestJson.ownerRecordId) &&
      normalizeOptionalString(requestJson.FieldName ?? requestJson.fieldName)
  );
}

/** Indexes succeeded unbind ledger rows by the binding id stored on the request snapshot. */
async function loadSucceededUnbindLedgersByBindingId(batch: number): Promise<Map<string, UnbindLedgerRef[]>> {
  const AttachmentMutationLedger = (await import('./attachment_mutation_ledger')).default;
  const index = new Map<string, UnbindLedgerRef[]>();
  let lastId: string | null = null;

  for (;;) {
    const conditions: UntypedQueryCondition[] = [
      ['Action', '=', 'unbind'],
      ['Status', '=', 'succeeded'],
    ];
    if (lastId) {
      conditions.push(['Id', '>', lastId]);
    }
    const rows = await AttachmentMutationLedger.Search(
      { And: conditions } as any,
      { limit: batch, orderBy: { field: 'Id', order: 'asc' }, fields: ['Id', 'RequestJson'] as const } as any
    );
    if (!rows.length) break;

    for (const row of rows) {
      const ledgerId = normalizeOptionalString((row as { Id?: unknown })?.Id);
      const requestJson = asRecord((row as { RequestJson?: unknown })?.RequestJson);
      const bindingId = requestJson ? readUnbindRequestBindingId(requestJson) : null;
      if (!ledgerId || !requestJson || !bindingId) continue;
      if (ledgerHasUnbindOwnerFields(requestJson)) continue;
      const bucket = index.get(bindingId) ?? [];
      bucket.push({ id: ledgerId, requestJson });
      index.set(bindingId, bucket);
    }

    const lastRow = rows[rows.length - 1];
    const nextLastId = normalizeOptionalString((lastRow as { Id?: unknown })?.Id);
    if (!nextLastId) {
      throw new Error('Unbind ledger scan aborted: ledger row is missing a valid Id');
    }
    lastId = nextLastId;
    if (rows.length < batch) break;
  }

  return index;
}

/**
 * Copies owner fields from a still-present binding onto legacy unbind ledger rows
 * so a post-GC replay can re-check owner write authorization.
 */
async function backfillUnbindLedgerOwnerFields(
  bindingId: string,
  binding: Record<string, unknown>,
  ledgersByBindingId: Map<string, UnbindLedgerRef[]>
): Promise<void> {
  const ownerModel = normalizeOptionalString(binding.OwnerModel);
  const ownerRecordId = normalizeOptionalString(binding.OwnerRecordId);
  const fieldName = normalizeOptionalString(binding.FieldName);
  if (!ownerModel || !ownerRecordId || !fieldName) return;

  const ledgers = ledgersByBindingId.get(bindingId);
  if (!ledgers?.length) return;

  const AttachmentMutationLedger = (await import('./attachment_mutation_ledger')).default;
  for (const ledger of ledgers) {
    if (ledgerHasUnbindOwnerFields(ledger.requestJson)) continue;
    const nextRequestJson = {
      ...ledger.requestJson,
      OwnerModel: ownerModel,
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
    };
    await AttachmentMutationLedger.UpdateById(ledger.id, { RequestJson: nextRequestJson }, ['Id'] as const);
    ledger.requestJson = nextRequestJson;
  }
}

function cleanupRetryConfig(): { maxAttempts: number; retryBaseSeconds: number } {
  return {
    maxAttempts: getBackendEnvPositiveInt(['CHOYSUM_DOCUMENT_CLEANUP_MAX_ATTEMPTS'], DEFAULT_CLEANUP_MAX_ATTEMPTS),
    retryBaseSeconds: getBackendEnvPositiveInt(
      ['CHOYSUM_DOCUMENT_CLEANUP_RETRY_BASE_SECONDS'],
      DEFAULT_CLEANUP_RETRY_BASE_SECONDS
    ),
  };
}

function cleanupBlocksRetry(cleanup: CleanupState, maxAttempts: number, now: Date): boolean {
  const attempts = Math.max(0, Math.trunc(Number(cleanup.attempts || 0)));
  const state = normalizeOptionalString(cleanup.state)?.toLowerCase();
  if (state === 'failed' && attempts >= maxAttempts) return true;
  const nextRetryAt = toDate(cleanup.nextRetryAt);
  return Boolean(nextRetryAt && nextRetryAt.getTime() > now.getTime());
}

/** Persists payload-delete retry state on the stored-content row after the content row is gone. */
async function recordStoredContentCleanupFailure(
  storedContentId: string,
  error: unknown,
  now: Date,
  nowAt: string
): Promise<void> {
  const StoredContent = (await import('./stored_content')).default;
  const rows = await StoredContent.Search(
    ['Id', '=', storedContentId] as any,
    { limit: 1, fields: ['Id', 'MetadataJson', 'UpdatedAt'] as const } as any
  );
  const row = rows[0] as { MetadataJson?: unknown; UpdatedAt?: unknown } | undefined;
  if (!row) return;

  const { maxAttempts, retryBaseSeconds } = cleanupRetryConfig();
  const metadata = asRecord(row.MetadataJson) ?? undefined;
  const cleanup = readCleanupState(metadata);
  const attempts = Math.max(0, Math.trunc(Number(cleanup.attempts || 0)));
  const nextAttempt = attempts + 1;
  const terminal = nextAttempt >= maxAttempts;
  const message = String((error as { message?: unknown })?.message || error || 'stored content cleanup failed');
  const nextRetryAtISO = terminal
    ? undefined
    : new Date(now.getTime() + computeRetryBackoffSeconds(nextAttempt, retryBaseSeconds) * 1000).toISOString();
  try {
    await StoredContent.UpdateById(
      storedContentId,
      {
        MetadataJson: writeCleanupState(metadata, {
          state: terminal ? 'failed' : 'retrying',
          attempts: nextAttempt,
          nextRetryAt: nextRetryAtISO,
          lastError: message.slice(0, 1024),
          at: nowAt,
        }),
        // Keep the row eligible for the orphan sweep grace window.
        UpdatedAt: toDate(row.UpdatedAt) ?? now,
      },
      ['Id', 'MetadataJson', 'UpdatedAt'] as const
    );
  } catch {
    // Metadata update is best-effort; the next GC run can still see the orphan row.
  }
}

async function deleteStoredContentPayload(storedContentId: string): Promise<void> {
  const documentBridge = resolveChoysum()?.document;
  const deleteStoredContent =
    typeof documentBridge?.deleteStoredContent === 'function' ? documentBridge.deleteStoredContent.bind(documentBridge) : undefined;
  if (!deleteStoredContent) throw new Error('document.deleteStoredContent bridge is unavailable');
  try {
    await deleteStoredContent({ storedContentId });
  } catch (err: unknown) {
    const errBag = err as { message?: unknown; code?: unknown; status?: unknown } | null | undefined;
    const errMsg = String(errBag?.message || err).toLowerCase();
    const isNotFound =
      errMsg.includes('not found') || errMsg.includes('nosuchkey') || errBag?.code === 'NoSuchKey' || errBag?.status === 404;
    if (!isNotFound) throw err;
  }
}

/** Collects stored payloads still referenced by prepared or uploaded sessions that have not expired. */
async function collectUnexpiredUploadSessionStoredContentIds(now: Date, batch: number): Promise<Set<string>> {
  const AttachmentUploadSession = (await import('./attachment_upload_session')).default;
  const { parseUploadedPayloadRefFromUnknown } = await import('./_attachment_upload_codec');
  const ids = new Set<string>();
  let lastId: string | null = null;

  for (;;) {
    const conditions: UntypedQueryCondition[] = [
      ['Status', 'in', ['prepared', 'uploaded']],
      ['ExpiresAt', '>=', now],
    ];
    if (lastId) {
      conditions.push(['Id', '>', lastId]);
    }
    const rows = await AttachmentUploadSession.Search(
      { And: conditions } as any,
      { limit: batch, orderBy: { field: 'Id', order: 'asc' }, fields: ['Id', 'UploadedPayloadRef'] as const } as any
    );
    if (!rows.length) break;

    for (const row of rows) {
      const payloadRef = parseUploadedPayloadRefFromUnknown((row as { UploadedPayloadRef?: unknown })?.UploadedPayloadRef);
      if (payloadRef?.kind === 'stored_content' && payloadRef.storedContentId) {
        ids.add(payloadRef.storedContentId);
      }
    }

    const lastRow = rows[rows.length - 1];
    const nextLastId = normalizeOptionalString((lastRow as { Id?: unknown })?.Id);
    if (!nextLastId) {
      throw new Error('Upload session payload scan aborted: session is missing a valid Id');
    }
    lastId = nextLastId;
    if (rows.length < batch) break;
  }

  return ids;
}

/** Deletes stored payloads that no content row or unexpired upload session references after the unbound-content grace window. */
export async function garbageCollectOrphanStoredContents(
  nowISO?: string
): Promise<{ scannedCount: number; deletedCount: number; skippedCount: number }> {
  const now = parseISODate(nowISO);
  const batch = resolveGcBatchSize();
  const unboundGraceSeconds = getBackendEnvPositiveInt(
    ['CHOYSUM_DOCUMENT_ATTACHMENT_UNBOUND_OBJECT_GRACE_SECONDS', 'CHOYSUM_DOCUMENT_UNBOUND_OBJECT_GRACE_SECONDS'],
    DEFAULT_UNBOUND_OBJECT_GRACE_SECONDS
  );
  const graceCutoff = new Date(now.getTime() - unboundGraceSeconds * 1000);
  const StoredContent = (await import('./stored_content')).default;
  const AttachmentContent = (await import('./attachment_content')).default;
  const protectedStoredContentIds = await collectUnexpiredUploadSessionStoredContentIds(now, batch);
  const { maxAttempts } = cleanupRetryConfig();
  const nowAt = now.toISOString();

  let scannedCount = 0;
  let deletedCount = 0;
  let skippedCount = 0;
  let lastId: string | null = null;

  for (;;) {
    const baseConditions: UntypedQueryCondition[] = [['UpdatedAt', '<', graceCutoff]];
    if (lastId) {
      baseConditions.push(['Id', '>', lastId]);
    }
    const candidates = await StoredContent.Search(
      { And: baseConditions } as any,
      { limit: batch, orderBy: { field: 'Id', order: 'asc' }, fields: ['Id', 'MetadataJson'] as const } as any
    );
    if (!candidates.length) break;

    for (const candidate of candidates) {
      scannedCount += 1;
      const storedContentId = normalizeOptionalString((candidate as { Id?: unknown })?.Id);
      if (!storedContentId) {
        skippedCount += 1;
        continue;
      }
      const remainingContent = await AttachmentContent.Search(
        { And: [['StoredContentId', '=', storedContentId]] } as any,
        { limit: 1, fields: ['Id'] as const } as any
      );
      if (remainingContent.length || protectedStoredContentIds.has(storedContentId)) {
        skippedCount += 1;
        continue;
      }
      const cleanup = readCleanupState(asRecord((candidate as { MetadataJson?: unknown })?.MetadataJson) ?? undefined);
      if (cleanupBlocksRetry(cleanup, maxAttempts, now)) {
        skippedCount += 1;
        continue;
      }
      try {
        await deleteStoredContentPayload(storedContentId);
        deletedCount += 1;
      } catch (error) {
        await recordStoredContentCleanupFailure(storedContentId, error, now, nowAt);
        skippedCount += 1;
      }
    }

    const lastCandidate = candidates[candidates.length - 1];
    const nextLastId = normalizeOptionalString((lastCandidate as { Id?: unknown })?.Id);
    if (!nextLastId) {
      throw new Error('Stored content garbage collection aborted: candidate is missing a valid Id');
    }
    lastId = nextLastId;
    if (candidates.length < batch) break;
  }

  return { scannedCount, deletedCount, skippedCount };
}
