// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { QueryCondition, SoftDeleteOptions } from '../repository/types';
import { MetadataStorage } from '../metadata';
import type BaseModel from './model';
import { resolveRepositoryWithSoftDeleteOptions } from './model_soft_delete_scope';
import type { ModelCtor } from './types';
import { ChoysumError, GrpcCode } from '@/core/service/error';
import { _t } from '@/core/service/i18n_binder';
import { ormGenericErrorCode } from './domain_error_code';

type RestoreRepositoryLike = {
  update(vals: unknown, condition: unknown): Promise<Array<unknown>>;
};

/**
 * RestoreOperations clears soft-delete on matching rows (DeletedAt / DeletedUid).
 * Targets only soft-deleted rows via onlyDeleted scope.
 */
export class RestoreOperations {
  private static resolveRepository<T extends BaseModel>(ModelCtor: ModelCtor<T>): RestoreRepositoryLike {
    // Always onlyDeleted so live rows are never touched.
    return resolveRepositoryWithSoftDeleteOptions(ModelCtor, {
      onlyDeleted: true,
    }) as unknown as RestoreRepositoryLike;
  }

  private static assertSoftDeleteEnabled(ModelCtor: unknown): void {
    const meta = MetadataStorage.instance.getModelMetadata(
      ModelCtor as Parameters<typeof MetadataStorage.instance.getModelMetadata>[0]
    );
    if (meta?.softDelete === false) {
      const domain =
        typeof meta?.application === 'string' && meta.application.trim()
          ? meta.application.trim()
          : 'core';
      throw new ChoysumError({
        domain,
        code: ormGenericErrorCode(domain, 'InvalidArgument'),
        message: _t('Restore is only available on soft-delete models', {
          scope: 'service/orm/model/model_restore',
        }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
  }

  /**
   * Restore soft-deleted rows matching condition. Returns affected row count.
   * Options are accepted for API symmetry with Delete but onlyDeleted is forced.
   */
  static async Restore<T extends BaseModel>(
    ModelCtor: ModelCtor<T>,
    condition: QueryCondition<T>,
    _options?: SoftDeleteOptions
  ): Promise<number> {
    RestoreOperations.assertSoftDeleteEnabled(ModelCtor);
    const repository = RestoreOperations.resolveRepository(ModelCtor);
    // Clear both markers; repository applyOnUpdate also clears DeletedUid when DeletedAt is null.
    const result = await repository.update(
      { DeletedAt: null, DeletedUid: null },
      condition as unknown
    );
    return Array.isArray(result) ? result.length : 0;
  }

  /** Restore a single soft-deleted row by Id. Returns affected row count. */
  static async RestoreById<T extends BaseModel>(
    ModelCtor: ModelCtor<T>,
    id: string,
    options?: SoftDeleteOptions
  ): Promise<number> {
    return await RestoreOperations.Restore<T>(
      ModelCtor,
      ['Id', '=', id] as QueryCondition<T>,
      options
    );
  }
}
