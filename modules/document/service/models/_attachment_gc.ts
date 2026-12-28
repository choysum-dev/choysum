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

function attachmentIsAttached(row: unknown): boolean {
  return Boolean(normalizeOptionalString((row as { OwnerRecordId?: unknown })?.OwnerRecordId));
}

function gcEligibleAt(row: unknown): Date | undefined {
  const unboundAt = toDate((row as { UnboundAt?: unknown })?.UnboundAt);
  if (unboundAt) return unboundAt;
  return toDate((row as { UpdatedAt?: unknown })?.UpdatedAt) ?? toDate((row as { CreatedAt?: unknown })?.CreatedAt);
}

/** Collects unattached attachments whose UnboundAt or UpdatedAt is past the grace window. */
export async function garbageCollectUnboundAttachments(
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

  let scannedCount = 0;
  let deletedCount = 0;
  let retriedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let lastId: string | null = null;

  for (;;) {
    const baseConditions: UntypedQueryCondition[] = [
      ['UpdatedAt', '<', graceCutoff],
      ['OwnerRecordId', '=', null],
    ];
    if (lastId) {
      baseConditions.push(['Id', '>', lastId]);
    }

    const candidates = await modelOps.Search(
      { And: baseConditions },
      {
        limit: batch,
        orderBy: { field: 'Id', order: 'asc' },
        fields: ['Id', 'StoredContentId', 'MetadataJson', 'UpdatedAt', 'CreatedAt', 'UnboundAt', 'OwnerRecordId', 'CompanyId'],
      }
    );
    if (!candidates.length) break;

    for (const candidate of candidates) {
      scannedCount += 1;
      const attachmentId = normalizeOptionalString((candidate as { Id?: unknown })?.Id);
      if (!attachmentId) {
        skippedCount += 1;
        continue;
      }

      if (attachmentIsAttached(candidate)) {
        skippedCount += 1;
        continue;
      }

      const eligibleAt = gcEligibleAt(candidate);
      if (!eligibleAt || eligibleAt.getTime() > graceCutoff.getTime()) {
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
        if (!storedContentId) throw new Error('attachment missing storedContentId');

        await modelOps.DeleteById(attachmentId);

        const remainingAttachments = await modelOps.Search(
          { And: [['StoredContentId', '=', storedContentId]] },
          { limit: 1, fields: ['Id'] as const }
        );
        if (!remainingAttachments.length) {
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
          await modelOps.UpdateById(attachmentId, errorStateValues, errorStateFields);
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

/** Persists payload-delete retry state on the stored-content row after the attachment row is gone. */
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
  const UploadSession = (await import('./upload_session')).default;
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
    const rows = await UploadSession.Search(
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

/** Deletes stored payloads that no attachment row or unexpired upload session references after the unbound grace window. */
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
  const Attachment = (await import('./attachment')).default;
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
      const remainingAttachments = await Attachment.Search(
        { And: [['StoredContentId', '=', storedContentId]] } as any,
        { limit: 1, fields: ['Id'] as const } as any
      );
      if (remainingAttachments.length || protectedStoredContentIds.has(storedContentId)) {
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
