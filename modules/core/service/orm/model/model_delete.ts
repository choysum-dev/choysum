// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { QueryCondition, SoftDeleteOptions } from '../repository/types';
import { MetadataStorage } from '../metadata';
import type BaseModel from './model';
import { resolveRepositoryWithSoftDeleteOptions } from './model_soft_delete_scope';
import { collectModelUpstreamInverseFields, triggerModelUpstream } from './model_runtime_service_facade';
import { recordFieldTrackingEvents, resolveTrackingCompanyField } from './field_tracking';
import type { ModelCtor } from './types';
import type { ObjectRecord } from '../../../utils/types';
import { purgePropertyDefinitionsAfterParentDelete } from './properties_definition_purge';

type DeleteRepositoryLike = {
  search(condition: unknown, options?: { fields?: unknown }): Promise<Array<ObjectRecord>>;
  delete(condition: unknown): Promise<Array<unknown>>;
};

/**
 * DeleteOperations owns model delete flows and upstream recompute propagation.
 */
export class DeleteOperations {
  private static resolveRepository<T extends BaseModel>(ModelCtor: ModelCtor<T>, options?: SoftDeleteOptions): DeleteRepositoryLike {
    return resolveRepositoryWithSoftDeleteOptions(ModelCtor, options) as unknown as DeleteRepositoryLike;
  }

  /**
   * Static delete by condition. Returns the affected row count.
   * - Does not perform cascade or compute handling, matching the existing behavior.
   */
  static async Delete<T extends BaseModel>(ModelCtor: ModelCtor<T>, condition: QueryCondition<T>, options?: SoftDeleteOptions): Promise<number> {
    const repository = DeleteOperations.resolveRepository(ModelCtor, options);
    const upstreamInverseFields = collectModelUpstreamInverseFields(ModelCtor);
    const companyField = resolveTrackingCompanyField(MetadataStorage.instance.getModelMetadata(ModelCtor));
    const snapshotFields = Array.from(new Set<string>(['Id', ...upstreamInverseFields]));
    const metaFields = MetadataStorage.instance.getModelMetadata(ModelCtor)?.fields;
    if (metaFields?.has(companyField)) {
      snapshotFields.push(companyField);
    }
    const oldRows = await repository.search(condition as unknown, {
      fields: snapshotFields as unknown,
    });

    const result = await repository.delete(condition as unknown);

    // Field tracking → audit.RecordEvent (fail-closed). Append after a successful
    // delete so a rejected delete cannot leave orphan unlink events. Capture the
    // tracking error so purge / upstream still run, then rethrow.
    // Model-level ordering: Append runs after repository delete. They are not
    // one shared unit of work here; an enclosing request transaction may still
    // roll both back if the tracking error escapes the RPC.
    let trackingError: unknown;
    for (const row of oldRows || []) {
      try {
        await recordFieldTrackingEvents({
          childCtor: ModelCtor,
          operation: 'delete',
          beforeEntity: row,
        });
      } catch (e) {
        if (!trackingError) trackingError = e;
      }
    }

    // DeleteResult reports affected counts, not IDs — purge uses the pre-delete Id snapshot.
    const deletedIds = (oldRows || []).map(row => String((row as Record<string, unknown>)?.Id || '').trim()).filter(Boolean);
    if (deletedIds.length) {
      try {
        await purgePropertyDefinitionsAfterParentDelete(ModelCtor, deletedIds);
      } catch (e) {
        if (typeof console !== 'undefined') {
          console.warn('[Delete] PropertyDefinition container purge failed:', e);
        }
      }
    }

    for (const row of oldRows || []) {
      try {
        await triggerModelUpstream({
          childCtor: ModelCtor,
          operation: 'delete',
          changedFields: [],
          beforeEntity: row,
        });
      } catch (e) {
        if (typeof console !== 'undefined') {
          console.warn('[Delete] upstream recompute failed and was ignored:', e);
        }
      }
    }

    if (trackingError) throw trackingError;
    return result.length;
  }

  /**
   * Static delete by Id. Returns the affected row count.
   */
  static async DeleteById<T extends BaseModel>(ModelCtor: ModelCtor<T>, id: string, options?: SoftDeleteOptions): Promise<number> {
    return await DeleteOperations.Delete<T>(ModelCtor, ['Id', '=', id] as QueryCondition<T>, options);
  }
}
