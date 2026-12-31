// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { lockRowsById } from '@/core/service';
import type { ModelCtor } from '@/core/service';
import type BaseModel from '@/core/service/orm/model/model';

/** Serialize company-tree parent rewrites by locking the affected company rows. */
export async function lockCompanyTreeRows(ids: Array<string | null | undefined>): Promise<void> {
  const { default: CompanyModel } = await import('./company');
  await lockRowsById(CompanyModel as unknown as ModelCtor<BaseModel>, ids, { withDeleted: true });
}

export async function lockCompanyTreeWrite(
  targetIds: Array<string | null | undefined>,
  parentIds: Array<string | null | undefined>,
): Promise<void> {
  await lockCompanyTreeRows([...targetIds, ...parentIds]);
}
