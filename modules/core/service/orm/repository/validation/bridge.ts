// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { validateRuntimeOrThrow } from '../../../runtime/runtime_validation_facade';
import type BaseModel from '../../model/model';
import type { ModelCtor } from '../../metadata/field';
import type { ModelMetadata } from '../../metadata';
import { ValidationPipelineError, type ConstraintMode } from '../../metadata';
import type { SelectResult } from '../types';
import type { Repository } from '../repository';
import { wrapRepositoryValidationError } from './error_helpers';
import { throwRepositorySqlWriteError } from './sql_helpers';
import type { ObjectRecord } from '../../../../utils/types';
import { _t } from '@/core/service/i18n_binder';
import {
  recordRepositoryPlatformCreateWhitelistAudit,
  resolveRepositoryPlatformCreateWriteWhitelist,
  resolveRepositoryPlatformRejectUnknownFields,
} from './platform_helpers';
import { validatePropertiesFieldsOnWrite } from '../../model/properties_write';
export { selectPrimaryValidationIssue, wrapRepositoryValidationError } from './error_helpers';
export { throwRepositorySqlWriteError } from './sql_helpers';
export {
  recordRepositoryPlatformCreateWhitelistAudit,
  resolveRepositoryPlatformCreateWriteWhitelist,
  resolveRepositoryPlatformRejectUnknownFields,
} from './platform_helpers';

/**
 * Rejects writes on models marked `@Model({ readonly: true })`.
 * Create and update already fail in platform validation; delete skips that pipeline.
 */
export function assertRepositoryModelWritable(meta: ModelMetadata, mode: ConstraintMode = 'delete'): void {
  if (meta?.readonly !== true) return;
  const modelName = String(meta.fullModelName || meta.modelName || meta.name || '').trim() || 'unknown';
  throw wrapRepositoryValidationError(
    meta,
    new ValidationPipelineError(_t('validation pipeline failed', { scope: 'service/runtime/validation/engine' }), [
      {
        scope: 'platform',
        code: 'platform_model_readonly',
        message: _t('model "%s" is readonly and cannot be written', { scope: 'service/runtime/validation/engine' }, modelName),
        severity: 'error',
      },
    ]),
    mode
  );
}

export async function validateRepositoryWrite(params: {
  meta: ModelMetadata;
  repository: Repository;
  requestContext: unknown;
  getValidationBypassDepth: () => number;
  input: SelectResult;
  mode: ConstraintMode;
  current?: ObjectRecord;
}): Promise<void> {
  const { meta, repository, requestContext, getValidationBypassDepth, input, mode, current } = params;

  try {
    const internalValidationBypass = getValidationBypassDepth() > 0;
    const internalComputedWriteWhitelist = internalValidationBypass ? Array.from(meta.computeGraph?.persistedComputeFields || new Set<string>()) : [];
    const configuredCreateWhitelist = mode === 'create' ? resolveRepositoryPlatformCreateWriteWhitelist(meta, requestContext) : [];
    const platformCreateWriteWhitelist = Array.from(new Set([...configuredCreateWhitelist, ...internalComputedWriteWhitelist]));
    await validateRuntimeOrThrow(
      {
        mode,
        model: meta.type as ModelCtor<BaseModel>,
        metadata: meta,
        current: current as (Partial<BaseModel> & ObjectRecord) | undefined,
        values: input as Partial<BaseModel> & ObjectRecord,
        changedFields: new Set(Object.keys(input || {})),
        repository,
        requestContext,
      },
      {
        platformCreateWriteWhitelist,
        platformRejectUnknownFields: resolveRepositoryPlatformRejectUnknownFields(requestContext),
        onPlatformCreateWhitelistHit: (fields: string[]) => recordRepositoryPlatformCreateWhitelistAudit(meta, requestContext, mode, fields),
      }
    );
    await validatePropertiesFieldsOnWrite({
      ModelCtor: meta.type as ModelCtor<BaseModel>,
      input: input as ObjectRecord,
      current: current as ObjectRecord | undefined,
      mode,
    });
  } catch (error) {
    if (error instanceof ValidationPipelineError) {
      throw wrapRepositoryValidationError(meta, error, mode);
    }
    throw error;
  }
}
