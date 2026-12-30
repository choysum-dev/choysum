// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, SqlCompute, type ModelCtor, type RowOf } from '@/core/service';
import { sql } from 'kysely';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection } from '@/core/service/api/selection';
import type { QueryCondition, SoftDeleteOptions } from '@/core/service/api/query';
import { normalizeRefId } from '@/core/service/utils/normalization';
import type Company from '@/base/service/models/company';
import DocumentCollaborationModel from '../mixins/document_collaboration_model';
import { _lt } from '../i18n';
import Folder from './folder';
import Tag from './tag';
import DocumentTag, { assertDocumentCompanyKeepsTags } from './document_tag';
import { loadStoredRefs, lockLibraryRows } from './_library_lock';
import { resolveLibraryCompanyId } from './_library_company';
import { DocumentErrCode, GrpcCode, throwDocumentError } from '../error';
import { createTranslate } from '@/core/service/i18n';

const { _t } = createTranslate('document');

type RestoreTarget = {
  Id?: string;
  TagSnapshot?: string;
  FolderId?: unknown;
};

/** Company-scoped library document with file, tags, and comments. */
@Model('Document', { companyField: 'CompanyId' })
export default class Document extends DocumentCollaborationModel {
  /** Document display name. */
  @Field({
    type: 'varchar',
    size: 160,
    notNull: true,
    tracking: true,
    index: 'trigram',
    string: _lt('Name', { scope: 'document.model.Document.fields' }),
  })
  Name: string;

