// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getActiveCompanyId, getEnabledCompanyIds } from '@/core/service/api/context';
import { newBaseError, BaseErrCode, GrpcCode } from '../error';
import { _t } from '../i18n';

/**
 * Resolve a company id from the request, falling back to the session company.
 * An explicit id must be in the session enabled set when that set is present.
 */
export function resolveSessionCompanyId(explicit?: string | null, opts?: { required?: boolean }): string {
  const requested = String(explicit ?? '').trim();
  const session = String(getActiveCompanyId() || '').trim();
  const enabled = (getEnabledCompanyIds() || []).map(id => String(id || '').trim()).filter(Boolean);
  const companyId = requested || session;
  if (!companyId) {
    if (opts?.required) {
      throw newBaseError({
        code: BaseErrCode.INVALID_ARGUMENT,
        message: _t('CompanyId is required', { scope: 'service/models/_company_scope' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    return '';
  }
  if (requested && enabled.length > 0 && !enabled.includes(requested)) {
    throw newBaseError({
      code: BaseErrCode.COMPANY_OUT_OF_SCOPE,
      message: _t('Company is outside the current session scope', { scope: 'service/models/_company_scope' }),
    }).withGrpcCode(GrpcCode.PermissionDenied);
  }
  return companyId;
}
