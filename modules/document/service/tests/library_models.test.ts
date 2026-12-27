// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { dial } from '@/core/service';
import { withContext } from '@/core/service/api/context';
import { ChoysumError } from '@/core/service/error';
import Folder from '../models/folder';
import Tag from '../models/tag';
import Document from '../models/document';
import DocumentTag from '../models/document_tag';
import { DocumentErrCode } from '../error';
import { resolveLibraryCompanyId } from '../models/_library_company';
import {
  ensureDocumentAuthUserStub,
  disableRepositoryRecordRuleForDocumentTests,
  disableRepositoryFieldRuleForDocumentTests,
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
