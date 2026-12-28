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
import { createServiceByModel } from '../../rpc';
import type { ModelConstructor } from '../../../rpc/types';
import { getModelRuntimeMetadata } from './model_runtime_service_facade';

type DeleteRepositoryLike = {
  search(condition: unknown, options?: { fields?: unknown }): Promise<Array<ObjectRecord>>;
  delete(condition: unknown): Promise<Array<unknown>>;
};

type AttachmentUnbindService = {
  Search(condition: unknown, options?: unknown): Promise<unknown>;
  Unbind(req: { AttachmentId: string; MutationId: string; Reason?: string }): Promise<unknown>;
};

function isAttachmentFieldType(type: unknown): boolean {
  const normalized = String(type ?? '')
    .trim()
    .toLowerCase();
  return normalized === 'binary' || normalized === 'image';
}

function shouldUnbindAttachmentsOnDelete<T extends BaseModel>(ModelCtor: ModelCtor<T>, options?: SoftDeleteOptions): boolean {
  const meta = MetadataStorage.instance.getModelMetadata(ModelCtor);
  const softDelete = meta?.softDelete !== false;
  if (softDelete && !options?.onlyDeleted) return false;
  return true;
}

async function unbindOwnerAttachmentsOnHardDelete<T extends BaseModel>(
  ModelCtor: ModelCtor<T>,
  rows: Array<ObjectRecord>,
  options?: SoftDeleteOptions
): Promise<void> {
  if (!shouldUnbindAttachmentsOnDelete(ModelCtor, options)) return;
  if (!rows?.length) return;

  const runtimeMeta = getModelRuntimeMetadata(ModelCtor);
  const ownerModel = String(runtimeMeta.fullModelName || runtimeMeta.modelName || runtimeMeta.name || '').trim();
  if (!ownerModel || ownerModel === 'document.Attachment' || ownerModel === 'document.UploadSession' || ownerModel === 'document.StoredContent') {
    return;
  }

  const attachmentFields: string[] = [];
  for (const [fieldName, fieldMeta] of runtimeMeta.fields.entries()) {
    if (isAttachmentFieldType((fieldMeta as { type?: string })?.type)) {
      attachmentFields.push(fieldName);
    }
  }
  if (!attachmentFields.length) return;

  const ownerRecordIds = rows.map(row => String((row as Record<string, unknown>)?.Id || '').trim()).filter(Boolean);
  if (!ownerRecordIds.length) return;

  let service: AttachmentUnbindService;
  try {
    const resolved = createServiceByModel<ModelConstructor>('document.Attachment') as unknown as Partial<AttachmentUnbindService>;
    if (typeof resolved.Search !== 'function' || typeof resolved.Unbind !== 'function') return;
    service = {
      Search: resolved.Search.bind(resolved),
      Unbind: resolved.Unbind.bind(resolved),
    };
  } catch {
    return;
  }

  const searched = await service.Search(
    {
      And: [
        ['OwnerModel', '=', ownerModel],
        ['OwnerRecordId', 'in', ownerRecordIds],
        ['FieldName', 'in', attachmentFields],
      ],
    },
    { fields: ['Id'], limit: Math.max(1, ownerRecordIds.length * attachmentFields.length) }
  );
  const attachments = Array.isArray(searched) ? (searched as Array<{ Id?: unknown }>) : [];

  for (const attachment of attachments) {
    const attachmentId = String(attachment?.Id || '').trim();
    if (!attachmentId) continue;
    await service.Unbind({
      AttachmentId: attachmentId,
      MutationId: String((globalThis as any).$choysum?.xid?.New?.() || `owner-deleted.${attachmentId}`),
      Reason: 'owner_deleted',
    });
  }
}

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

    await unbindOwnerAttachmentsOnHardDelete(ModelCtor, oldRows, options);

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
