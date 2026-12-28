// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import AttachmentContent from '../models/attachment_content';
import AttachmentBinding from '../models/attachment_binding';
import AttachmentUploadSession from '../models/attachment_upload_session';
import AttachmentMutationLedger from '../models/attachment_mutation_ledger';
import StoredContent from '../models/stored_content';
import Folder from '../models/folder';
import Tag from '../models/tag';
import Document from '../models/document';
import DocumentTag from '../models/document_tag';

const TRUSTED_CRUD_METHODS = new Set([
  'Create',
  'CreateMany',
  'Update',
  'UpdateById',
  'Delete',
  'DeleteById',
  'Restore',
  'RestoreById',
]);

function listDeclaredStaticAsyncPascalMethods(modelCtor: any): string[] {
  const source = Function.prototype.toString.call(modelCtor);
  // TS erases the `public` keyword; scan static async PascalCase and treat the
  // interactive whitelist separately from worker-only methods.
  const methodMatches = source.matchAll(/\bstatic\s+async\s+([A-Z][A-Za-z0-9_]*)\s*\(/g);
  const names = new Set<string>();
  for (const match of methodMatches) {
    if (match[1]) {
      names.add(match[1]);
    }
  }
  return Array.from(names).sort();
}

function listInteractiveRpcMethods(modelCtor: any): string[] {
  return listDeclaredStaticAsyncPascalMethods(modelCtor).filter(name => !TRUSTED_CRUD_METHODS.has(name));
}

test('document model conventional public method whitelist', () => {
  const attachmentContentMethods = listInteractiveRpcMethods(AttachmentContent);
  expect(attachmentContentMethods.filter(name => name !== 'RunGarbageCollection')).toEqual([
    'AuthorizeUploadPut',
    'CommitUploadPut',
    'FinalizeUpload',
    'PrepareUpload',
  ]);
  // Worker routing target: present on the class, not a public interactive RPC.
  expect(typeof (AttachmentContent as { RunGarbageCollection?: unknown }).RunGarbageCollection).toBe('function');
  expect(listInteractiveRpcMethods(AttachmentBinding)).toEqual([
    'BatchDescribe',
    'Bind',
    'ResolveDownloadContent',
    'Unbind',
  ]);
  expect(listInteractiveRpcMethods(AttachmentUploadSession)).toEqual([]);
  expect(listInteractiveRpcMethods(AttachmentMutationLedger)).toEqual([]);
  expect(listInteractiveRpcMethods(StoredContent)).toEqual([]);
  expect(listInteractiveRpcMethods(Folder).filter(name => name !== 'assertNoCycle')).toEqual([]);
  expect(listInteractiveRpcMethods(Tag)).toEqual([]);
  expect(listInteractiveRpcMethods(Document)).toEqual([]);
  expect(listInteractiveRpcMethods(DocumentTag).filter(name => name !== 'assertSameCompany')).toEqual([]);
});
