// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, SqlCompute } from '@/core/service';
import { ChoysumError, GrpcCode } from '@/core/service/error';
import { _lt, _t } from '../i18n';
import MetaModel from './model';

const ERROR_DOMAIN = 'meta.MetaModelData';

/** Parse a full xml_id / external id key `module.name` (first `.` splits module vs name; aligns with host splitRef). */
export function parseMetaModelDataKey(xmlId: string): { module: string; name: string } {
  const raw = String(xmlId ?? '').trim();
  if (!raw) {
    throw new ChoysumError({
      domain: ERROR_DOMAIN,
      code: 'EXTERNAL_ID_INVALID_KEY',
      message: _t('external id key must not be empty', { scope: 'service/models/model_data' }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }
  const dot = raw.indexOf('.');
  if (dot < 0) {
    throw new ChoysumError({
      domain: ERROR_DOMAIN,
      code: 'EXTERNAL_ID_INVALID_KEY',
      message: _t('external id key must be module.name', { scope: 'service/models/model_data' }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }
  const module = raw.slice(0, dot).trim();
  const name = raw.slice(dot + 1).trim();
  if (!module || !name) {
    throw new ChoysumError({
      domain: ERROR_DOMAIN,
      code: 'EXTERNAL_ID_INVALID_KEY',
      message: _t('external id key must not have empty module or name', { scope: 'service/models/model_data' }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }
  return { module, name };
}

/**
 * Runtime facade over host table `meta_model_data` (Odoo `ir.model.data`).
 * Business code resolves stable `module.name` keys via dial; loaders still write via host Go.
 * Writable: EnsureImportExternalId creates `import.<resId>` rows through ORM.
 */
@Model('MetaModelData', {
  tableName: 'meta_model_data',
  autoMigrate: false,
  orderBy: { field: 'Id', order: 'asc' },
})
export default class MetaModelData extends BaseModel {
  /**
   * Chrome title: Module.Name external id key.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'meta.model.MetaModelData.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<MetaModelData>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!('.', this.$sql.field('Module'), this.$sql.field('Name'));
  }

  @Field({ type: 'varchar', size: 255, notNull: true, index: true, string: _lt('Application', { scope: 'meta.model.MetaModelData.fields' }) })
  Application!: string;

  @Field({ type: 'varchar', size: 255, notNull: true, index: true, string: _lt('Module', { scope: 'meta.model.MetaModelData.fields' }) })
  Module!: string;

  @Field({ type: 'varchar', size: 255, notNull: true, index: true, string: _lt('Name', { scope: 'meta.model.MetaModelData.fields' }) })
  Name!: string;

  /** meta_model.id written by the host loader (unique per application+name). */
  @Field({ type: 'ManyToOne', relation: { targetModel: () => MetaModel }, string: _lt('Model', { scope: 'meta.model.MetaModelData.fields' }) })
  ModelId?: MetaModel;

  @Field({ type: 'varchar', size: 255, notNull: true, index: true, string: _lt('Model Name', { scope: 'meta.model.MetaModelData.fields' }) })
  ModelName!: string;

  @Field({ type: 'varchar', size: 20, notNull: true, index: true, string: _lt('Resource Id', { scope: 'meta.model.MetaModelData.fields' }) })
  ResId!: string;

  @Field({ type: 'boolean', notNull: true, default: false, string: _lt('No Update', { scope: 'meta.model.MetaModelData.fields' }) })
  NoUpdate!: boolean;

  /** Resolve `module.name` → business row id. Missing mapping raises. */
  static async Ref(xmlId: string): Promise<string> {
    const { module, name } = parseMetaModelDataKey(xmlId);
    const resId = await this.lookupResId(module, name);
    if (!resId) {
      throw new ChoysumError({
        domain: ERROR_DOMAIN,
        code: 'EXTERNAL_ID_NOT_FOUND',
        message: _t('external id %s not found', { scope: 'service/models/model_data' }, `${module}.${name}`),
      }).withGrpcCode(GrpcCode.NotFound);
    }
    return resId;
  }

  /** Resolve `module.name` → business row id, or `null` when missing. */
  static async RefOrNull(xmlId: string): Promise<string | null> {
    const { module, name } = parseMetaModelDataKey(xmlId);
    return await this.lookupResId(module, name);
  }

  /**
   * Ensure a stable external id for import-compatible export.
   * Reuses any existing mapping for the row; otherwise registers `import.<resId>`.
   * Interactive callers need an explicit method grant. auth.admin is covered by the
   * global method allow. The verb does not grant catalog read or target-row write.
   */
  static async EnsureImportExternalId(params: EnsureImportExternalIdParams): Promise<EnsureImportExternalIdResult> {
    const resId = String(params?.ResId ?? '').trim();
    const model = String(params?.Model ?? '').trim();
    if (!resId) {
      throw new ChoysumError({
        domain: ERROR_DOMAIN,
        code: 'EXTERNAL_ID_INVALID_KEY',
        message: _t('res id is required', { scope: 'service/models/model_data' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    if (!model || !model.includes('.')) {
      throw new ChoysumError({
        domain: ERROR_DOMAIN,
        code: 'EXTERNAL_ID_INVALID_KEY',
        message: _t('model must be application.Model', { scope: 'service/models/model_data' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    const dot = model.indexOf('.');
    const application = model.slice(0, dot).trim();
    const modelName = model.slice(dot + 1).trim();
    if (!application || !modelName) {
      throw new ChoysumError({
        domain: ERROR_DOMAIN,
        code: 'EXTERNAL_ID_INVALID_KEY',
        message: _t('model must be application.Model', { scope: 'service/models/model_data' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }

    return await this.sudo(async () => {
      const existing = await this.Search(
        {
          And: [
            ['ResId', '=', resId],
            ['Application', '=', application],
            ['ModelName', '=', modelName],
          ],
        },
        { limit: 8, fields: ['Module', 'Name'] }
      );
      const preferred = (existing || []).find(
        (row: any) => String(row?.Module ?? '').trim() === 'import'
      );
      const hit = preferred || (existing || [])[0];
      if (hit) {
        const module = String(hit.Module ?? '').trim();
        const name = String(hit.Name ?? '').trim();
        if (module && name) {
          return { ExternalId: `${module}.${name}` };
        }
      }

      const modelRows = await MetaModel.Search(
        {
          And: [
            ['Application', '=', application],
            ['Name', '=', modelName],
          ],
        },
        { limit: 1, fields: ['Id'] }
      );
      const modelId = String((modelRows?.[0] as { Id?: string } | undefined)?.Id ?? '').trim();
      if (!modelId) {
        throw new ChoysumError({
          domain: ERROR_DOMAIN,
          code: 'EXTERNAL_ID_INVALID_KEY',
          message: _t('model %s is not registered', { scope: 'service/models/model_data' }, model),
        }).withGrpcCode(GrpcCode.InvalidArgument);
      }

      // Host meta_model_data.model_id is NOT NULL; match import writer upsert.
      await this.Create({
        Application: application,
        Module: 'import',
        Name: resId,
        ModelId: modelId,
        ModelName: modelName,
        ResId: resId,
        NoUpdate: false,
      } as any);

      return { ExternalId: `import.${resId}` };
    }, { hint: 'meta.MetaModelData.EnsureImportExternalId' });
  }

  private static async lookupResId(module: string, name: string): Promise<string | null> {
    const rows = await this.Search(
      {
        And: [
          ['Module', '=', module],
          ['Name', '=', name],
        ],
      },
      { limit: 1, fields: ['ResId'] }
    );
    const resId = String(rows?.[0]?.ResId ?? '').trim();
    return resId || null;
  }
}

export type EnsureImportExternalIdParams = {
  Model: string;
  ResId: string;
};

export type EnsureImportExternalIdResult = {
  ExternalId: string;
};
