// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, type ModelCtor, type RowOf } from '@/core/service';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection } from '@/core/service/api/selection';
import { Constraint } from '@/core/service/api/constraint';
import { type QueryCondition, type SoftDeleteOptions } from '@/core/service/api/query';
import { normalizeRefId } from '@/core/service/utils/normalization';
import type Company from '@/base/service/models/company';
import { _lt } from '../i18n';
import { DocumentErrCode, GrpcCode, throwDocumentError } from '../error';
import { createTranslate } from '@/core/service/i18n';
import { resolveLibraryCompanyId } from './_library_company';
import {
  loadFolderChildIds,
  loadStoredRefs,
  lockCompanyTrees,
  lockLibraryRows,
  writeFolderParentPath,
} from './_library_lock';

const { _t } = createTranslate('document');

/** Company-scoped folder tree for the Documents library. */
@Model('Folder', { companyField: 'CompanyId', parentField: 'ParentId' })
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

  /** Materialized path of this folder in the parent tree. */
  ParentPath?: string;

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
    const parentId = normalizeRefId(record.ParentId);
    if (!parentId) return;
    if (id && parentId === id) {
      throw throwDocumentError(
        DocumentErrCode.INVALID_ARGUMENT,
        _t('A folder cannot be its own parent', { scope: 'service/models/folder' }),
        GrpcCode.InvalidArgument,
        { field: 'ParentId' },
      );
    }
    const companyId = String(record.CompanyId || '').trim();
    const ancestorCondition = companyId
      ? { And: [['Id', '=', parentId], ['CompanyId', '=', companyId]] }
      : { And: [['Id', '=', parentId]] };
    const parents = await Folder.Search(ancestorCondition as any, { fields: ['Id', 'ParentId'], limit: 1 });
    if (!parents[0]) {
      throw throwDocumentError(
        DocumentErrCode.INVALID_ARGUMENT,
        _t('Folder parent was not found', { scope: 'service/models/folder' }),
        GrpcCode.InvalidArgument,
        { field: 'ParentId' },
      );
    }
    if (!id) return;
    await assertFolderParentChain(id, parentId, companyId);
  }

  /** Fill CompanyId from the session when the client omits it. */
  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F,
  ): Promise<any> {
    const payload = { ...(value as Record<string, unknown>) };
    payload.CompanyId = resolveLibraryCompanyId(payload.CompanyId);
    const companyId = String(payload.CompanyId || '').trim();
    const parentId = normalizeRefId(payload.ParentId);
    await lockCompanyTrees([companyId]);
    if (parentId) {
      await lockLibraryRows(Folder as unknown as ModelCtor<BaseModel>, [parentId], { withDeleted: true });
    }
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
    await lockFolderTreeUpdate(condition as QueryCondition<Folder>, values as Record<string, unknown>, options);
    await assertFolderCompanyUpdates(condition as QueryCondition<Folder>, values as Record<string, unknown>);
    const parentChanged = Object.prototype.hasOwnProperty.call(values || {}, 'ParentId');
    const movedIds = parentChanged
      ? (await Folder.Search(condition as QueryCondition<Folder>, { fields: ['Id'], ...(options || {}) })).map(row =>
          String(row.Id || '').trim(),
        )
      : [];
    const updated = await super.Update(condition as any, values as any, returnFields as any, options);
    if (parentChanged) await rewriteFolderSubtreePaths(movedIds);
    return updated;
  }

  /** Reject a company change that would split the folder from its parent, children, or documents. */
  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    await lockFolderTreeUpdate({ And: [['Id', '=', id]] }, values as Record<string, unknown>, options);
    await assertFolderCompanyUpdates({ And: [['Id', '=', id]] }, values as Record<string, unknown>);
    const updated = await super.UpdateById(id, values as any, returnFields as any, options);
    if (Object.prototype.hasOwnProperty.call(values || {}, 'ParentId')) {
      await rewriteFolderSubtreePaths([String(id || '').trim()]);
    }
    return updated;
  }

  /** Refuse delete while child folders or documents still point here. */
  static override async Delete<C extends ModelCtor>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    options?: SoftDeleteOptions,
  ): Promise<number> {
    await lockFolderRowsForMutation(condition as QueryCondition<Folder>, {}, options);
    await assertFoldersEmpty(condition as QueryCondition<Folder>);
    return super.Delete<C>(condition, options);
  }

  /** Refuse delete while child folders or documents still point here. */
  static override async DeleteById<C extends ModelCtor>(
    this: C,
    id: string,
    options?: SoftDeleteOptions,
  ): Promise<number> {
    await lockFolderRowsForMutation({ And: [['Id', '=', id]] }, {}, options);
    await assertFoldersEmpty({ And: [['Id', '=', id]] });
    return super.DeleteById<C>(id, options);
  }

  /** Restore folders only when the parent is still live and the tree stays acyclic. */
  static override async Restore<C extends ModelCtor>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    options?: SoftDeleteOptions,
  ): Promise<number> {
    const restoredIds = await lockFolderRestore(condition as QueryCondition<Folder>);
    if (!restoredIds.length) return 0;
    const lockedCondition = { And: [['Id', 'in', restoredIds]] } as QueryCondition<RowOf<C>>;
    const count = await super.Restore<C>(lockedCondition, options);
    await rewriteFolderSubtreePaths(restoredIds);
    return count;
  }

  /** Restore one folder only when the parent is still live and the tree stays acyclic. */
  static override async RestoreById<C extends ModelCtor>(
    this: C,
    id: string,
    options?: SoftDeleteOptions,
  ): Promise<number> {
    const restoredIds = await lockFolderRestore({ And: [['Id', '=', id]] });
    const count = await super.RestoreById<C>(id, options);
    await rewriteFolderSubtreePaths(restoredIds);
    return count;
  }
}

