// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Field, Model, type ModelCtor, type RowOf } from '@/core/service';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection } from '@/core/service/api/selection';
import type { QueryCondition, SoftDeleteOptions } from '@/core/service/api/query';
import { normalizeRefId } from '@/core/service/utils/normalization';
import type Company from '@/base/service/models/company';
import DocumentCollaborationModel from '../mixins/document_collaboration_model';
import { _lt } from '../i18n';
import AttachmentBinding from './attachment_binding';
import Folder from './folder';
import Tag from './tag';
import DocumentTag from './document_tag';
import { newLibraryMutationId, resolveLibraryCompanyId } from './_library_company';
import { withDocumentStorageWorkflow } from './_trusted_write';

type FileBindingSnapshot = {
  BindingId: string;
  ContentId: string;
};

type RestoreTarget = {
  Id?: string;
  FileContentId?: string;
  TagSnapshot?: string;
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
    const created = await super.Create(payload as any, returnFields as any);
    const id = String((created as { Id?: string })?.Id || '').trim();
    if (id) await snapshotFileContentId(id);
    return created;
  }

  /** Snapshot the bound file content id after a successful update. */
  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions,
  ): Promise<any> {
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
    const rows = await Document.Search(condition as QueryCondition<Document>, { fields: ['Id', 'FileContentId'] });
    const snapshots = await Promise.all(rows.map(row => loadActiveFileBinding(String(row.Id || '').trim())));
    const tagSnapshots = await Promise.all(rows.map(row => loadTagIds(String(row.Id || '').trim())));
    await persistSnapshots(rows, snapshots);
    await persistTagSnapshots(rows, tagSnapshots);
    const count = await super.Delete<C>(condition, options);
    await unbindSnapshots(snapshots);
    return count;
  }

  /** Soft-delete one document and unbind File. */
  static override async DeleteById<C extends ModelCtor>(
    this: C,
    id: string,
    options?: SoftDeleteOptions,
  ): Promise<number> {
    const snapshot = await loadActiveFileBinding(String(id || '').trim());
    const tagIds = await loadTagIds(String(id || '').trim());
    if (snapshot?.ContentId) {
      await writeFileContentId(id, snapshot.ContentId);
    }
    await writeTagSnapshot(id, tagIds);
    const count = await super.DeleteById<C>(id, options);
    await unbindFile(snapshot);
    return count;
  }

  /** Restore matching documents and rebind File from FileContentId. */
  static override async Restore<C extends ModelCtor>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    options?: SoftDeleteOptions,
  ): Promise<number> {
    const rows = await Document.Search(condition as QueryCondition<Document>, {
      fields: ['Id', 'FileContentId', 'TagSnapshot'],
      onlyDeleted: true,
    });
    const count = await super.Restore<C>(condition, options);
    await rebindRestoredRows(rows);
    return count;
  }

  /** Restore one document and rebind File from FileContentId. */
  static override async RestoreById<C extends ModelCtor>(
    this: C,
    id: string,
    options?: SoftDeleteOptions,
  ): Promise<number> {
    const rows = await Document.Search(
      { And: [['Id', '=', id]] },
      { fields: ['Id', 'FileContentId', 'TagSnapshot'], limit: 1, onlyDeleted: true },
    );
    const count = await super.RestoreById<C>(id, options);
    await rebindRestoredRows(rows);
    return count;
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

async function persistSnapshots(
  rows: Array<{ Id?: string }>,
  snapshots: Array<FileBindingSnapshot | null>,
): Promise<void> {
  for (let i = 0; i < rows.length; i += 1) {
    const contentId = snapshots[i]?.ContentId;
    const id = String(rows[i]?.Id || '').trim();
    if (id && contentId) await writeFileContentId(id, contentId);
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

async function persistTagSnapshots(rows: Array<{ Id?: string }>, snapshots: string[][]): Promise<void> {
  for (let i = 0; i < rows.length; i += 1) {
    const id = String(rows[i]?.Id || '').trim();
    if (id) await writeTagSnapshot(id, snapshots[i] || []);
  }
}

async function rebindRestoredRows(rows: RestoreTarget[]): Promise<void> {
  for (const row of rows) {
    const documentId = String(row.Id || '').trim();
    if (!documentId) continue;
    const live = await Document.Search({ And: [['Id', '=', documentId]] }, { fields: ['Id'], limit: 1 });
    if (!live[0]) continue;
    await rebindFile(documentId, String(row.FileContentId || '').trim());
    await rebindTags(documentId, String(row.TagSnapshot || '').trim());
  }
}

async function rebindTags(documentId: string, snapshot: string): Promise<void> {
  if (!documentId) return;
  let tagIds: string[] = [];
  if (snapshot) {
    try {
      const parsed = JSON.parse(snapshot);
      if (Array.isArray(parsed)) tagIds = parsed.map(id => String(id || '').trim()).filter(Boolean);
    } catch {
      tagIds = [];
    }
  }
  if (tagIds.length) {
    await Document.UpdateById(documentId, { Tags: tagIds.map(id => ({ Id: id })) } as any);
  }
  await Document.UpdateById(documentId, { TagSnapshot: '' } as any, undefined, { withDeleted: true });
}

async function rebindFile(documentId: string, contentId: string): Promise<void> {
  if (!documentId || !contentId) return;
  const existing = await loadActiveFileBinding(documentId);
  if (existing) return;
  await Document.AttachmentBind({
    AttachmentContentId: contentId,
    OwnerModel: 'document.Document',
    OwnerRecordId: documentId,
    FieldName: 'File',
    MutationId: newLibraryMutationId(),
  });
}