  /** Folder that holds the document; empty means the library root. */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Folder },
    checkCompany: true,
    tracking: true,
    index: true,
    string: _lt('Folder', { scope: 'document.model.Document.fields' }),
    help: _lt('Leave empty to keep the document at the library root.', {
      scope: 'document.model.Document.fields',
    }),
  })
  FolderId?: Folder;

  /** Bound file payload. Bytes stay on the storage plane. */
  @Field({
    type: 'binary',
    string: _lt('File', { scope: 'document.model.Document.fields' }),
    help: _lt('Upload a file. Download uses the bound attachment.', {
      scope: 'document.model.Document.fields',
    }),
  })
  File?: string;

  /**
   * Bound file name used by library search.
   * Bytes stay on File; this value comes from the active File attachment.
   */
  @Field({
    type: 'varchar',
    size: 255,
    readonly: true,
    copy: false,
    string: _lt('File Name', { scope: 'document.model.Document.fields' }),
    help: _lt('Name of the bound file. Library search matches this name as well as the document name.', {
      scope: 'document.model.Document.fields',
    }),
  })
  FileName?: string;

  /** Active File attachment DisplayFileName for this document. */
  @SqlCompute<Document>('FileName')
  sqlFileName() {
    const selfIdRef = this.$sql.col('document_document', 'Id');
    const selfCompanyRef = this.$sql.col('document_document', 'CompanyId');
    return sql<unknown>`
      (
        select a.display_file_name
        from document_attachment a
        where a.owner_model = 'document.Document'
          and a.owner_record_id = ${selfIdRef}
          and a.field_name = 'File'
          and a.company_id = ${selfCompanyRef}
          and a.unbound_at is null
        limit 1
      )
    `;
  }

  /**
   * Tag ids captured before soft-delete.
   * Parent delete hard-deletes DocumentTag joins, so Restore rewrites Tags from this snapshot.
   */
  @Field({
    type: 'text',
    string: _lt('Tag Snapshot', { scope: 'document.model.Document.fields' }),
    help: _lt('Internal tag ids used to restore tags after undelete.', {
      scope: 'document.model.Document.fields',
    }),
  })
  TagSnapshot?: string;

  /** Tags assigned to the document. */
  @Field({
    type: 'ManyToMany',
    relation: {
      joinModel: () => DocumentTag,
      targetModel: () => Tag,
      joinField: 'DocumentId',
      inverseJoinField: 'TagId',
    },
    string: _lt('Tags', { scope: 'document.model.Document.fields' }),
  })
  Tags?: Tag[];

  /** Owning company. */
  @Field<Company>({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    condition: ['IsActive', '=', true],
    size: 20,
    notNull: true,
    index: true,
    string: _lt('Company', { scope: 'document.model.Document.fields' }),
  })
  CompanyId: string;

  /** Fill CompanyId, then lock the target folder when one is provided. */
  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F,
  ): Promise<any> {
    const payload = { ...(value as Record<string, unknown>) };
    payload.CompanyId = resolveLibraryCompanyId(payload.CompanyId);
    const folderId = normalizeRefId(payload.FolderId);
    if (folderId) {
      await lockLibraryRows(Folder as unknown as ModelCtor<any>, [folderId], { withDeleted: true });
      await assertLiveDocumentFolder(folderId, String(payload.CompanyId || '').trim());
    }
    return super.Create(payload as any, returnFields as any);
  }

  /** Reject a company change that would leave tags in another company. */
  static override async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    await lockDocumentUpdate(condition as QueryCondition<Document>, values as Record<string, unknown>, options);
    await assertDocumentCompanyUpdates(condition as QueryCondition<Document>, values as Record<string, unknown>);
    return super.Update(condition as any, values as any, returnFields as any, options);
  }

  /** Lock folder and tag rows before updating one document. */
  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    await lockDocumentUpdate({ And: [['Id', '=', id]] }, values as Record<string, unknown>, options);
    await assertDocumentCompanyUpdates({ And: [['Id', '=', id]] }, values as Record<string, unknown>);
    return super.UpdateById(id, values as any, returnFields as any, options);
  }

  /** Soft-delete matching documents and snapshot tags. File stays attached. */
  static override async Delete<C extends ModelCtor>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    options?: SoftDeleteOptions,
  ): Promise<number> {
    const preview = await Document.Search(condition as QueryCondition<Document>, {
      fields: ['Id'],
      ...(options || {}),
    });
    const previewIds = preview.map(row => String(row.Id || '').trim()).filter(Boolean);
    if (!previewIds.length) return 0;
    await lockLibraryRows(Document as unknown as ModelCtor<BaseModel>, previewIds, options);
    const rows = await Document.Search(
      { And: [['Id', 'in', previewIds]] },
      { fields: ['Id'], ...(options || {}) },
    );
    const ids = rows.map(row => String(row.Id || '').trim()).filter(Boolean);
    if (!ids.length) return 0;
    const liveRows = await Document.Search({ And: [['Id', 'in', ids]] }, { fields: ['Id'] });
    const liveIds = new Set(liveRows.map(row => String(row.Id || '').trim()).filter(Boolean));
    const snapshotIds = ids.filter(id => liveIds.has(id));
    const tagSnapshots = await Promise.all(snapshotIds.map(id => loadTagIds(id)));
    const count = await super.Delete<C>({ And: [['Id', 'in', ids]] } as QueryCondition<RowOf<C>>, options);
    const deletedIds = new Set<string>();
    if (snapshotIds.length) {
      const deleted = await Document.Search(
        { And: [['Id', 'in', snapshotIds]] },
        { fields: ['Id'], onlyDeleted: true },
      );
      for (const row of deleted) {
        const id = String(row.Id || '').trim();
        if (id && liveIds.has(id)) deletedIds.add(id);
      }
    }
    await persistDeletedTagSnapshots(snapshotIds, tagSnapshots, deletedIds);
    return count;
  }

  /** Soft-delete one document and snapshot tags. File stays attached. */
  static override async DeleteById<C extends ModelCtor>(
    this: C,
    id: string,
    options?: SoftDeleteOptions,
  ): Promise<number> {
    const documentId = String(id || '').trim();
    if (documentId) {
      await lockLibraryRows(Document as unknown as ModelCtor<BaseModel>, [documentId], options);
    }
    const tagIds = await loadTagIds(documentId);
    const count = await super.DeleteById<C>(id, options);
    if (count) {
      await writeTagSnapshot(documentId, tagIds);
    }
    return count;
  }

  /** Restore matching documents and rewrite tags from TagSnapshot. File stays attached. */
  static override async Restore<C extends ModelCtor>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    options?: SoftDeleteOptions,
  ): Promise<number> {
    const documentCondition = condition as QueryCondition<Document>;
    const rows = await lockAndLoadRestoreRows(documentCondition);
    const ids = rows.map(row => String(row.Id || '').trim()).filter(Boolean);
    let count = 0;
    if (ids.length) {
      const lockedCondition = { And: [['Id', 'in', ids]] } as QueryCondition<RowOf<C>>;
      count = await super.Restore<C>(lockedCondition, options);
    }
    await restoreTagsOnRows(await collectRestoreTargets(documentCondition, rows));
    return count;
  }

  /** Restore one document and rewrite tags from TagSnapshot. File stays attached. */
  static override async RestoreById<C extends ModelCtor>(
    this: C,
    id: string,
    options?: SoftDeleteOptions,
  ): Promise<number> {
    const condition = { And: [['Id', '=', id]] } as QueryCondition<Document>;
    const rows = await lockAndLoadRestoreRows(condition);
    const count = await super.RestoreById<C>(id, options);
    await restoreTagsOnRows(await collectRestoreTargets(condition, rows));
    return count;
  }
}

