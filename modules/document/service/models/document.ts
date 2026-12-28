// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, type ModelCtor, type RowOf } from '@/core/service';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection } from '@/core/service/api/selection';
import type { QueryCondition, SoftDeleteOptions } from '@/core/service/api/query';
import { normalizeRefId } from '@/core/service/utils/normalization';
import type Company from '@/base/service/models/company';
import DocumentCollaborationModel from '../mixins/document_collaboration_model';
import { _lt } from '../i18n';
import AttachmentBinding from './attachment_binding';
import AttachmentContent from './attachment_content';
import Folder from './folder';
import Tag from './tag';
import DocumentTag, { assertDocumentCompanyKeepsTags } from './document_tag';
import { newLibraryMutationId, resolveLibraryCompanyId } from './_library_company';
import { withDocumentStorageWorkflow } from './_trusted_write';
import { loadStoredRefs, lockLibraryRows } from './_library_lock';
import { DocumentErrCode, GrpcCode, throwDocumentError } from '../error';
import { createTranslate } from '@/core/service/i18n';

const { _t } = createTranslate('document');

type FileBindingSnapshot = {
  BindingId: string;
  ContentId: string;
};

type RestoreTarget = {
  Id?: string;
  FileContentId?: string;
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
   * Last bound attachment content id.
   * Kept so Restore can rebind File after soft-delete Unbind.
   */
  @Field({
    type: 'varchar',
    size: 20,
    string: _lt('File Content', { scope: 'document.model.Document.fields' }),
    help: _lt('Internal content id used to restore the file after undelete.', {
      scope: 'document.model.Document.fields',
    }),
  })
  FileContentId?: string;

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

  /** Fill CompanyId, then snapshot the bound file content id. */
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
    const created = await super.Create(payload as any, returnFields as any);
    const id = String((created as { Id?: string })?.Id || '').trim();
    if (id) await snapshotFileContentId(id);
    return created;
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
    const keys = Object.keys((values || {}) as Record<string, unknown>);
    const snapshotOnly = keys.length > 0 && keys.every(key => key === 'FileContentId' || key === 'TagSnapshot');
    const matchedIds = snapshotOnly
      ? []
      : (await Document.Search(condition as QueryCondition<Document>, { fields: ['Id'], ...(options || {}) }))
          .map(row => String(row.Id || '').trim())
          .filter(Boolean);
    const updated = await super.Update(condition as any, values as any, returnFields as any, options);
    if (!snapshotOnly) {
      for (const id of matchedIds) {
        await snapshotFileContentId(id);
      }
    }
    return updated;
  }

  /** Snapshot the bound file content id after a successful update. */
  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    await lockDocumentUpdate({ And: [['Id', '=', id]] }, values as Record<string, unknown>, options);
    await assertDocumentCompanyUpdates({ And: [['Id', '=', id]] }, values as Record<string, unknown>);
    const updated = await super.UpdateById(id, values as any, returnFields as any, options);
    const keys = Object.keys((values || {}) as Record<string, unknown>);
    const snapshotOnly = keys.length > 0 && keys.every(key => key === 'FileContentId' || key === 'TagSnapshot');
    if (!snapshotOnly) {
      await snapshotFileContentId(String(id || '').trim());
    }
    return updated;
  }

  /** Soft-delete matching documents and unbind File so GC can collect unbound content. */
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
      { fields: ['Id', 'FileContentId'], ...(options || {}) },
    );
    const ids = rows.map(row => String(row.Id || '').trim()).filter(Boolean);
    if (!ids.length) return 0;
    const liveRows = await Document.Search({ And: [['Id', 'in', ids]] }, { fields: ['Id'] });
    const liveIds = new Set(liveRows.map(row => String(row.Id || '').trim()).filter(Boolean));
    const snapshotIds = ids.filter(id => liveIds.has(id));
    const snapshots = await Promise.all(snapshotIds.map(id => loadActiveFileBinding(id)));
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
    await persistDeletedSnapshots(snapshotIds, snapshots, tagSnapshots, deletedIds);
    await unbindSnapshots(snapshotIds.map((id, index) => (deletedIds.has(id) ? snapshots[index] : null)));
    return count;
  }

  /** Soft-delete one document and unbind File. */
  static override async DeleteById<C extends ModelCtor>(
    this: C,
    id: string,
    options?: SoftDeleteOptions,
  ): Promise<number> {
    const documentId = String(id || '').trim();
    if (documentId) {
      await lockLibraryRows(Document as unknown as ModelCtor<BaseModel>, [documentId], options);
    }
    const snapshot = await loadActiveFileBinding(documentId);
    const tagIds = await loadTagIds(documentId);
    const count = await super.DeleteById<C>(id, options);
    if (count) {
      await writeFileContentId(documentId, snapshot?.ContentId || null);
      await writeTagSnapshot(documentId, tagIds);
      await unbindFile(snapshot);
      return count;
    }
    const deleted = await Document.Search(
      { And: [['Id', '=', documentId]] },
      { fields: ['Id'], onlyDeleted: true, limit: 1 },
    );
    if (deleted[0]) {
      await unbindFile(await loadActiveFileBinding(documentId));
    }
    return count;
  }

  /** Restore matching documents and rebind File from FileContentId. */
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
    await rebindRestoredRows(await collectRestoreTargets(documentCondition, rows));
    return count;
  }

  /** Restore one document and rebind File from FileContentId. */
  static override async RestoreById<C extends ModelCtor>(
    this: C,
    id: string,
    options?: SoftDeleteOptions,
  ): Promise<number> {
    const condition = { And: [['Id', '=', id]] } as QueryCondition<Document>;
    const rows = await lockAndLoadRestoreRows(condition);
    const count = await super.RestoreById<C>(id, options);
    await rebindRestoredRows(await collectRestoreTargets(condition, rows));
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
    fields: ['Id', 'FolderId', 'FileContentId', 'TagSnapshot'],
    onlyDeleted: true,
  });
  const livePreview = await Document.Search(searchCondition, { fields: ['Id', 'FolderId', 'TagSnapshot'] });
  const previewIds = [...deletedPreview, ...livePreview].map(row => String(row.Id || '').trim());
  const storedFolders = await loadStoredRefs('document_document', 'folder_id', previewIds);
  await lockLibraryRows(Folder as unknown as ModelCtor<BaseModel>, [...storedFolders.values()], { withDeleted: true });
  await lockLibraryRows(Document as unknown as ModelCtor<BaseModel>, previewIds, { withDeleted: true });
  const rows = await Document.Search(searchCondition, {
    fields: ['Id', 'FolderId', 'FileContentId', 'TagSnapshot', 'CompanyId'],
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

async function loadActiveFileBinding(documentId: string): Promise<FileBindingSnapshot | null> {
  if (!documentId) return null;
  return withDocumentStorageWorkflow(async () => {
    const rows = await AttachmentBinding.Search(
      {
        And: [
          ['OwnerModel', '=', 'document.Document'],
          ['OwnerRecordId', '=', documentId],
          ['FieldName', '=', 'File'],
          ['Status', '=', 'active'],
        ],
      },
      { fields: ['Id', 'AttachmentContentId'], limit: 1 },
    );
    const bindingId = String(rows[0]?.Id || '').trim();
    const contentId = normalizeRefId(rows[0]?.AttachmentContentId);
    if (!bindingId || !contentId) return null;
    return { BindingId: bindingId, ContentId: contentId };
  });
}

async function snapshotFileContentId(documentId: string): Promise<void> {
  if (!documentId) return;
  const binding = await loadActiveFileBinding(documentId);
  if (!binding) {
    await writeFileContentId(documentId, null);
    return;
  }
  await writeFileContentId(documentId, binding.ContentId);
}

async function writeFileContentId(documentId: string, contentId: string | null): Promise<void> {
  if (!documentId) return;
  await Document.UpdateById(documentId, { FileContentId: contentId } as any, undefined, { withDeleted: true });
}

async function unbindFile(binding: FileBindingSnapshot | null): Promise<void> {
  if (!binding) return;
  await Document.AttachmentUnbind({
    AttachmentBindingId: binding.BindingId,
    MutationId: newLibraryMutationId(),
    Reason: 'owner_deleted',
  });
}

async function unbindSnapshots(snapshots: Array<FileBindingSnapshot | null>): Promise<void> {
  for (const snapshot of snapshots) {
    await unbindFile(snapshot);
  }
}

async function persistDeletedSnapshots(
  ids: string[],
  snapshots: Array<FileBindingSnapshot | null>,
  tagSnapshots: string[][],
  deletedIds: Set<string>,
): Promise<void> {
  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i];
    if (!deletedIds.has(id)) continue;
    await writeFileContentId(id, snapshots[i]?.ContentId || null);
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
  const liveRows = await Document.Search(condition, { fields: ['Id', 'FileContentId', 'TagSnapshot'] });
  for (const row of liveRows) {
    const id = String(row.Id || '').trim();
    if (!id || byId.has(id)) continue;
    if (!String(row.TagSnapshot || '').trim()) continue;
    byId.set(id, row);
  }
  return [...byId.values()];
}

async function rebindRestoredRows(rows: RestoreTarget[]): Promise<void> {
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
    await rebindFile(documentId, String(row.FileContentId || '').trim());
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

async function rebindFile(documentId: string, contentId: string): Promise<void> {
  if (!documentId || !contentId) return;
  const existing = await loadActiveFileBinding(documentId);
  if (existing) return;
  const documents = await Document.Search(
    { And: [['Id', '=', documentId]] },
    { fields: ['Id', 'CompanyId'], limit: 1 },
  );
  const documentCompanyId = String(documents[0]?.CompanyId || '').trim();
  const contents = await withDocumentStorageWorkflow(() =>
    AttachmentContent.Search(
      { And: [['Id', '=', contentId]] },
      { fields: ['Id', 'CompanyId'], limit: 1 },
    ),
  );
  const contentCompanyId = String(contents[0]?.CompanyId || '').trim();
  if (!documentCompanyId || !contentCompanyId || documentCompanyId !== contentCompanyId) return;
  await Document.AttachmentBind({
    AttachmentContentId: contentId,
    OwnerModel: 'document.Document',
    OwnerRecordId: documentId,
    FieldName: 'File',
    MutationId: newLibraryMutationId(),
  });
}