function folderUpdateTouchesTree(values: Record<string, unknown>): boolean {
  return (
    Object.prototype.hasOwnProperty.call(values, 'ParentId') ||
    Object.prototype.hasOwnProperty.call(values, 'CompanyId')
  );
}

async function lockFolderTreeUpdate(
  searchCondition: QueryCondition<Folder>,
  values: Record<string, unknown>,
  options?: SoftDeleteOptions,
): Promise<void> {
  if (!folderUpdateTouchesTree(values)) return;
  await lockFolderRowsForMutation(searchCondition, values, options);
}

async function lockFolderRowsForMutation(
  searchCondition: QueryCondition<Folder>,
  values: Record<string, unknown>,
  options?: SoftDeleteOptions,
): Promise<void> {
  const rows = await Folder.Search(searchCondition, {
    fields: ['Id', 'CompanyId', 'ParentId'],
    ...(options || {}),
  });
  const companyIds = rows.map(row => String(row.CompanyId || '').trim());
  if (Object.prototype.hasOwnProperty.call(values, 'CompanyId')) {
    companyIds.push(normalizeRefId(values.CompanyId) || '');
  }
  await lockCompanyTrees(companyIds);
  const folderIds = rows.map(row => String(row.Id || '').trim());
  const storedParents = await loadStoredRefs('document_folder', 'parent_id', folderIds);
  for (const row of rows) {
    folderIds.push(storedParents.get(String(row.Id || '').trim()) || normalizeRefId(row.ParentId) || '');
  }
  if (Object.prototype.hasOwnProperty.call(values, 'ParentId')) {
    folderIds.push(normalizeRefId(values.ParentId) || '');
  }
  await lockLibraryRows(Folder as unknown as ModelCtor<BaseModel>, folderIds, { withDeleted: true });
}

async function lockFolderRestore(searchCondition: QueryCondition<Folder>): Promise<string[]> {
  const rows = await Folder.Search(searchCondition, {
    fields: ['Id', 'CompanyId', 'ParentId'],
    onlyDeleted: true,
  });
  await lockCompanyTrees(rows.map(row => String(row.CompanyId || '').trim()));
  const folderIds = rows.map(row => String(row.Id || '').trim()).filter(Boolean);
  const storedParents = await loadStoredRefs('document_folder', 'parent_id', folderIds);
  await lockLibraryRows(
    Folder as unknown as ModelCtor<BaseModel>,
    [...folderIds, ...storedParents.values()],
    { withDeleted: true },
  );
  for (const row of rows) {
    const id = String(row.Id || '').trim();
    const parentId = storedParents.get(id) || '';
    if (!parentId) continue;
    await assertLiveParentFolder(parentId, String(row.CompanyId || '').trim());
    await assertFolderParentChain(id, parentId, String(row.CompanyId || '').trim());
  }
  return folderIds;
}

