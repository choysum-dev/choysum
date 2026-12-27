// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getActiveCompanyId } from '@/core/service/api/context';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { DocumentErrCode, GrpcCode, throwDocumentError } from '../error';
import { createTranslate } from '@/core/service/i18n';

const { _t } = createTranslate('document');

/** Resolve CompanyId from the inbound value or the session active company. */
export function resolveLibraryCompanyId(raw: unknown): string {
  const fromValue = normalizeRefId(raw);
  if (fromValue) return fromValue;
  const active = String(getActiveCompanyId() || '').trim();
  if (active) return active;
  throw throwDocumentError(
    DocumentErrCode.INVALID_ARGUMENT,
    _t('CompanyId is required', { scope: 'service/models/_library_company' }),
    GrpcCode.InvalidArgument,
    { field: 'CompanyId' },
  );
}

let fallbackMutationSeq = 0;

/** New mutation id for bind/unbind calls from library lifecycle hooks. */
export function newLibraryMutationId(): string {
  const xid = (globalThis as { $choysum?: { xid?: { New?: () => string } } }).$choysum?.xid?.New?.();
  const text = String(xid || '').trim();
  if (text) return text;
  fallbackMutationSeq += 1;
  return `docmut_${Date.now()}_${fallbackMutationSeq}_${Math.random().toString(16).slice(2)}`;
}
