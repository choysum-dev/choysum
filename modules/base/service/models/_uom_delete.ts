// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { condition } from '@/core/service/api/query';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { raiseDomainError } from '@/core/service/error';
import { BaseErrCode } from '../error';
import { _t } from '../i18n';

async function uomModel() {
  const { default: UoM } = await import('./uom');
  return UoM;
}

export async function assertUoMCanDelete(uomId: string): Promise<void> {
  const id = String(uomId || '').trim();
  if (!id) return;
  await assertUoMsCanDelete([id]);
}

/**
 * Refuse deleting a reference unit while other units in the same category
 * remain. Conversion units in the same delete batch do not count as remaining.
 */
export async function assertUoMsCanDelete(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const idSet = new Set(ids);
  const UoM = await uomModel();
  const refs = await UoM.Search(
    condition({ And: [['Id', 'in', ids], ['IsReference', '=', true]] }) as any,
    { fields: ['Id', 'CategoryId'], limit: ids.length } as any,
  );
  for (const row of refs || []) {
    const categoryId = normalizeRefId((row as { CategoryId?: unknown }).CategoryId);
    if (!categoryId) continue;
    const siblings = await UoM.Search(
      condition({ And: [['CategoryId', '=', categoryId]] }) as any,
      { fields: ['Id'], limit: 10000 } as any,
    );
    const remaining = (siblings || []).some(item => !idSet.has(String((item as { Id?: unknown }).Id || '').trim()));
    if (remaining) {
      raiseDomainError(
        'base',
        BaseErrCode.INVALID_ARGUMENT,
        _t('Cannot delete the reference unit while other units in the category remain', {
          scope: 'service/models/uom',
        }),
      );
    }
  }
}
