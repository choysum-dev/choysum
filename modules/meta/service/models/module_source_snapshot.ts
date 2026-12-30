// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, SqlCompute } from '@/core/service';
import { _lt } from '../i18n';

/**
 * Read-only mapping over catalog table `meta_module_source_snapshot`.
 * Go catalog bootstrap owns DDL; local scan / registry sync own writes.
 */
@Model('MetaModuleSourceSnapshot', {
  tableName: 'meta_module_source_snapshot',
  autoMigrate: false,
  readonly: true,
  orderBy: { field: 'ModuleName', order: 'asc' },
})
export default class MetaModuleSourceSnapshot extends BaseModel {
  /**
   * Chrome title: module name plus source type.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'meta.model.MetaModuleSourceSnapshot.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<MetaModuleSourceSnapshot>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!(' / ', this.$sql.field('ModuleName'), this.$sql.field('SourceType'));
  }

  @Field({ type: 'varchar', size: 255, notNull: true, uniqueIndex: 'idx_meta_module_source_snapshot', string: _lt('Module Name', { scope: 'meta.model.MetaModuleSourceSnapshot.fields' }) })
  ModuleName!: string;

  @Field({ type: 'varchar', size: 32, notNull: true, uniqueIndex: 'idx_meta_module_source_snapshot', string: _lt('Source Type', { scope: 'meta.model.MetaModuleSourceSnapshot.fields' }) })
  SourceType!: string;

  @Field({ type: 'varchar', size: 255, notNull: true, uniqueIndex: 'idx_meta_module_source_snapshot', string: _lt('Source Ref', { scope: 'meta.model.MetaModuleSourceSnapshot.fields' }) })
  SourceRef!: string;

  @Field({ type: 'boolean', notNull: true, string: _lt('Available', { scope: 'meta.model.MetaModuleSourceSnapshot.fields' }) })
  Available!: boolean;

  @Field({ type: 'varchar', size: 255, string: _lt('Version', { scope: 'meta.model.MetaModuleSourceSnapshot.fields' }) })
  Version?: string;

  @Field({ type: 'jsonobject', string: _lt('Manifest', { scope: 'meta.model.MetaModuleSourceSnapshot.fields' }) })
  ManifestJson?: Record<string, unknown> | unknown[] | null;

  @Field({ type: 'varchar', size: 512, string: _lt('Local Path', { scope: 'meta.model.MetaModuleSourceSnapshot.fields' }) })
  LocalPath?: string;

  @Field({ type: 'datetime', string: _lt('Last Sync At', { scope: 'meta.model.MetaModuleSourceSnapshot.fields' }) })
  LastSyncAt?: Date | string | null;

  @Field({ type: 'datetime', string: _lt('Last Batch Sync At', { scope: 'meta.model.MetaModuleSourceSnapshot.fields' }) })
  LastBatchSyncAt?: Date | string | null;

  @Field({ type: 'varchar', size: 255, string: _lt('Sync Revision', { scope: 'meta.model.MetaModuleSourceSnapshot.fields' }) })
  SyncRevision?: string;

  @Field({ type: 'text', string: _lt('Last Error', { scope: 'meta.model.MetaModuleSourceSnapshot.fields' }) })
  LastErrorMessage?: string;
}