async function lockDocumentUpdate(
  searchCondition: QueryCondition<Document>,
  values: Record<string, unknown>,
  options?: SoftDeleteOptions,
): Promise<void> {
  const rows = await Document.Search(searchCondition, {
    fields: ['Id', 'FolderId', 'CompanyId'],
    ...(options || {}),
  });
  const folderIds: string[] = [];
  if (Object.prototype.hasOwnProperty.call(values, 'FolderId')) {
    const storedFolders = await loadStoredRefs(
      'document_document',
      'folder_id',
      rows.map(row => String(row.Id || '').trim()),
    );
    for (const row of rows) {
      folderIds.push(storedFolders.get(String(row.Id || '').trim()) || normalizeRefId(row.FolderId) || '');
    }
    folderIds.push(normalizeRefId(values.FolderId) || '');
    await lockLibraryRows(Folder as unknown as ModelCtor<BaseModel>, folderIds, { withDeleted: true });
    const nextFolderId = normalizeRefId(values.FolderId);
    if (nextFolderId) {
      const companyIds = Object.prototype.hasOwnProperty.call(values, 'CompanyId')
        ? [normalizeRefId(values.CompanyId) || '']
        : [...new Set(rows.map(row => String(row.CompanyId || '').trim()))];
      for (const companyId of companyIds) {
        await assertLiveDocumentFolder(nextFolderId, companyId);
      }
    }
  }
  await lockLibraryRows(
    Document as unknown as ModelCtor<BaseModel>,
    rows.map(row => String(row.Id || '').trim()),
    options?.withDeleted || options?.onlyDeleted ? options : { withDeleted: true },
  );
  if (Object.prototype.hasOwnProperty.call(values, 'CompanyId') || Object.prototype.hasOwnProperty.call(values, 'Tags')) {
    const tagIds: string[] = [];
    for (const row of rows) {
      const documentId = String(row.Id || '').trim();
      if (!documentId) continue;
      const joins = await DocumentTag.Search({ And: [['DocumentId', '=', documentId]] }, { fields: ['TagId'] });
      for (const join of joins) {
        tagIds.push(normalizeRefId(join.TagId) || '');
      }
    }
    if (Array.isArray(values.Tags)) {
      for (const tag of values.Tags as Array<{ Id?: string } | string>) {
        tagIds.push(normalizeRefId(tag) || '');
      }
    }
    await lockLibraryRows(Tag as unknown as ModelCtor<BaseModel>, tagIds);
  }
}

async function lockAndLoadRestoreRows(searchCondition: QueryCondition<Document>): Promise<RestoreTarget[]> {
  const deletedPreview = await Document.Search(searchCondition, {
    fields: ['Id', 'FolderId', 'TagSnapshot'],
    onlyDeleted: true,
  });
  const livePreview = await Document.Search(searchCondition, { fields: ['Id', 'FolderId', 'TagSnapshot'] });
  const previewIds = [...deletedPreview, ...livePreview].map(row => String(row.Id || '').trim());
  const storedFolders = await loadStoredRefs('document_document', 'folder_id', previewIds);
  await lockLibraryRows(Folder as unknown as ModelCtor<BaseModel>, [...storedFolders.values()], { withDeleted: true });
  await lockLibraryRows(Document as unknown as ModelCtor<BaseModel>, previewIds, { withDeleted: true });
  const rows = await Document.Search(searchCondition, {
    fields: ['Id', 'FolderId', 'TagSnapshot', 'CompanyId'],
    onlyDeleted: true,
  });
  const lockedFolders = await loadStoredRefs(
    'document_document',
    'folder_id',
    rows.map(row => String(row.Id || '').trim()),
  );
  await lockLibraryRows(Folder as unknown as ModelCtor<BaseModel>, [...lockedFolders.values()], { withDeleted: true });
  for (const row of rows) {
    const folderId = lockedFolders.get(String(row.Id || '').trim()) || '';
    if (!folderId) continue;
    await assertLiveDocumentFolder(folderId, String(row.CompanyId || '').trim());
  }
  return rows;
}

async function assertLiveDocumentFolder(folderId: string, companyId: string): Promise<void> {
  const folders = await Folder.Search({ And: [['Id', '=', folderId]] }, { fields: ['Id', 'CompanyId'], limit: 1 });
  if (!folders[0]) {
    throw throwDocumentError(
      DocumentErrCode.FAILED_PRECONDITION,
      _t('The original folder is no longer available', { scope: 'service/models/document' }),
      GrpcCode.FailedPrecondition,
      { field: 'FolderId' },
    );
  }
  if (companyId && String(folders[0].CompanyId || '').trim() !== companyId) {
    throw throwDocumentError(
      DocumentErrCode.INVALID_ARGUMENT,
      _t('Document and folder must belong to the same company', { scope: 'service/models/document' }),
      GrpcCode.InvalidArgument,
      { field: 'FolderId' },
    );
  }
}

