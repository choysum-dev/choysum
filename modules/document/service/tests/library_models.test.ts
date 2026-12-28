// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { dial } from '@/core/service';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { withContext } from '@/core/service/api/context';
import { ChoysumError } from '@/core/service/error';
import Folder, { backfillFolderParentPaths } from '../models/folder';
import {
  loadFolderChildIds,
  loadStoredRefs,
  lockLibraryRows,
  writeFolderParentPath,
} from '../models/_library_lock';
import { DocumentFolderParentPathHooks } from '../hook/post_upgrade';
import Tag from '../models/tag';
import Document from '../models/document';
import DocumentTag from '../models/document_tag';
import { DocumentErrCode } from '../error';
import { newLibraryMutationId, resolveLibraryCompanyId } from '../models/_library_company';
import AttachmentBinding from '../models/attachment_binding';
import AttachmentContent from '../models/attachment_content';
import StoredContent from '../models/stored_content';
import {
  ensureDocumentAuthUserStub,
  disableRepositoryRecordRuleForDocumentTests,
  disableRepositoryFieldRuleForDocumentTests,
  withDocumentAuthUserStubOverride,
} from './_owner_auth_test_fixtures';

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');
const TEST_USER_ID = 'usr_document_test';

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const token = typeof xid === 'string' && xid.trim() ? xid.trim() : `${Date.now()}${Math.random()}`;
  return `${prefix}_${token}`.slice(0, 40);
}

function ensureRequestContext(): any {
  const root: any = (globalThis as any).$choysum ?? {};
  if (!root.request) root.request = {};
  if (!root.request.context) root.request.context = {};
  const jsCtx = root.request.context;
  if (!jsCtx.ctx) jsCtx.ctx = {};
  if (!jsCtx.req) jsCtx.req = {};
  if (!jsCtx.identity) jsCtx.identity = {};
  (globalThis as any).$choysum = root;
  return jsCtx;
}

function resetRequestContext(): void {
  const jsCtx = ensureRequestContext();
  jsCtx.ctx = {};
  jsCtx.req = { depth: 0, fieldRuleMode: 'skip' };
  jsCtx.identity = { userId: TEST_USER_ID };
  delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
  delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
  disableRepositoryRecordRuleForDocumentTests();
  disableRepositoryFieldRuleForDocumentTests();
}

async function resolveTestCompanyId(): Promise<string> {
  const Company = dial('base.Company') as any;
  const rows = await Company.Search({ And: [['IsActive', '=', true]] }, { fields: ['Id'], limit: 1 });
  const id = String(rows[0]?.Id || '').trim();
  if (!id) throw new Error('library tests need an active company');
  return id;
}

async function withLibraryScope<T>(fn: (companyId: string) => Promise<T>): Promise<T> {
  resetRequestContext();
  const companyId = await (async () => {
    ensureDocumentAuthUserStub();
    return resolveTestCompanyId();
  })();
  return withContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId],
    } as any,
    async () => {
      ensureDocumentAuthUserStub();
      return fn(companyId);
    },
  );
}

async function expectDocumentError(fn: () => Promise<unknown>, code: string): Promise<void> {
  let caught: unknown;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeDefined();
  expect((caught as ChoysumError).code || (caught as any).errorCode).toBe(code);
}

