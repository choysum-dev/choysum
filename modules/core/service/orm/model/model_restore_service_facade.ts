// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type BaseModel from './model';
import type { ModelCtor } from './types';
import type { SoftDeleteOptions, QueryCondition } from '../repository/types';
import { RestoreOperations } from './model_restore';

export async function restoreModels<T extends BaseModel>(
  ModelCtor: ModelCtor<T>,
  condition: QueryCondition<T>,
  options?: SoftDeleteOptions
): Promise<number> {
  return await RestoreOperations.Restore<T>(ModelCtor, condition, options);
}

export async function restoreModelById<T extends BaseModel>(
  ModelCtor: ModelCtor<T>,
  id: string,
  options?: SoftDeleteOptions
): Promise<number> {
  return await RestoreOperations.RestoreById<T>(ModelCtor, id, options);
}
