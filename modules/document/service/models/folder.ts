// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, type ModelCtor, type RowOf } from '@/core/service';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection } from '@/core/service/api/selection';
import { Constraint } from '@/core/service/api/constraint';
import type { QueryCondition, SoftDeleteOptions } from '@/core/service/api/query';
import { normalizeRefId } from '@/core/service/utils/normalization';
import type Company from '@/base/service/models/company';
import { _lt } from '../i18n';
import { DocumentErrCode, GrpcCode, throwDocumentError } from '../error';
import { createTranslate } from '@/core/service/i18n';
import { resolveLibraryCompanyId } from './_library_company';

const { _t } = createTranslate('document');

/** Company-scoped folder tree for the Documents library. */
@Model('Folder', { companyField: 'CompanyId' })
export default class Folder extends BaseModel {
  /** Folder display name. */
  @Field({
    type: 'varchar',
    size: 120,
    notNull: true,
    tracking: true,
    index: 'trigram',
    string: _lt('Name', { scope: 'document.model.Folder.fields' }),
  })
  Name: string;

  /** Parent folder; empty means a root folder. */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Folder },
    checkCompany: true,
    index: true,
    string: _lt('Parent', { scope: 'document.model.Folder.fields' }),
    help: _lt('Leave empty to place the folder at the library root.', {
      scope: 'document.model.Folder.fields',
    }),
  })
  ParentId?: Folder;

  /** Direct child folders. */
  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => Folder, inverseField: 'ParentId' },
    string: _lt('Children', { scope: 'document.model.Folder.fields' }),
  })
  Children?: Folder[];

  /** Owning company. */
  @Field<Company>({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    condition: ['IsActive', '=', true],
    size: 20,
    notNull: true,
    index: true,
    string: _lt('Company', { scope: 'document.model.Folder.fields' }),
  })
  CompanyId: string;

  /** Reject a folder that points at itself or at a descendant. */
  @Constraint<Folder>(['ParentId'])
  static async assertNoCycle(record: Folder): Promise<void> {
    const id = String(record.Id || '').trim();
    let parentId = normalizeRefId(record.ParentId);
    if (!parentId) return;
    if (id && parentId === id) {
      throw throwDocumentError(
        DocumentErrCode.INVALID_ARGUMENT,
        _t('A folder cannot be its own parent', { scope: 'service/models/folder' }),
        GrpcCode.InvalidArgument,
        { field: 'ParentId' },
      );
    }
    const seen = new Set<string>(id ? [id] : []);
    while (parentId) {
      if (seen.has(parentId)) {
        throw throwDocumentError(
          DocumentErrCode.INVALID_ARGUMENT,
          _t('Folder parent would create a cycle', { scope: 'service/models/folder' }),
          GrpcCode.InvalidArgument,
          { field: 'ParentId' },
        );
      }
      seen.add(parentId);
      const companyId = String(record.CompanyId || '').trim();
      const ancestorCondition = companyId
        ? { And: [['Id', '=', parentId], ['CompanyId', '=', companyId]] }
        : { And: [['Id', '=', parentId]] };
      const rows = await Folder.Search(ancestorCondition as any, { fields: ['Id', 'ParentId'], limit: 1 });
      if (!rows[0]) {
        throw throwDocumentError(
          DocumentErrCode.INVALID_ARGUMENT,
          _t('Folder parent was not found', { scope: 'service/models/folder' }),
          GrpcCode.InvalidArgument,
          { field: 'ParentId' },
        );
      }
      parentId = normalizeRefId(rows[0]?.ParentId);
    }
  }

  /** Fill CompanyId from the session when the client omits it. */
  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F,
  ): Promise<any> {
    const payload = { ...(value as Record<string, unknown>) };
    payload.CompanyId = resolveLibraryCompanyId(payload.CompanyId);
    return super.Create(payload as any, returnFields as any);
  }

  /** Reject a company change that would split the folder from its parent, children, or documents. */
  static override async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    await assertFolderCompanyUpdates(condition as QueryCondition<Folder>, values as Record<string, unknown>);
    return super.Update(condition as any, values as any, returnFields as any, options);
  }

  /** Reject a company change that would split the folder from its parent, children, or documents. */
  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    await assertFolderCompanyUpdates({ And: [['Id', '=', id]] }, values as Record<string, unknown>);
    return super.UpdateById(id, values as any, returnFields as any, options);
  }

  /** Refuse delete while live child folders or documents still point here. */
  static override async Delete<C extends ModelCtor>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    options?: SoftDeleteOptions,
  ): Promise<number> {
    await assertFoldersEmpty(condition as QueryCondition<Folder>);
    return super.Delete<C>(condition, options);
  }

  /** Refuse delete while live child folders or documents still point here. */
  static override async DeleteById<C extends ModelCtor>(
    this: C,
    id: string,
    options?: SoftDeleteOptions,
  ): Promise<number> {
    await assertFoldersEmpty({ And: [['Id', '=', id]] });
    return super.DeleteById<C>(id, options);
  }
}

