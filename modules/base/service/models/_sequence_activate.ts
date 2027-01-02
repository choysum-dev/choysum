// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { normalizeRefId } from '@/core/service/utils/normalization';
import { raiseDomainError } from '@/core/service/error';
import { BaseErrCode } from '../error';
import { _t } from '../i18n';
import { createCatalogIsActiveWriteGate, type CatalogActiveRow } from './_catalog_activate';

export const sequenceIsActiveGate = createCatalogIsActiveWriteGate();

async function companyModel() {
  const { default: Company } = await import('./company');
  return Company;
}

/** Refuse activating a sequence whose company is inactive. */
export async function assertSequencesCanActivate(
  rows: Array<CatalogActiveRow & Record<string, unknown>>,
): Promise<void> {
  const Company = await companyModel();
  for (const row of rows) {
    const companyId = normalizeRefId(row.CompanyId);
    if (!companyId) continue;
    const company = await Company.Browse(companyId, ['Id', 'IsActive'] as any);
    if (company && (company as { IsActive?: boolean }).IsActive === false) {
      raiseDomainError(
        'base',
        BaseErrCode.INVALID_ARGUMENT,
        _t('Cannot activate a sequence whose company is inactive', { scope: 'service/models/sequence' }),
      );
    }
  }
}