test('resolveLibraryCompanyId prefers the inbound value, then the session company', async () => {
  await withContext({ activeCompanyId: 'cmp_session', enabledCompanyIds: ['cmp_session'] } as any, async () => {
    expect(resolveLibraryCompanyId('cmp_inbound')).toBe('cmp_inbound');
    expect(resolveLibraryCompanyId('')).toBe('cmp_session');
  });
  await withContext({ activeCompanyId: '', enabledCompanyIds: [] } as any, async () => {
    let caught: unknown;
    try {
      resolveLibraryCompanyId('');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeDefined();
    expect((caught as ChoysumError).code).toBe(DocumentErrCode.INVALID_ARGUMENT);
  });
});

test('Folder Create fills CompanyId and rejects a parent cycle', async () => {
  await withLibraryScope(async companyId => {
    const parent = await Folder.Create({ Name: uid('folder-parent') } as any, ['Id', 'CompanyId'] as any);
    expect(String((parent as any).CompanyId)).toBe(companyId);
    const child = await Folder.Create({ Name: uid('folder-child'), ParentId: (parent as any).Id } as any, [
      'Id',
    ] as any);
    await expectDocumentError(
      () => Folder.UpdateById(String((parent as any).Id), { ParentId: (child as any).Id } as any),
      'validation_failed',
    );
    await expectDocumentError(
      () => Folder.UpdateById(String((parent as any).Id), { ParentId: (parent as any).Id } as any),
      'validation_failed',
    );
    await expectDocumentError(
      () => Folder.UpdateById(String((child as any).Id), { ParentId: 'missing-folder' } as any),
      'validation_failed',
    );
  });
});

test('Folder Delete refuses live children or documents', async () => {
  await withLibraryScope(async () => {
    const parent = await Folder.Create({ Name: uid('folder-keep') } as any, ['Id'] as any);
    await Folder.Create({ Name: uid('folder-child-keep'), ParentId: (parent as any).Id } as any);
    await expectDocumentError(
      () => Folder.DeleteById(String((parent as any).Id)),
      DocumentErrCode.FAILED_PRECONDITION,
    );

    const leaf = await Folder.Create({ Name: uid('folder-leaf') } as any, ['Id'] as any);
    await Document.Create({ Name: uid('doc-in-folder'), FolderId: (leaf as any).Id } as any);
    await expectDocumentError(
      () => Folder.DeleteById(String((leaf as any).Id)),
      DocumentErrCode.FAILED_PRECONDITION,
    );
  });
});

test('Tag Create fills CompanyId and Document soft-delete then Restore', async () => {
  await withLibraryScope(async companyId => {
    const tag = await Tag.Create({ Name: uid('tag') } as any, ['Id', 'CompanyId'] as any);
    expect(String((tag as any).CompanyId)).toBe(companyId);

    const created = await Document.Create({ Name: uid('doc'), Tags: [{ Id: (tag as any).Id }] } as any, ['Id'] as any);
    const id = String((created as any).Id);
    const joinsAfterCreate = await DocumentTag.Search({ And: [['DocumentId', '=', id]] }, { fields: ['Id'] });
    expect(joinsAfterCreate.length).toBeGreaterThan(0);
    expect(await Document.DeleteById(id)).toBe(1);
    const live = await Document.Search({ And: [['Id', '=', id]] }, { fields: ['Id'], limit: 1 });
    expect(live).toEqual([]);
    expect(await Document.RestoreById(id)).toBe(1);
    const restored = await Document.Search({ And: [['Id', '=', id]] }, { fields: ['Id', 'Name'], limit: 1 });
    expect(String(restored[0]?.Id)).toBe(id);

    const joins = await DocumentTag.Search({ And: [['DocumentId', '=', id]] }, { fields: ['Id'] });
    expect(joins.length).toBeGreaterThan(0);
  });
});

async function withDocumentOwnerAuth<T>(fn: () => Promise<T>): Promise<T> {
  return withDocumentAuthUserStubOverride(
    {
      GetRecordRuleCondition: async (params: { Model: string; Op: string }) => {
        const model = String(params.Model || '').trim();
        if (model === 'document.Document' || model === 'auth.User') {
          return { kind: 'true', reason: 'document_test_allow' };
        }
        return { kind: 'false', reason: 'unknown_model' };
      },
    },
    fn,
  );
}

async function createLibraryFileContent(companyId: string): Promise<string> {
  const stored = await StoredContent.Create({ Provider: 'db', CompanyId: companyId } as any, ['Id'] as any);
  const storedId = String((stored as any)?.Id || '').trim();
  const created = await AttachmentContent.Create(
    {
      StoredContentId: storedId,
      SizeBytes: 0,
      MimeType: 'text/plain',
      ChecksumSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      CompanyId: companyId,
    } as any,
    ['Id'] as any,
  );
  const contentId = String((created as any)?.Id || '').trim();
  if (!contentId) throw new Error('failed to create library file content');
  return contentId;
}

async function bindDocumentFile(documentId: string, contentId: string): Promise<string> {
  const bound = await Document.AttachmentBind({
    AttachmentContentId: contentId,
    OwnerModel: 'document.Document',
    OwnerRecordId: documentId,
    FieldName: 'File',
    MutationId: newLibraryMutationId(),
  });
  return String(bound.AttachmentBindingId || '').trim();
}

test('newLibraryMutationId falls back when xid is unavailable', async () => {
  const root: any = (globalThis as any).$choysum ?? {};
  const previous = root.xid;
  root.xid = {};
  (globalThis as any).$choysum = root;
  try {
    const first = newLibraryMutationId();
    const second = newLibraryMutationId();
    expect(first.startsWith('docmut_')).toBe(true);
    expect(second.startsWith('docmut_')).toBe(true);
    expect(first).not.toBe(second);
  } finally {
    root.xid = previous;
  }
});

test('Folder Delete succeeds for an empty folder and Delete(condition) is covered', async () => {
  await withLibraryScope(async () => {
    const empty = await Folder.Create({ Name: uid('folder-empty') } as any, ['Id'] as any);
    expect(await Folder.DeleteById(String((empty as any).Id))).toBe(1);
    const other = await Folder.Create({ Name: uid('folder-empty-cond') } as any, ['Id'] as any);
    expect(await Folder.Delete({ And: [['Id', '=', (other as any).Id]] } as any)).toBe(1);
    expect(await Folder.Delete({ And: [['Id', '=', 'missing-folder']] } as any)).toBe(0);
  });
});

test('DocumentTag rejects a tag from another company', async () => {
  await withLibraryScope(async companyId => {
    const Company = dial('base.Company') as any;
    const current = await Company.Search({ And: [['Id', '=', companyId]] }, { fields: ['Id', 'CurrencyId', 'Timezone'], limit: 1 });
    let otherId = '';
    const extras = await Company.Search({ And: [['Id', '!=', companyId], ['IsActive', '=', true]] }, { fields: ['Id'], limit: 1 });
    otherId = String(extras[0]?.Id || '').trim();
    if (!otherId) {
      const created = await Company.Create(
        {
          Name: uid('lib-co'),
          Code: uid('C').slice(0, 8).toUpperCase(),
          Timezone: String(current[0]?.Timezone || 'UTC'),
          CurrencyId: current[0]?.CurrencyId,
          IsActive: true,
        } as any,
        ['Id'] as any,
      );
      otherId = String((created as any)?.Id || '').trim();
    }
    expect(otherId).toBeTruthy();
    const document = await Document.Create({ Name: uid('doc-co') } as any, ['Id'] as any);
    await withContext(
      { activeCompanyId: companyId, enabledCompanyIds: [companyId, otherId] } as any,
      async () => {
        const foreignTag = await Tag.Create({ Name: uid('tag-foreign'), CompanyId: otherId } as any, ['Id'] as any);
        let joinMessage = '';
        try {
          await DocumentTag.Create({ DocumentId: (document as any).Id, TagId: (foreignTag as any).Id } as any);
        } catch (err) {
          joinMessage = String((err as Error)?.message || err);
        }
        expect(joinMessage.includes('same company')).toBe(true);
        let tagWriteMessage = '';
        try {
          await Document.UpdateById(String((document as any).Id), { Tags: [{ Id: (foreignTag as any).Id }] } as any);
        } catch (err) {
          tagWriteMessage = String((err as Error)?.message || err);
        }
        expect(tagWriteMessage.length).toBeGreaterThan(0);
      },
    );
  });
});

test('Document Delete snapshots file and tags then Restore rebinds them', async () => {
  await withLibraryScope(async companyId => {
    await withDocumentOwnerAuth(async () => {
      const tag = await Tag.Create({ Name: uid('tag-file') } as any, ['Id'] as any);
      const created = await Document.Create({ Name: uid('doc-file'), Tags: [{ Id: (tag as any).Id }] } as any, ['Id'] as any);
      const id = String((created as any).Id);
      const contentId = await createLibraryFileContent(companyId);
      await bindDocumentFile(id, contentId);
      await Document.UpdateById(id, { Name: uid('doc-file-renamed') } as any);
      const live = await Document.Search({ And: [['Id', '=', id]] }, { fields: ['Id', 'FileContentId'], limit: 1 });
      expect(String(live[0]?.FileContentId || '')).toBe(contentId);

      expect(await Document.Delete({ And: [['Id', '=', id]] } as any)).toBe(1);
      const deleted = await Document.Search(
        { And: [['Id', '=', id]] },
        { fields: ['Id', 'FileContentId', 'TagSnapshot'], limit: 1, onlyDeleted: true },
      );
      expect(String(deleted[0]?.FileContentId || '')).toBe(contentId);
      const activeAfterDelete = await AttachmentBinding.Search(
        {
          And: [
            ['OwnerModel', '=', 'document.Document'],
            ['OwnerRecordId', '=', id],
            ['FieldName', '=', 'File'],
            ['Status', '=', 'active'],
          ],
        },
        { fields: ['Id'], limit: 1 },
      );
      expect(activeAfterDelete).toEqual([]);

      expect(await Document.Restore({ And: [['Id', '=', id]] } as any)).toBe(1);
      const restoredBinding = await AttachmentBinding.Search(
        {
          And: [
            ['OwnerModel', '=', 'document.Document'],
            ['OwnerRecordId', '=', id],
            ['FieldName', '=', 'File'],
            ['Status', '=', 'active'],
          ],
        },
        { fields: ['Id', 'AttachmentContentId'], limit: 1 },
      );
      expect(normalizeRefId(restoredBinding[0]?.AttachmentContentId)).toBe(contentId);
      const joins = await DocumentTag.Search({ And: [['DocumentId', '=', id]] }, { fields: ['Id'] });
      expect(joins.length).toBeGreaterThan(0);
      const after = await Document.Search({ And: [['Id', '=', id]] }, { fields: ['Id', 'TagSnapshot'], limit: 1 });
      expect(String(after[0]?.TagSnapshot || '')).toBe('');
    });
  });
});

test('Document DeleteById snapshots a bound file then RestoreById rebinds it', async () => {
  await withLibraryScope(async companyId => {
    await withDocumentOwnerAuth(async () => {
      const created = await Document.Create({ Name: uid('doc-file-byid') } as any, ['Id'] as any);
      const id = String((created as any).Id);
      const contentId = await createLibraryFileContent(companyId);
      await bindDocumentFile(id, contentId);
      expect(await Document.DeleteById(id)).toBe(1);
      expect(await Document.DeleteById(id)).toBe(0);
      expect(await Document.RestoreById(id)).toBe(1);
      const rebound = await AttachmentBinding.Search(
        {
          And: [
            ['OwnerModel', '=', 'document.Document'],
            ['OwnerRecordId', '=', id],
            ['FieldName', '=', 'File'],
            ['Status', '=', 'active'],
          ],
        },
        { fields: ['Id', 'AttachmentContentId'], limit: 1 },
      );
      expect(normalizeRefId(rebound[0]?.AttachmentContentId)).toBe(contentId);
    });
  });
});

test('clearing File drops FileContentId so Restore does not rebind the old file', async () => {
  await withLibraryScope(async companyId => {
    await withDocumentOwnerAuth(async () => {
      const created = await Document.Create({ Name: uid('doc-clear') } as any, ['Id'] as any);
      const id = String((created as any).Id);
      const contentId = await createLibraryFileContent(companyId);
      const bindingId = await bindDocumentFile(id, contentId);
      await Document.AttachmentUnbind({
        AttachmentBindingId: bindingId,
        MutationId: newLibraryMutationId(),
        Reason: 'clear',
      });
      await Document.UpdateById(id, { Name: uid('doc-clear-renamed') } as any);
      const cleared = await Document.Search({ And: [['Id', '=', id]] }, { fields: ['Id', 'FileContentId'], limit: 1 });
      expect(String(cleared[0]?.FileContentId || '')).toBe('');

      expect(await Document.DeleteById(id)).toBe(1);
      expect(await Document.RestoreById(id)).toBe(1);
      const rebound = await AttachmentBinding.Search(
        {
          And: [
            ['OwnerModel', '=', 'document.Document'],
            ['OwnerRecordId', '=', id],
            ['FieldName', '=', 'File'],
            ['Status', '=', 'active'],
          ],
        },
        { fields: ['Id'], limit: 1 },
      );
      expect(rebound).toEqual([]);
    });
  });
});

test('Restore ignores live rows and missing ids', async () => {
  await withLibraryScope(async () => {
    const tag = await Tag.Create({ Name: uid('tag-live') } as any, ['Id'] as any);
    const created = await Document.Create({ Name: uid('doc-live'), Tags: [{ Id: (tag as any).Id }] } as any, ['Id'] as any);
    const id = String((created as any).Id);
    await Document.UpdateById(id, { Tags: [] } as any);
    expect(await Document.RestoreById(id)).toBe(0);
    const joins = await DocumentTag.Search({ And: [['DocumentId', '=', id]] }, { fields: ['Id'] });
    expect(joins).toEqual([]);
    expect(await Document.RestoreById('missing-document')).toBe(0);
    expect(await Document.Restore({ And: [['Id', '=', id]] } as any)).toBe(0);
  });
});

test('Delete by TagSnapshot still removes the selected document', async () => {
  await withLibraryScope(async companyId => {
    await withDocumentOwnerAuth(async () => {
      const created = await Document.Create({ Name: uid('doc-snap-del') } as any, ['Id'] as any);
      const id = String((created as any).Id);
      const contentId = await createLibraryFileContent(companyId);
      await bindDocumentFile(id, contentId);
      await Document.UpdateById(id, { TagSnapshot: '' } as any);
      expect(await Document.Delete({ And: [['TagSnapshot', '=', ''], ['Id', '=', id]] } as any)).toBe(1);
      const live = await Document.Search({ And: [['Id', '=', id]] }, { fields: ['Id'], limit: 1 });
      expect(live).toEqual([]);
      const active = await AttachmentBinding.Search(
        {
          And: [
            ['OwnerModel', '=', 'document.Document'],
            ['OwnerRecordId', '=', id],
            ['FieldName', '=', 'File'],
            ['Status', '=', 'active'],
          ],
        },
        { fields: ['Id'], limit: 1 },
      );
      expect(active).toEqual([]);
    });
  });
});

test('Restore skips a tag that was deleted after the document snapshot', async () => {
  await withLibraryScope(async () => {
    const keep = await Tag.Create({ Name: uid('tag-keep') } as any, ['Id'] as any);
    const drop = await Tag.Create({ Name: uid('tag-drop') } as any, ['Id'] as any);
    const created = await Document.Create(
      { Name: uid('doc-drop-tag'), Tags: [{ Id: (keep as any).Id }, { Id: (drop as any).Id }] } as any,
      ['Id'] as any,
    );
    const id = String((created as any).Id);
    expect(await Document.DeleteById(id)).toBe(1);
    expect(await Tag.DeleteById(String((drop as any).Id))).toBe(1);
    expect(await Document.RestoreById(id)).toBe(1);
    const joins = await DocumentTag.Search({ And: [['DocumentId', '=', id]] }, { fields: ['TagId'] });
    expect(joins.map(row => normalizeRefId(row.TagId))).toEqual([String((keep as any).Id)]);
  });
});

test('company change is rejected while tags still belong to the old company', async () => {
  await withLibraryScope(async companyId => {
    const Company = dial('base.Company') as any;
    const current = await Company.Search({ And: [['Id', '=', companyId]] }, { fields: ['Id', 'CurrencyId', 'Timezone'], limit: 1 });
    let otherId = '';
    const extras = await Company.Search({ And: [['Id', '!=', companyId], ['IsActive', '=', true]] }, { fields: ['Id'], limit: 1 });
    otherId = String(extras[0]?.Id || '').trim();
    if (!otherId) {
      const created = await Company.Create(
        {
          Name: uid('lib-co-move'),
          Code: uid('M').slice(0, 8).toUpperCase(),
          Timezone: String(current[0]?.Timezone || 'UTC'),
          CurrencyId: current[0]?.CurrencyId,
          IsActive: true,
        } as any,
        ['Id'] as any,
      );
      otherId = String((created as any)?.Id || '').trim();
    }
    const tag = await Tag.Create({ Name: uid('tag-move') } as any, ['Id'] as any);
    const created = await Document.Create({ Name: uid('doc-move'), Tags: [{ Id: (tag as any).Id }] } as any, ['Id'] as any);
    await withContext(
      { activeCompanyId: companyId, enabledCompanyIds: [companyId, otherId] } as any,
      async () => {
        let documentMessage = '';
        try {
          await Document.UpdateById(String((created as any).Id), { CompanyId: otherId } as any);
        } catch (err) {
          documentMessage = String((err as Error)?.message || err);
        }
        expect(documentMessage.includes('same company')).toBe(true);
        let tagMessage = '';
        try {
          await Tag.UpdateById(String((tag as any).Id), { CompanyId: otherId } as any);
        } catch (err) {
          tagMessage = String((err as Error)?.message || err);
        }
        expect(tagMessage.includes('same company')).toBe(true);
      },
    );
  });
});

test('Restore does not rewrite tags after another restore already finished', async () => {
  await withLibraryScope(async () => {
    const first = await Tag.Create({ Name: uid('tag-first') } as any, ['Id'] as any);
    const second = await Tag.Create({ Name: uid('tag-second') } as any, ['Id'] as any);
    const created = await Document.Create(
      { Name: uid('doc-restore-race'), Tags: [{ Id: (first as any).Id }] } as any,
      ['Id'] as any,
    );
    const id = String((created as any).Id);
    expect(await Document.DeleteById(id)).toBe(1);
    expect(await Document.RestoreById(id)).toBe(1);
    await Document.UpdateById(id, { Tags: [{ Id: (second as any).Id }] } as any);
    expect(await Document.RestoreById(id)).toBe(0);
    const joins = await DocumentTag.Search({ And: [['DocumentId', '=', id]] }, { fields: ['TagId'] });
    expect(joins.map(row => normalizeRefId(row.TagId))).toEqual([String((second as any).Id)]);
  });
});

test('bulk Update keeps company checks and file snapshots', async () => {
  await withLibraryScope(async companyId => {
    await withDocumentOwnerAuth(async () => {
      const tag = await Tag.Create({ Name: uid('tag-bulk') } as any, ['Id'] as any);
      await Tag.Update({ And: [['Id', '=', (tag as any).Id]] } as any, { Name: uid('tag-bulk-renamed') } as any);
      await Tag.UpdateById(String((tag as any).Id), { Name: uid('tag-bulk-byid') } as any);
      const created = await Document.Create({ Name: uid('doc-bulk'), Tags: [{ Id: (tag as any).Id }] } as any, ['Id'] as any);
      const id = String((created as any).Id);
      const contentId = await createLibraryFileContent(companyId);
      await bindDocumentFile(id, contentId);
      await Document.Update({ And: [['Id', '=', id]] } as any, { Name: uid('doc-bulk-renamed') } as any);
      const live = await Document.Search({ And: [['Id', '=', id]] }, { fields: ['Id', 'Name', 'FileContentId'], limit: 1 });
      expect(String(live[0]?.FileContentId || '')).toBe(contentId);
    });
  });
});

test('Restore tolerates an unreadable tag snapshot', async () => {
  await withLibraryScope(async () => {
    const created = await Document.Create({ Name: uid('doc-bad-snap') } as any, ['Id'] as any);
    const id = String((created as any).Id);
    expect(await Document.DeleteById(id)).toBe(1);
    await Document.UpdateById(id, { TagSnapshot: '{bad' } as any, undefined, { withDeleted: true });
    expect(await Document.RestoreById(id)).toBe(1);
    const live = await Document.Search({ And: [['Id', '=', id]] }, { fields: ['Id'], limit: 1 });
    expect(String(live[0]?.Id)).toBe(id);
  });
});

test('bulk Update snapshots FileContentId after the condition field changes', async () => {
  await withLibraryScope(async companyId => {
    await withDocumentOwnerAuth(async () => {
      const oldName = uid('doc-cond');
      const created = await Document.Create({ Name: oldName } as any, ['Id'] as any);
      const id = String((created as any).Id);
      const contentId = await createLibraryFileContent(companyId);
      const bindingId = await bindDocumentFile(id, contentId);
      await Document.UpdateById(id, { FileContentId: contentId } as any);
      await Document.AttachmentUnbind({
        AttachmentBindingId: bindingId,
        MutationId: newLibraryMutationId(),
        Reason: 'clear',
      });
      await Document.Update({ And: [['Name', '=', oldName]] } as any, { Name: uid('doc-cond-renamed') } as any);
      const live = await Document.Search({ And: [['Id', '=', id]] }, { fields: ['Id', 'FileContentId'], limit: 1 });
      expect(String(live[0]?.FileContentId || '')).toBe('');
    });
  });
});

test('Restore retries file and tags when TagSnapshot is still set', async () => {
  await withLibraryScope(async () => {
    const first = await Tag.Create({ Name: uid('tag-retry') } as any, ['Id'] as any);
    const second = await Tag.Create({ Name: uid('tag-retry-other') } as any, ['Id'] as any);
    const created = await Document.Create(
      { Name: uid('doc-retry'), Tags: [{ Id: (first as any).Id }] } as any,
      ['Id'] as any,
    );
    const id = String((created as any).Id);
    expect(await Document.DeleteById(id)).toBe(1);
    expect(await Document.RestoreById(id)).toBe(1);
    await Document.UpdateById(id, { Tags: [], TagSnapshot: JSON.stringify([String((first as any).Id)]) } as any);
    expect(await Document.RestoreById(id)).toBe(0);
    const joins = await DocumentTag.Search({ And: [['DocumentId', '=', id]] }, { fields: ['TagId'] });
    expect(joins.map(row => normalizeRefId(row.TagId))).toEqual([String((first as any).Id)]);
    const live = await Document.Search({ And: [['Id', '=', id]] }, { fields: ['Id', 'TagSnapshot'], limit: 1 });
    expect(String(live[0]?.TagSnapshot || '')).toBe('');
    await Document.UpdateById(id, { Tags: [{ Id: (second as any).Id }], TagSnapshot: JSON.stringify([String((first as any).Id)]) } as any);
    expect(await Document.RestoreById(id)).toBe(0);
    const kept = await DocumentTag.Search({ And: [['DocumentId', '=', id]] }, { fields: ['TagId'] });
    expect(kept.map(row => normalizeRefId(row.TagId))).toEqual([String((second as any).Id)]);
    await Document.UpdateById(id, { Tags: [], TagSnapshot: JSON.stringify([String((first as any).Id)]) } as any);
    expect(await Document.Restore({ And: [['Id', '=', id]] } as any)).toBe(0);
    const recovered = await DocumentTag.Search({ And: [['DocumentId', '=', id]] }, { fields: ['TagId'] });
    expect(recovered.map(row => normalizeRefId(row.TagId))).toEqual([String((first as any).Id)]);
    const cleared = await Document.Search({ And: [['Id', '=', id]] }, { fields: ['Id', 'TagSnapshot'], limit: 1 });
    expect(String(cleared[0]?.TagSnapshot || '')).toBe('');
  });
});

test('Restore retry keeps a newer tag set and does not rebind a cleared file', async () => {
  await withLibraryScope(async companyId => {
    await withDocumentOwnerAuth(async () => {
      const first = await Tag.Create({ Name: uid('tag-retry-file') } as any, ['Id'] as any);
      const second = await Tag.Create({ Name: uid('tag-retry-file-other') } as any, ['Id'] as any);
      const created = await Document.Create(
        { Name: uid('doc-retry-file'), Tags: [{ Id: (first as any).Id }] } as any,
        ['Id'] as any,
      );
      const id = String((created as any).Id);
      const contentId = await createLibraryFileContent(companyId);
      await bindDocumentFile(id, contentId);
      expect(await Document.DeleteById(id)).toBe(1);
      expect(await Document.RestoreById(id)).toBe(1);
      const liveBinding = await AttachmentBinding.Search(
        {
          And: [
            ['OwnerModel', '=', 'document.Document'],
            ['OwnerRecordId', '=', id],
            ['FieldName', '=', 'File'],
            ['Status', '=', 'active'],
          ],
        },
        { fields: ['Id'], limit: 1 },
      );
      await Document.AttachmentUnbind({
        AttachmentBindingId: String(liveBinding[0]?.Id || ''),
        MutationId: newLibraryMutationId(),
        Reason: 'clear',
      });
      await Document.UpdateById(id, {
        Tags: [{ Id: (second as any).Id }],
        TagSnapshot: JSON.stringify([String((first as any).Id)]),
        FileContentId: contentId,
      } as any);
      expect(await Document.RestoreById(id)).toBe(0);
      const rebound = await AttachmentBinding.Search(
        {
          And: [
            ['OwnerModel', '=', 'document.Document'],
            ['OwnerRecordId', '=', id],
            ['FieldName', '=', 'File'],
            ['Status', '=', 'active'],
          ],
        },
        { fields: ['Id'], limit: 1 },
      );
      expect(rebound).toEqual([]);
    });
  });
});

test('Restore skips a file whose content company no longer matches', async () => {
  await withLibraryScope(async companyId => {
    await withDocumentOwnerAuth(async () => {
      const Company = dial('base.Company') as any;
      const current = await Company.Search({ And: [['Id', '=', companyId]] }, { fields: ['Id', 'CurrencyId', 'Timezone'], limit: 1 });
      const extras = await Company.Search({ And: [['Id', '!=', companyId], ['IsActive', '=', true]] }, { fields: ['Id'], limit: 1 });
      let otherId = String(extras[0]?.Id || '').trim();
      if (!otherId) {
        const createdCompany = await Company.Create(
          {
            Name: uid('lib-co-file'),
            Code: uid('F').slice(0, 8).toUpperCase(),
            Timezone: String(current[0]?.Timezone || 'UTC'),
            CurrencyId: current[0]?.CurrencyId,
            IsActive: true,
          } as any,
          ['Id'] as any,
        );
        otherId = String((createdCompany as any)?.Id || '').trim();
      }
      const created = await Document.Create({ Name: uid('doc-file-co') } as any, ['Id'] as any);
      const id = String((created as any).Id);
      const contentId = await createLibraryFileContent(companyId);
      await bindDocumentFile(id, contentId);
      await Document.UpdateById(id, { FileContentId: contentId } as any);
      expect(await Document.DeleteById(id)).toBe(1);
      await withContext(
        { activeCompanyId: companyId, enabledCompanyIds: [companyId, otherId] } as any,
        async () => {
          await Document.UpdateById(id, { CompanyId: otherId } as any, undefined, { withDeleted: true });
          expect(await Document.RestoreById(id)).toBe(1);
        },
      );
      const rebound = await AttachmentBinding.Search(
        {
          And: [
            ['OwnerModel', '=', 'document.Document'],
            ['OwnerRecordId', '=', id],
            ['FieldName', '=', 'File'],
            ['Status', '=', 'active'],
          ],
        },
        { fields: ['Id'], limit: 1 },
      );
      expect(rebound).toEqual([]);
    });
  });
});

test('tag company change is rejected while a deleted document still snapshots it', async () => {
  await withLibraryScope(async companyId => {
    const Company = dial('base.Company') as any;
    const current = await Company.Search({ And: [['Id', '=', companyId]] }, { fields: ['Id', 'CurrencyId', 'Timezone'], limit: 1 });
    const extras = await Company.Search({ And: [['Id', '!=', companyId], ['IsActive', '=', true]] }, { fields: ['Id'], limit: 1 });
    let otherId = String(extras[0]?.Id || '').trim();
    if (!otherId) {
      const createdCompany = await Company.Create(
        {
          Name: uid('lib-co-snap'),
          Code: uid('S').slice(0, 8).toUpperCase(),
          Timezone: String(current[0]?.Timezone || 'UTC'),
          CurrencyId: current[0]?.CurrencyId,
          IsActive: true,
        } as any,
        ['Id'] as any,
      );
      otherId = String((createdCompany as any)?.Id || '').trim();
    }
    const tag = await Tag.Create({ Name: uid('tag-snap-move') } as any, ['Id'] as any);
    const created = await Document.Create({ Name: uid('doc-snap-move'), Tags: [{ Id: (tag as any).Id }] } as any, ['Id'] as any);
    expect(await Document.DeleteById(String((created as any).Id))).toBe(1);
    await withContext(
      { activeCompanyId: companyId, enabledCompanyIds: [companyId, otherId] } as any,
      async () => {
        let tagMessage = '';
        try {
          await Tag.UpdateById(String((tag as any).Id), { CompanyId: otherId } as any);
        } catch (err) {
          tagMessage = String((err as Error)?.message || err);
        }
        expect(tagMessage.includes('same company')).toBe(true);
      },
    );
  });
});

test('tag company change is rejected while a live document still snapshots it', async () => {
  await withLibraryScope(async companyId => {
    const Company = dial('base.Company') as any;
    const current = await Company.Search({ And: [['Id', '=', companyId]] }, { fields: ['Id', 'CurrencyId', 'Timezone'], limit: 1 });
    const extras = await Company.Search({ And: [['Id', '!=', companyId], ['IsActive', '=', true]] }, { fields: ['Id'], limit: 1 });
    let otherId = String(extras[0]?.Id || '').trim();
    if (!otherId) {
      const createdCompany = await Company.Create(
        {
          Name: uid('lib-co-live-snap'),
          Code: uid('L').slice(0, 8).toUpperCase(),
          Timezone: String(current[0]?.Timezone || 'UTC'),
          CurrencyId: current[0]?.CurrencyId,
          IsActive: true,
        } as any,
        ['Id'] as any,
      );
      otherId = String((createdCompany as any)?.Id || '').trim();
    }
    const tag = await Tag.Create({ Name: uid('tag-live-snap') } as any, ['Id'] as any);
    const created = await Document.Create({ Name: uid('doc-live-snap') } as any, ['Id'] as any);
    await Document.UpdateById(String((created as any).Id), { TagSnapshot: JSON.stringify([String((tag as any).Id)]) } as any);
    await withContext(
      { activeCompanyId: companyId, enabledCompanyIds: [companyId, otherId] } as any,
      async () => {
        let tagMessage = '';
        try {
          await Tag.UpdateById(String((tag as any).Id), { CompanyId: otherId } as any);
        } catch (err) {
          tagMessage = String((err as Error)?.message || err);
        }
        expect(tagMessage.includes('same company')).toBe(true);
      },
    );
  });
});

test('folder company change is rejected while children documents or parent remain', async () => {
  await withLibraryScope(async companyId => {
    const Company = dial('base.Company') as any;
    const current = await Company.Search({ And: [['Id', '=', companyId]] }, { fields: ['Id', 'CurrencyId', 'Timezone'], limit: 1 });
    const extras = await Company.Search({ And: [['Id', '!=', companyId], ['IsActive', '=', true]] }, { fields: ['Id'], limit: 1 });
    let otherId = String(extras[0]?.Id || '').trim();
    if (!otherId) {
      const createdCompany = await Company.Create(
        {
          Name: uid('lib-co-folder'),
          Code: uid('D').slice(0, 8).toUpperCase(),
          Timezone: String(current[0]?.Timezone || 'UTC'),
          CurrencyId: current[0]?.CurrencyId,
          IsActive: true,
        } as any,
        ['Id'] as any,
      );
      otherId = String((createdCompany as any)?.Id || '').trim();
    }
    const parent = await Folder.Create({ Name: uid('folder-co-parent') } as any, ['Id'] as any);
    const child = await Folder.Create({ Name: uid('folder-co-child'), ParentId: (parent as any).Id } as any, ['Id'] as any);
    const leaf = await Folder.Create({ Name: uid('folder-co-leaf') } as any, ['Id'] as any);
    await Document.Create({ Name: uid('doc-co-folder'), FolderId: (leaf as any).Id } as any);
    const empty = await Folder.Create({ Name: uid('folder-co-empty') } as any, ['Id'] as any);
    await Folder.Update({ And: [['Id', '=', (empty as any).Id]] } as any, { Name: uid('folder-co-empty-renamed') } as any);
    await withContext(
      { activeCompanyId: companyId, enabledCompanyIds: [companyId, otherId] } as any,
      async () => {
        await expectDocumentError(
          () => Folder.UpdateById(String((parent as any).Id), { CompanyId: otherId } as any),
          DocumentErrCode.FAILED_PRECONDITION,
        );
        await expectDocumentError(
          () => Folder.Update({ And: [['Id', '=', (leaf as any).Id]] } as any, { CompanyId: otherId } as any),
          DocumentErrCode.FAILED_PRECONDITION,
        );
        await expectDocumentError(
          () => Folder.UpdateById(String((child as any).Id), { CompanyId: otherId } as any),
          DocumentErrCode.INVALID_ARGUMENT,
        );
        await Folder.UpdateById(String((empty as any).Id), { CompanyId: otherId } as any);
        const moved = await Folder.Search({ And: [['Id', '=', (empty as any).Id]] }, { fields: ['Id', 'CompanyId'], limit: 1 });
        expect(String(moved[0]?.CompanyId || '')).toBe(otherId);
        const childMove = await Folder.Create({ Name: uid('folder-co-reparent'), ParentId: (parent as any).Id } as any, ['Id'] as any);
        await Folder.UpdateById(String((childMove as any).Id), { CompanyId: otherId, ParentId: null } as any);
        const reparented = await Folder.Search(
          { And: [['Id', '=', (childMove as any).Id]] },
          { fields: ['Id', 'CompanyId', 'ParentId'], limit: 1 },
        );
        expect(String(reparented[0]?.CompanyId || '')).toBe(otherId);
        expect(normalizeRefId(reparented[0]?.ParentId)).toBeNull();
        const deletedFolder = await Folder.Create({ Name: uid('folder-co-deleted') } as any, ['Id'] as any);
        const deletedDoc = await Document.Create(
          { Name: uid('doc-co-deleted'), FolderId: (deletedFolder as any).Id } as any,
          ['Id'] as any,
        );
        expect(await Document.DeleteById(String((deletedDoc as any).Id))).toBe(1);
        await expectDocumentError(
          () => Folder.UpdateById(String((deletedFolder as any).Id), { CompanyId: otherId } as any),
          DocumentErrCode.FAILED_PRECONDITION,
        );
      },
    );
  });
});

test('DeleteById leaves a live document unchanged when the row is missing', async () => {
  await withLibraryScope(async () => {
    expect(await Document.DeleteById('missing-document')).toBe(0);
  });
});

test('Folder ParentPath and child_of follow the parentField tree', async () => {
  await withLibraryScope(async () => {
    const parent = await Folder.Create({ Name: uid('folder-path-parent') } as any, ['Id', 'ParentPath']);
    const parentId = String(parent.Id);
    expect(String(parent.ParentPath || '')).toBe(`${parentId}/`);
    const child = await Folder.Create(
      { Name: uid('folder-path-child'), ParentId: parentId } as any,
      ['Id', 'ParentPath'],
    );
    const childId = String(child.Id);
    expect(String(child.ParentPath || '')).toBe(`${parentId}/${childId}/`);
    const descendants = await Folder.Search({ And: [['Id', 'child_of', parentId]] } as any, { fields: ['Id'] });
    expect(descendants.map(row => String(row.Id || '')).sort()).toEqual([parentId, childId].sort());

    const other = await Folder.Create({ Name: uid('folder-path-other') } as any, ['Id'] as any);
    const otherId = String((other as any).Id);
    await Folder.UpdateById(parentId, { ParentId: otherId } as any);
    const moved = await Folder.Search({ And: [['Id', 'in', [parentId, childId]]] } as any, {
      fields: ['Id', 'ParentPath'],
    });
    const paths = new Map(moved.map(row => [String(row.Id || ''), String(row.ParentPath || '')]));
    expect(paths.get(parentId)).toBe(`${otherId}/${parentId}/`);
    expect(paths.get(childId)).toBe(`${otherId}/${parentId}/${childId}/`);
    await expectDocumentError(() => Folder.UpdateById(otherId, { ParentId: childId } as any), 'validation_failed');
  });
});

test('Folder Delete refuses trashed children or documents', async () => {
  await withLibraryScope(async () => {
    const parent = await Folder.Create({ Name: uid('folder-trash-parent') } as any, ['Id'] as any);
    const child = await Folder.Create(
      { Name: uid('folder-trash-child'), ParentId: (parent as any).Id } as any,
      ['Id'] as any,
    );
    expect(await Folder.DeleteById(String((child as any).Id))).toBe(1);
    await expectDocumentError(
      () => Folder.DeleteById(String((parent as any).Id)),
      DocumentErrCode.FAILED_PRECONDITION,
    );

    const leaf = await Folder.Create({ Name: uid('folder-trash-leaf') } as any, ['Id'] as any);
    const document = await Document.Create({ Name: uid('doc-trash-leaf'), FolderId: (leaf as any).Id } as any, [
      'Id',
    ] as any);
    expect(await Document.DeleteById(String((document as any).Id))).toBe(1);
    await expectDocumentError(
      () => Folder.DeleteById(String((leaf as any).Id)),
      DocumentErrCode.FAILED_PRECONDITION,
    );
  });
});

async function execSql(sql: string, params: unknown[]): Promise<void> {
  const db = (globalThis as any).$choysum?.db;
  if (typeof db?.execute !== 'function') throw new Error('library tests need $choysum.db.execute');
  await db.execute(sql, JSON.stringify(params));
}

test('Document Restore refuses a missing original folder', async () => {
  await withLibraryScope(async () => {
    const folder = await Folder.Create({ Name: uid('folder-restore-missing') } as any, ['Id'] as any);
    const folderId = String((folder as any).Id);
    const document = await Document.Create({ Name: uid('doc-restore-missing'), FolderId: folderId } as any, [
      'Id',
    ] as any);
    const documentId = String((document as any).Id);
    expect(await Document.DeleteById(documentId)).toBe(1);
    await execSql('UPDATE document_document SET folder_id = NULL WHERE id = ?', [documentId]);
    expect(await Folder.DeleteById(folderId)).toBe(1);
    await execSql('UPDATE document_document SET folder_id = ? WHERE id = ?', [folderId, documentId]);
    await expectDocumentError(() => Document.RestoreById(documentId), DocumentErrCode.FAILED_PRECONDITION);
    const live = await Document.Search({ And: [['Id', '=', documentId]] }, { fields: ['Id'], limit: 1 });
    expect(live).toEqual([]);
  });
});

test('Folder Restore refuses a missing parent and succeeds for a live parent', async () => {
  await withLibraryScope(async () => {
    const parent = await Folder.Create({ Name: uid('folder-restore-parent') } as any, ['Id'] as any);
    const parentId = String((parent as any).Id);
    const child = await Folder.Create({ Name: uid('folder-restore-child'), ParentId: parentId } as any, ['Id'] as any);
    const childId = String((child as any).Id);
    expect(await Folder.DeleteById(childId)).toBe(1);
    expect(await Folder.RestoreById(childId)).toBe(1);
    expect(await Folder.DeleteById(childId)).toBe(1);
    await execSql('UPDATE document_folder SET parent_id = NULL WHERE id = ?', [childId]);
    expect(await Folder.DeleteById(parentId)).toBe(1);
    await execSql('UPDATE document_folder SET parent_id = ? WHERE id = ?', [parentId, childId]);
    await expectDocumentError(() => Folder.RestoreById(childId), DocumentErrCode.INVALID_ARGUMENT);
  });
});

test('library Search forUpdate returns locked folder and company rows', async () => {
  await withLibraryScope(async companyId => {
    const folder = await Folder.Create({ Name: uid('folder-for-update') } as any, ['Id'] as any);
    const lockedFolders = await Folder.Search(
      { And: [['Id', '=', (folder as any).Id]] } as any,
      { fields: ['Id'], forUpdate: true, limit: 1 },
    );
    expect(String(lockedFolders[0]?.Id || '')).toBe(String((folder as any).Id));
    const Company = dial('base.Company') as any;
    const lockedCompanies = await Company.Search(
      { And: [['Id', '=', companyId]] },
      { fields: ['Id'], forUpdate: true, limit: 1 },
    );
    expect(String(lockedCompanies[0]?.Id || '')).toBe(companyId);
  });
});

test('backfillFolderParentPaths rewrites empty stored paths', async () => {
  await withLibraryScope(async () => {
    const parent = await Folder.Create({ Name: uid('folder-backfill-parent') } as any, ['Id'] as any);
    const parentId = String((parent as any).Id);
    const child = await Folder.Create(
      { Name: uid('folder-backfill-child'), ParentId: parentId } as any,
      ['Id'] as any,
    );
    const childId = String((child as any).Id);
    const db = (globalThis as any).$choysum?.db;
    await db.execute('UPDATE document_folder SET parent_path = ? WHERE id = ?', JSON.stringify(['', parentId]));
    await db.execute('UPDATE document_folder SET parent_path = ? WHERE id = ?', JSON.stringify(['', childId]));
    await backfillFolderParentPaths();
    const rows = await Folder.Search({ And: [['Id', 'in', [parentId, childId]]] } as any, {
      fields: ['Id', 'ParentPath'],
    });
    const byId = new Map(rows.map(row => [String(row.Id || ''), String(row.ParentPath || '')]));
    expect(byId.get(parentId)).toBe(`${parentId}/`);
    expect(byId.get(childId)).toBe(`${parentId}/${childId}/`);
  });
});

test('Folder Update reparents a subtree and Folder Restore rewrites paths', async () => {
  await withLibraryScope(async () => {
    const root = await Folder.Create({ Name: uid('folder-bulk-root') } as any, ['Id'] as any);
    const parent = await Folder.Create({ Name: uid('folder-bulk-parent') } as any, ['Id'] as any);
    const parentId = String((parent as any).Id);
    const child = await Folder.Create({ Name: uid('folder-bulk-child'), ParentId: parentId } as any, ['Id'] as any);
    const childId = String((child as any).Id);
    await Folder.Update({ And: [['Id', '=', parentId]] } as any, { ParentId: (root as any).Id } as any);
    const moved = await Folder.Search({ And: [['Id', 'in', [parentId, childId]]] } as any, {
      fields: ['Id', 'ParentPath'],
    });
    const paths = new Map(moved.map(row => [String(row.Id || ''), String(row.ParentPath || '')]));
    const rootId = String((root as any).Id);
    expect(paths.get(parentId)).toBe(`${rootId}/${parentId}/`);
    expect(paths.get(childId)).toBe(`${rootId}/${parentId}/${childId}/`);

    expect(await Folder.DeleteById(childId)).toBe(1);
    expect(await Folder.Restore({ And: [['Id', '=', childId]] } as any)).toBe(1);
    expect(await Folder.Restore({ And: [['Id', '=', 'missing-folder']] } as any)).toBe(0);
    const restored = await Folder.Search({ And: [['Id', '=', childId]] }, { fields: ['Id', 'ParentPath'], limit: 1 });
    expect(String(restored[0]?.ParentPath || '')).toBe(`${rootId}/${parentId}/${childId}/`);
  });
});

test('Folder Restore refuses a same-company mismatch and a stored parent cycle', async () => {
  await withLibraryScope(async companyId => {
    const Company = dial('base.Company') as any;
    const current = await Company.Search({ And: [['Id', '=', companyId]] }, { fields: ['Id', 'CurrencyId', 'Timezone'], limit: 1 });
    const extras = await Company.Search({ And: [['Id', '!=', companyId], ['IsActive', '=', true]] }, { fields: ['Id'], limit: 1 });
    let otherId = String(extras[0]?.Id || '').trim();
    if (!otherId) {
      const createdCompany = await Company.Create(
        {
          Name: uid('lib-co-restore'),
          Code: uid('R').slice(0, 8).toUpperCase(),
          Timezone: String(current[0]?.Timezone || 'UTC'),
          CurrencyId: current[0]?.CurrencyId,
          IsActive: true,
        } as any,
        ['Id'] as any,
      );
      otherId = String((createdCompany as any)?.Id || '').trim();
    }

    const parent = await Folder.Create({ Name: uid('folder-cycle-parent') } as any, ['Id'] as any);
    const parentId = String((parent as any).Id);
    const child = await Folder.Create({ Name: uid('folder-cycle-child'), ParentId: parentId } as any, ['Id'] as any);
    const childId = String((child as any).Id);
    expect(await Folder.DeleteById(childId)).toBe(1);
    await execSql('UPDATE document_folder SET parent_id = ? WHERE id = ?', [childId, parentId]);
    await expectDocumentError(() => Folder.RestoreById(childId), DocumentErrCode.INVALID_ARGUMENT);

    const loopA = await Folder.Create({ Name: uid('folder-loop-a') } as any, ['Id'] as any);
    const loopAId = String((loopA as any).Id);
    const loopB = await Folder.Create({ Name: uid('folder-loop-b'), ParentId: loopAId } as any, ['Id'] as any);
    const loopBId = String((loopB as any).Id);
    const loopC = await Folder.Create({ Name: uid('folder-loop-c'), ParentId: loopAId } as any, ['Id'] as any);
    const loopCId = String((loopC as any).Id);
    expect(await Folder.DeleteById(loopCId)).toBe(1);
    await execSql('UPDATE document_folder SET parent_id = ? WHERE id = ?', [loopBId, loopAId]);
    await expectDocumentError(() => Folder.RestoreById(loopCId), DocumentErrCode.INVALID_ARGUMENT);

    const leaf = await Folder.Create({ Name: uid('folder-restore-co') } as any, ['Id'] as any);
    const leafId = String((leaf as any).Id);
    expect(await Folder.DeleteById(leafId)).toBe(1);
    await withContext(
      { activeCompanyId: otherId, enabledCompanyIds: [companyId, otherId] } as any,
      async () => {
        const foreign = await Folder.Create({ Name: uid('folder-foreign-parent') } as any, ['Id'] as any);
        await execSql('UPDATE document_folder SET parent_id = ? WHERE id = ?', [String((foreign as any).Id), leafId]);
      },
    );
    await withContext(
      { activeCompanyId: companyId, enabledCompanyIds: [companyId, otherId] } as any,
      async () => {
        await expectDocumentError(() => Folder.RestoreById(leafId), DocumentErrCode.INVALID_ARGUMENT);
      },
    );

    const ancestor = await Folder.Create({ Name: uid('folder-restore-ancestor') } as any, ['Id'] as any);
    const ancestorId = String((ancestor as any).Id);
    const nested = await Folder.Create(
      { Name: uid('folder-restore-nested'), ParentId: ancestorId } as any,
      ['Id'] as any,
    );
    const nestedId = String((nested as any).Id);
    expect(await Folder.DeleteById(nestedId)).toBe(1);
    await withContext(
      { activeCompanyId: otherId, enabledCompanyIds: [companyId, otherId] } as any,
      async () => {
        const foreignRoot = await Folder.Create({ Name: uid('folder-foreign-root') } as any, ['Id'] as any);
        await execSql('UPDATE document_folder SET parent_id = ? WHERE id = ?', [
          String((foreignRoot as any).Id),
          ancestorId,
        ]);
      },
    );
    await expectDocumentError(() => Folder.RestoreById(nestedId), DocumentErrCode.INVALID_ARGUMENT);
  });
});

test('backfillFolderParentPaths keeps trashed children under trashed parents', async () => {
  await withLibraryScope(async () => {
    const parent = await Folder.Create({ Name: uid('folder-trash-backfill-parent') } as any, ['Id'] as any);
    const parentId = String((parent as any).Id);
    const child = await Folder.Create(
      { Name: uid('folder-trash-backfill-child'), ParentId: parentId } as any,
      ['Id'] as any,
    );
    const childId = String((child as any).Id);
    expect(await Folder.DeleteById(childId)).toBe(1);
    const db = (globalThis as any).$choysum?.db;
    await db.execute(
      'UPDATE document_folder SET deleted_at = CURRENT_TIMESTAMP, parent_path = ? WHERE id = ?',
      JSON.stringify(['', parentId]),
    );
    await db.execute('UPDATE document_folder SET parent_path = ? WHERE id = ?', JSON.stringify(['', childId]));
    await backfillFolderParentPaths();
    const rows = await Folder.Search({ And: [['Id', 'in', [parentId, childId]]] } as any, {
      fields: ['Id', 'ParentPath'],
      withDeleted: true,
    });
    const byId = new Map(rows.map(row => [String(row.Id || ''), String(row.ParentPath || '')]));
    expect(byId.get(parentId)).toBe(`${parentId}/`);
    expect(byId.get(childId)).toBe(`${parentId}/${childId}/`);
    await DocumentFolderParentPathHooks.backfillFolderParentPath();
  });
});

test('Document FolderId updates lock and validate the target folder', async () => {
  await withLibraryScope(async companyId => {
    const folder = await Folder.Create({ Name: uid('folder-doc-move') } as any, ['Id'] as any);
    const folderId = String((folder as any).Id);
    const other = await Folder.Create({ Name: uid('folder-doc-other') } as any, ['Id'] as any);
    const created = await Document.Create({ Name: uid('doc-folder-move') } as any, ['Id'] as any);
    const id = String((created as any).Id);
    await Document.UpdateById(id, { FolderId: folderId } as any);
    await Document.Update({ And: [['Id', '=', id]] } as any, { FolderId: (other as any).Id } as any);
    await Document.UpdateById(id, { FolderId: null } as any);
    await expectDocumentError(
      () => Document.UpdateById(id, { FolderId: 'missing-folder' } as any),
      DocumentErrCode.FAILED_PRECONDITION,
    );

    const Company = dial('base.Company') as any;
    const current = await Company.Search({ And: [['Id', '=', companyId]] }, { fields: ['Id', 'CurrencyId', 'Timezone'], limit: 1 });
    const extras = await Company.Search({ And: [['Id', '!=', companyId], ['IsActive', '=', true]] }, { fields: ['Id'], limit: 1 });
    let otherCompanyId = String(extras[0]?.Id || '').trim();
    if (!otherCompanyId) {
      const createdCompany = await Company.Create(
        {
          Name: uid('lib-co-doc-folder'),
          Code: uid('F').slice(0, 8).toUpperCase(),
          Timezone: String(current[0]?.Timezone || 'UTC'),
          CurrencyId: current[0]?.CurrencyId,
          IsActive: true,
        } as any,
        ['Id'] as any,
      );
      otherCompanyId = String((createdCompany as any)?.Id || '').trim();
    }
    let foreignFolderId = '';
    await withContext(
      { activeCompanyId: otherCompanyId, enabledCompanyIds: [companyId, otherCompanyId] } as any,
      async () => {
        const foreign = await Folder.Create({ Name: uid('folder-foreign-doc') } as any, ['Id'] as any);
        foreignFolderId = String((foreign as any).Id);
      },
    );
    const second = await Document.Create({ Name: uid('doc-folder-bulk') } as any, ['Id'] as any);
    await withContext(
      { activeCompanyId: companyId, enabledCompanyIds: [companyId, otherCompanyId] } as any,
      async () => {
        await expectDocumentError(
          () => Document.UpdateById(id, { FolderId: foreignFolderId } as any),
          DocumentErrCode.INVALID_ARGUMENT,
        );
        await expectDocumentError(
          () =>
            Document.Update({ And: [['Id', 'in', [id, String((second as any).Id)]]] } as any, {
              FolderId: foreignFolderId,
            } as any),
          DocumentErrCode.INVALID_ARGUMENT,
        );
      },
    );
  });
});

test('Document Delete accepts soft-delete options and ignores missing rows', async () => {
  await withLibraryScope(async () => {
    expect(await Document.Delete({ And: [['Id', '=', 'missing-document']] } as any)).toBe(0);
    const created = await Document.Create({ Name: uid('doc-delete-opts') } as any, ['Id'] as any);
    const id = String((created as any).Id);
    expect(await Document.Delete({ And: [['Id', '=', id]] } as any, { withDeleted: true })).toBe(1);
    expect(await Document.Restore({ And: [['Id', '=', 'missing-document']] } as any)).toBe(0);

    const tag = await Tag.Create({ Name: uid('tag-delete-again') } as any, ['Id'] as any);
    const tagged = await Document.Create(
      { Name: uid('doc-delete-again'), Tags: [{ Id: (tag as any).Id }] } as any,
      ['Id'] as any,
    );
    const taggedId = String((tagged as any).Id);
    expect(await Document.Delete({ And: [['Id', '=', taggedId]] } as any)).toBe(1);
    const firstSnapshot = await Document.Search(
      { And: [['Id', '=', taggedId]] },
      { fields: ['Id', 'TagSnapshot'], limit: 1, onlyDeleted: true },
    );
    expect(String(firstSnapshot[0]?.TagSnapshot || '')).toBe(JSON.stringify([String((tag as any).Id)]));
    await Document.Delete({ And: [['Id', '=', taggedId]] } as any, { withDeleted: true });
    const keptSnapshot = await Document.Search(
      { And: [['Id', '=', taggedId]] },
      { fields: ['Id', 'TagSnapshot'], limit: 1, onlyDeleted: true },
    );
    expect(String(keptSnapshot[0]?.TagSnapshot || '')).toBe(JSON.stringify([String((tag as any).Id)]));
    expect(await Document.Restore({ And: [['Id', '=', taggedId]] } as any)).toBe(1);
    const restoredTags = await DocumentTag.Search({ And: [['DocumentId', '=', taggedId]] }, { fields: ['TagId'] });
    expect(restoredTags.map(row => normalizeRefId(row.TagId))).toEqual([String((tag as any).Id)]);
  });
});

test('library lock helpers cover stored refs, child ids, and dialect placeholders', async () => {
  await withLibraryScope(async () => {
    const parent = await Folder.Create({ Name: uid('folder-lock-parent') } as any, ['Id'] as any);
    const parentId = String((parent as any).Id);
    const child = await Folder.Create({ Name: uid('folder-lock-child'), ParentId: parentId } as any, ['Id'] as any);
    const childId = String((child as any).Id);
    expect(await loadFolderChildIds([parentId, parentId, ''])).toEqual([childId]);
    expect(await loadFolderChildIds([])).toEqual([]);
    const refs = await loadStoredRefs('document_folder', 'parent_id', [childId, '', childId]);
    expect(refs.get(childId)).toBe(parentId);
    expect((await loadStoredRefs('document_folder', 'parent_id', [])).size).toBe(0);
    await writeFolderParentPath('', `${parentId}/`);
    await writeFolderParentPath(childId, `${parentId}/${childId}/`);
    expect(await lockLibraryRows(Folder as any, [], { withDeleted: true })).toEqual([]);

    let invalid = false;
    try {
      await loadStoredRefs('document_folder;drop', 'parent_id', [childId]);
    } catch (err) {
      invalid = String((err as Error).message || err).includes('invalid SQL identifier');
    }
    expect(invalid).toBe(true);

    const db = (globalThis as any).$choysum.db;
    const previous = {
      dialectName: db.dialectName,
      query: db.query,
      execute: db.execute,
    };
    try {
      db.dialectName = 'postgres';
      const seen: string[] = [];
      db.query = async (sql: string) => {
        seen.push(sql);
        return JSON.stringify([{ ID: childId, PARENT_ID: parentId }]);
      };
      db.execute = async (sql: string, params: string) => {
        seen.push(sql);
        expect(JSON.parse(params)).toEqual([`${parentId}/${childId}/`, childId]);
      };
      const mocked = await loadStoredRefs('document_folder', 'parent_id', [childId]);
      expect(mocked.get(childId)).toBe(parentId);
      db.query = async () => [{ ID: childId }];
      expect((await loadStoredRefs('document_folder', 'parent_id', [childId])).get(childId)).toBe('');
      await writeFolderParentPath(childId, `${parentId}/${childId}/`);
      expect(seen.some(sql => sql.includes('$1'))).toBe(true);

      db.query = async () => ({ not: 'rows' });
      expect((await loadStoredRefs('document_folder', 'parent_id', [childId])).size).toBe(0);
      db.query = undefined;
      let missingQuery = false;
      try {
        await loadStoredRefs('document_folder', 'parent_id', [childId]);
      } catch (err) {
        missingQuery = String((err as Error).message || err).includes('$choysum.db.query');
      }
      expect(missingQuery).toBe(true);
      missingQuery = false;
      try {
        await loadFolderChildIds([parentId]);
      } catch (err) {
        missingQuery = String((err as Error).message || err).includes('$choysum.db.query');
      }
      expect(missingQuery).toBe(true);
      db.execute = undefined;
      let missingExecute = false;
      try {
        await writeFolderParentPath(childId, `${parentId}/${childId}/`);
      } catch (err) {
        missingExecute = String((err as Error).message || err).includes('$choysum.db.execute');
      }
      expect(missingExecute).toBe(true);
    } finally {
      db.dialectName = previous.dialectName;
      db.query = previous.query;
      db.execute = previous.execute;
    }
  });
});

test('tag company change ignores deleted documents with unreadable snapshots', async () => {
  await withLibraryScope(async companyId => {
    const Company = dial('base.Company') as any;
    const current = await Company.Search({ And: [['Id', '=', companyId]] }, { fields: ['Id', 'CurrencyId', 'Timezone'], limit: 1 });
    const extras = await Company.Search({ And: [['Id', '!=', companyId], ['IsActive', '=', true]] }, { fields: ['Id'], limit: 1 });
    let otherId = String(extras[0]?.Id || '').trim();
    if (!otherId) {
      const createdCompany = await Company.Create(
        {
          Name: uid('lib-co-bad'),
          Code: uid('B').slice(0, 8).toUpperCase(),
          Timezone: String(current[0]?.Timezone || 'UTC'),
          CurrencyId: current[0]?.CurrencyId,
          IsActive: true,
        } as any,
        ['Id'] as any,
      );
      otherId = String((createdCompany as any)?.Id || '').trim();
    }
    const tag = await Tag.Create({ Name: uid('tag-free-move') } as any, ['Id'] as any);
    const bad = await Document.Create({ Name: uid('doc-bad-move') } as any, ['Id'] as any);
    const empty = await Document.Create({ Name: uid('doc-empty-move') } as any, ['Id'] as any);
    expect(await Document.DeleteById(String((bad as any).Id))).toBe(1);
    expect(await Document.DeleteById(String((empty as any).Id))).toBe(1);
    await Document.UpdateById(String((bad as any).Id), { TagSnapshot: '{bad' } as any, undefined, { withDeleted: true });
    await Document.UpdateById(String((empty as any).Id), { TagSnapshot: '' } as any, undefined, { withDeleted: true });
    await withContext(
      { activeCompanyId: companyId, enabledCompanyIds: [companyId, otherId] } as any,
      async () => {
        await Tag.UpdateById(String((tag as any).Id), { CompanyId: otherId } as any);
        const moved = await Tag.Search({ And: [['Id', '=', (tag as any).Id]] }, { fields: ['Id', 'CompanyId'], limit: 1 });
        expect(String(moved[0]?.CompanyId || '')).toBe(otherId);
      },
    );
  });
});