async function assertFolderCompanyUpdates(
  condition: QueryCondition<Folder>,
  values: Record<string, unknown>,
): Promise<void> {
  if (!Object.prototype.hasOwnProperty.call(values, 'CompanyId')) return;
  const nextCompanyId = normalizeRefId(values.CompanyId);
  if (!nextCompanyId) return;
  const rows = await Folder.Search(condition, { fields: ['Id', 'CompanyId', 'ParentId'] });
  for (const row of rows) {
    const id = String(row.Id || '').trim();
    if (!id || String(row.CompanyId || '').trim() === nextCompanyId) continue;
    const parentId = Object.prototype.hasOwnProperty.call(values, 'ParentId')
      ? normalizeRefId(values.ParentId) || undefined
      : normalizeRefId(row.ParentId) || undefined;
    await assertFolderCompanyKeepsTree(id, nextCompanyId, parentId);
  }
}

async function assertFolderCompanyKeepsTree(
  folderId: string,
  nextCompanyId: string,
  parentId: string | undefined,
): Promise<void> {
  const children = await Folder.Search(
    { And: [['ParentId', '=', folderId]] },
    { fields: ['Id'], limit: 1, withDeleted: true },
  );
  if (children.length) {
    throw throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('Folder still contains child folders', { scope: 'service/models/folder' }),
      GrpcCode.FailedPrecondition,
    );
  }
  const Document = (await import('./document')).default;
  const docs = await Document.Search(
    { And: [['FolderId', '=', folderId]] },
    { fields: ['Id'], limit: 1, withDeleted: true },
  );
  if (docs.length) {
    throw throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('Folder still contains documents', { scope: 'service/models/folder' }),
      GrpcCode.FailedPrecondition,
    );
  }
  if (!parentId) return;
  const parents = await Folder.Search(
    { And: [['Id', '=', parentId]] },
    { fields: ['Id', 'CompanyId'], limit: 1, withDeleted: true },
  );
  if (String(parents[0]?.CompanyId || '').trim() !== nextCompanyId) {
    throw throwDocumentError(
      DocumentErrCode.INVALID_ARGUMENT,
      _t('Folder parent must belong to the same company', { scope: 'service/models/folder' }),
      GrpcCode.InvalidArgument,
      { field: 'CompanyId' },
    );
  }
}

async function assertFoldersEmpty(condition: QueryCondition<Folder>): Promise<void> {
  const folders = await Folder.Search(condition, { fields: ['Id'] });
  const ids = folders.map(row => String(row.Id || '').trim()).filter(Boolean);
  if (!ids.length) return;
  const children = await Folder.Search({ And: [['ParentId', 'in', ids]] }, { fields: ['Id'], limit: 1 });
  if (children.length) {
    throw throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('Folder still contains child folders', { scope: 'service/models/folder' }),
      GrpcCode.FailedPrecondition,
    );
  }
  const Document = (await import('./document')).default;
  const docs = await Document.Search({ And: [['FolderId', 'in', ids]] }, { fields: ['Id'], limit: 1 });
  if (docs.length) {
    throw throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('Folder still contains documents', { scope: 'service/models/folder' }),
      GrpcCode.FailedPrecondition,
    );
  }
}