async function assertDocumentCompanyUpdates(
  condition: QueryCondition<Document>,
  values: Record<string, unknown>,
): Promise<void> {
  if (!Object.prototype.hasOwnProperty.call(values, 'CompanyId')) return;
  const nextCompanyId = normalizeRefId(values.CompanyId);
  if (!nextCompanyId) return;
  const rows = await Document.Search(condition, { fields: ['Id', 'CompanyId'] });
  for (const row of rows) {
    const id = String(row.Id || '').trim();
    if (!id || String(row.CompanyId || '').trim() === nextCompanyId) continue;
    await assertDocumentCompanyKeepsTags(id, nextCompanyId);
  }
}

async function persistDeletedTagSnapshots(
  ids: string[],
  tagSnapshots: string[][],
  deletedIds: Set<string>,
): Promise<void> {
  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i];
    if (!deletedIds.has(id)) continue;
    await writeTagSnapshot(id, tagSnapshots[i] || []);
  }
}

async function loadTagIds(documentId: string): Promise<string[]> {
  if (!documentId) return [];
  const rows = await DocumentTag.Search({ And: [['DocumentId', '=', documentId]] }, { fields: ['TagId'] });
  return rows.map(row => normalizeRefId(row.TagId)).filter((id): id is string => Boolean(id));
}

async function writeTagSnapshot(documentId: string, tagIds: string[]): Promise<void> {
  if (!documentId) return;
  await Document.UpdateById(documentId, { TagSnapshot: JSON.stringify(tagIds) } as any, undefined, { withDeleted: true });
}

async function collectRestoreTargets(
  condition: QueryCondition<Document>,
  deletedRows: RestoreTarget[],
): Promise<RestoreTarget[]> {
  const byId = new Map<string, RestoreTarget>();
  for (const row of deletedRows) {
    const id = String(row.Id || '').trim();
    if (id) byId.set(id, row);
  }
  const liveRows = await Document.Search(condition, { fields: ['Id', 'TagSnapshot'] });
  for (const row of liveRows) {
    const id = String(row.Id || '').trim();
    if (!id || byId.has(id)) continue;
    if (!String(row.TagSnapshot || '').trim()) continue;
    byId.set(id, row);
  }
  return [...byId.values()];
}

async function restoreTagsOnRows(rows: RestoreTarget[]): Promise<void> {
  for (const row of rows) {
    const documentId = String(row.Id || '').trim();
    if (!documentId) continue;
    const live = await Document.Search(
      { And: [['Id', '=', documentId]] },
      { fields: ['Id', 'CompanyId', 'TagSnapshot'], limit: 1 },
    );
    if (!live[0]) continue;
    if (String(live[0].TagSnapshot || '') !== String(row.TagSnapshot || '')) continue;
    const snapshot = String(row.TagSnapshot || '').trim();
    const liveTagIds = await loadTagIds(documentId);
    if (liveTagIds.length && !sameIdSet(liveTagIds, parseTagSnapshot(snapshot))) {
      await Document.UpdateById(documentId, { TagSnapshot: '' } as any, undefined, { withDeleted: true });
      continue;
    }
    await rebindTags(documentId, snapshot, String(live[0].CompanyId || '').trim());
  }
}

function parseTagSnapshot(snapshot: string): string[] {
  if (!snapshot) return [];
  try {
    const parsed = JSON.parse(snapshot);
    return Array.isArray(parsed) ? parsed.map(id => String(id || '').trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function sameIdSet(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  const wanted = new Set(right);
  return left.every(id => wanted.has(id));
}

async function rebindTags(documentId: string, snapshot: string, companyId: string): Promise<void> {
  if (!documentId) return;
  const tagIds = parseTagSnapshot(snapshot);
  if (tagIds.length) {
    const tagCondition = companyId
      ? { And: [['Id', 'in', tagIds], ['CompanyId', '=', companyId]] }
      : { And: [['Id', 'in', tagIds]] };
    const liveTags = await Tag.Search(tagCondition as any, { fields: ['Id'] });
    const liveIds = liveTags.map(tag => String(tag.Id || '').trim()).filter(Boolean);
    if (liveIds.length) {
      await Document.UpdateById(documentId, { Tags: liveIds.map(id => ({ Id: id })) } as any);
    }
  }
  await Document.UpdateById(documentId, { TagSnapshot: '' } as any, undefined, { withDeleted: true });
}
