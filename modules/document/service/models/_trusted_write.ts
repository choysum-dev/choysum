// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getCurrentReq } from '@/core/service/api/context';
import { withPermissionGraphBypass, withRecordRuleAndFieldRuleBypass } from '@/core/service/api/authz_bypass';
import { DocumentErrCode, GrpcCode, throwDocumentError } from '../error';
import { createTranslate } from '@/core/service/i18n';

const TRUST_DOCUMENT_WRITE_KEY = '__documentTrustInternalWriteDepth';
let unboundDepth = 0;

const { _t } = createTranslate('document');

function requestBag(): Record<string, unknown> | undefined {
  return getCurrentReq() as Record<string, unknown> | undefined;
}

/** True while upload/bind/GC workflow is writing document storage-plane rows. */
export function isTrustedDocumentWrite(): boolean {
  const req = requestBag();
  if (!req) return unboundDepth > 0;
  const depth = req[TRUST_DOCUMENT_WRITE_KEY];
  return typeof depth === 'number' && depth > 0;
}

/**
 * Upload/bind/download/GC run as the session user against internal ledgers.
 * Model deny on those tables is gated at the custom verb; nested Search/Create
 * still needs record/field-rule bypass.
 */
export async function withDocumentStorageWorkflow<R>(fn: () => Promise<R>): Promise<R> {
  return withTrustedDocumentWrite(() => withPermissionGraphBypass(fn));
}

/**
 * GC must keep company filters on Search/Delete. companyMode=skip unfilters
 * reads, but write-scope checks still reject rows from other companies.
 */
export async function withDocumentGcWorkflow<R>(fn: () => Promise<R>): Promise<R> {
  return withTrustedDocumentWrite(() => withRecordRuleAndFieldRuleBypass(fn));
}

/** Allows storage-plane CRUD for the duration of `fn`. */
export async function withTrustedDocumentWrite<R>(fn: () => Promise<R>): Promise<R> {
  const req = requestBag();
  if (!req) {
    unboundDepth += 1;
    try {
      return await fn();
    } finally {
      unboundDepth -= 1;
    }
  }
  req[TRUST_DOCUMENT_WRITE_KEY] =
    (typeof req[TRUST_DOCUMENT_WRITE_KEY] === 'number' ? req[TRUST_DOCUMENT_WRITE_KEY] : 0) + 1;
  try {
    return await fn();
  } finally {
    const depth = typeof req[TRUST_DOCUMENT_WRITE_KEY] === 'number' ? req[TRUST_DOCUMENT_WRITE_KEY] : 1;
    const remaining = depth - 1;
    if (remaining <= 0) delete req[TRUST_DOCUMENT_WRITE_KEY];
    else req[TRUST_DOCUMENT_WRITE_KEY] = remaining;
  }
}

/** Rejects interactive Create/Update/Delete on storage-plane ledgers. */
export function assertTrustedDocumentWrite(): void {
  if (isTrustedDocumentWrite()) return;
  throwDocumentError(
    DocumentErrCode.WRITE_FORBIDDEN,
    _t('Document storage records can only be changed by the attachment workflow', {
      scope: 'service/models/_trusted_write',
    }),
    GrpcCode.FailedPrecondition
  );
}
