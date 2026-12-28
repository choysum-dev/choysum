// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { SoftDeleteOptions } from '../repository/types';
import type { ModelCtor } from './types';
import type BaseModel from './model';

/**
 * Locks matching rows for the current transaction.
 * Ids are de-duplicated and locked in ascending order so callers share one wait order.
 * The returned list is the requested unique ids, including ids that matched no row.
 */
export async function lockRowsById<C extends ModelCtor<BaseModel>>(
  ModelCtor: C,
  ids: Array<string | null | undefined>,
  options?: SoftDeleteOptions,
): Promise<string[]> {
  const unique = [...new Set(ids.map(id => String(id || '').trim()).filter(Boolean))].sort();
  if (!unique.length) return [];
  for (const id of unique) {
    await (ModelCtor as unknown as typeof BaseModel).Search(
      { And: [['Id', '=', id]] } as never,
      { fields: ['Id'], forUpdate: true, limit: 1, ...(options || {}) } as never,
    );
  }
  return unique;
}