/** Walk stored parent_id values for cycles and company membership, independent of ParentPath freshness. */
async function assertFolderParentChain(folderId: string, parentId: string, companyId = ''): Promise<void> {
  const id = String(folderId || '').trim();
  const expectedCompanyId = String(companyId || '').trim();
  let current = String(parentId || '').trim();
  const seen = new Set<string>();
  while (current) {
    if (id && current === id) {
      throw throwDocumentError(
        DocumentErrCode.INVALID_ARGUMENT,
        _t('Folder parent would create a cycle', { scope: 'service/models/folder' }),
        GrpcCode.InvalidArgument,
        { field: 'ParentId' },
      );
    }
    if (seen.has(current)) {
      throw throwDocumentError(
        DocumentErrCode.INVALID_ARGUMENT,
        _t('Folder parent would create a cycle', { scope: 'service/models/folder' }),
        GrpcCode.InvalidArgument,
        { field: 'ParentId' },
      );
    }
    seen.add(current);
    if (expectedCompanyId) {
      const companies = await loadStoredRefs('document_folder', 'company_id', [current]);
      const ancestorCompanyId = companies.get(current) || '';
      if (ancestorCompanyId && ancestorCompanyId !== expectedCompanyId) {
        throw throwDocumentError(
          DocumentErrCode.INVALID_ARGUMENT,
          _t('Folder parent must belong to the same company', { scope: 'service/models/folder' }),
          GrpcCode.InvalidArgument,
          { field: 'ParentId' },
        );
      }
    }
    const parents = await loadStoredRefs('document_folder', 'parent_id', [current]);
    current = parents.get(current) || '';
  }
}

/** Recompute ParentPath for the given folders and every descendant, including deleted rows. */
async function rewriteFolderSubtreePaths(rootIds: Array<string | null | undefined>): Promise<void> {
  const queue = [...new Set(rootIds.map(id => String(id || '').trim()).filter(Boolean))];
  const seen = new Set<string>();
  while (queue.length) {
    const id = queue.shift() || '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const storedParents = await loadStoredRefs('document_folder', 'parent_id', [id]);
    const parentId = storedParents.get(id) || '';
    let parentPath = '';
    if (parentId) {
      const parentPaths = await loadStoredRefs('document_folder', 'parent_path', [parentId]);
      parentPath = parentPaths.get(parentId) || '';
    }
    const nextPath = `${parentPath}${id}/`;
    const currentPaths = await loadStoredRefs('document_folder', 'parent_path', [id]);
    if ((currentPaths.get(id) || '') !== nextPath) {
      await writeFolderParentPath(id, nextPath);
    }
    queue.push(...(await loadFolderChildIds([id])));
  }
}

async function assertLiveParentFolder(parentId: string, companyId: string): Promise<void> {
  const parents = await Folder.Search(
    { And: [['Id', '=', parentId]] },
    { fields: ['Id', 'CompanyId'], limit: 1 },
  );
  if (!parents[0]) {
    throw throwDocumentError(
      DocumentErrCode.INVALID_ARGUMENT,
      _t('Folder parent was not found', { scope: 'service/models/folder' }),
      GrpcCode.InvalidArgument,
      { field: 'ParentId' },
    );
  }
  if (companyId && String(parents[0].CompanyId || '').trim() !== companyId) {
    throw throwDocumentError(
      DocumentErrCode.INVALID_ARGUMENT,
      _t('Folder parent must belong to the same company', { scope: 'service/models/folder' }),
      GrpcCode.InvalidArgument,
      { field: 'ParentId' },
    );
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
  const children = await Folder.Search(
    { And: [['ParentId', 'in', ids]] },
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
    { And: [['FolderId', 'in', ids]] },
    { fields: ['Id'], limit: 1, withDeleted: true },
  );
  if (docs.length) {
    throw throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('Folder still contains documents', { scope: 'service/models/folder' }),
      GrpcCode.FailedPrecondition,
    );
  }
}

/** Recompute stored ParentPath values after the column is added. */
export async function backfillFolderParentPaths(): Promise<void> {
  const rows = await Folder.Search([], { fields: ['Id', 'ParentId', 'ParentPath'], withDeleted: true });
  const byId = new Map(rows.map(row => [String(row.Id || '').trim(), row]));
  const storedParents = await loadStoredRefs('document_folder', 'parent_id', [...byId.keys()]);
  const pathCache = new Map<string, string>();
  const pathOf = (id: string, seen: Set<string>): string => {
    const cached = pathCache.get(id);
    if (cached !== undefined) return cached;
    if (!id || seen.has(id)) return id ? `${id}/` : '';
    seen.add(id);
    const row = byId.get(id);
    const parentId = storedParents.get(id) || normalizeRefId(row?.ParentId);
    const nextPath = !parentId || !byId.has(parentId) ? `${id}/` : `${pathOf(parentId, seen)}${id}/`;
    pathCache.set(id, nextPath);
    return nextPath;
  };
  const ordered = [...byId.keys()].sort((left, right) => pathOf(left, new Set()).length - pathOf(right, new Set()).length);
  for (const id of ordered) {
    const row = byId.get(id);
    const nextPath = pathOf(id, new Set());
    if (String(row?.ParentPath || '') === nextPath) continue;
    await writeFolderParentPath(id, nextPath);
    if (row) row.ParentPath = nextPath;
  }
}
