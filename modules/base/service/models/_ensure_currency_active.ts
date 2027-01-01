// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { normalizeRefId } from '@/core/service/utils/normalization';
import Currency from './currency';

/** Activate an inactive currency so company / country pickers can keep using it. */
export async function ensureCurrencyActive(currencyRef: unknown): Promise<void> {
  const id = normalizeRefId(currencyRef);
  if (!id) return;
  const row = await Currency.Browse(id, ['Id', 'IsActive'] as any);
  if (!row?.Id) return;
  if ((row as any).IsActive === true) return;
  await Currency.UpdateById(id, { IsActive: true } as any);
}
