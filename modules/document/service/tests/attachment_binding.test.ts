// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext } from '@/core/service/api/context';
import { ChoysumError } from '@/core/service/error';
import AttachmentBinding, {
  documentHardDeleteBindingForTest,
  documentPurgeConflictingUnboundBindingsForTest,
  documentRecordMutationSuccessForTest,
  documentIndexAttachmentContentsByIdForTest,
  documentCollectBindingsForDescribeForTest} from '../models/attachment_binding';
import AttachmentObject from '../models/attachment_content';
import AttachmentMutationLedger from '../models/attachment_mutation_ledger';
import UploadSession from '../models/attachment_upload_session';
import StoredContent from '../models/stored_content';
import { assertBatchDescribeReq } from '../models/_attachment_binding_codec';
import {
  ensureDocumentAuthUserStub,
  disableRepositoryRecordRuleForDocumentTests,
  disableRepositoryFieldRuleForDocumentTests,
  restoreDocumentOwnerAuthFixtures,
  withDocumentAuthUserStubOverride} from './_owner_auth_test_fixtures';

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');

const TEST_COMPANY_ID = 'cmp_document_test';
const TEST_USER_ID = 'usr_document_test';
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

class AttachmentBindingDescriptorTestProxy extends AttachmentBinding {
  public static async BuildDescriptor(bindingId: string) {
    return (AttachmentBinding as any).buildDescriptorInternal(bindingId);
  }
}

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const token = typeof xid === 'string' && xid.trim() ? xid.trim() : `${Date.now()}${Math.random()}`;
  return `${prefix}_${token}`;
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
  jsCtx.req = {
    depth: 0,
    fieldRuleMode: 'skip'};
  jsCtx.identity = {
    userId: TEST_USER_ID};

  delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
  delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
  disableRepositoryRecordRuleForDocumentTests();
  disableRepositoryFieldRuleForDocumentTests();
}

async function withDocumentScope<T>(fn: () => Promise<T>): Promise<T> {
  return withContext(
    {
      activeCompanyId: TEST_COMPANY_ID,
      enabledCompanyIds: [TEST_COMPANY_ID]} as any,
    async () => {
      ensureDocumentAuthUserStub();
      return fn();
    },
    { merge: false }
  );
}

async function withScope<T>(companyId: string, enabledCompanyIds: string[], userId: string, fn: () => Promise<T>): Promise<T> {
  return withContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds} as any,
    async () => {
      const jsCtx = ensureRequestContext();
      jsCtx.ctx = {};
      jsCtx.req = {
        depth: 0,
        fieldRuleMode: 'skip'};
      jsCtx.identity = {
        userId};
      ensureDocumentAuthUserStub();
      return fn();
    },
    { merge: false }
  );
}

async function markSessionUploaded(uploadId: string, companyId = TEST_COMPANY_ID): Promise<void> {
  const storedContent = await StoredContent.Create(
    {
      Provider: 'db',
      CompanyId: companyId} as any,
    ['Id'] as any
  );
  const storedContentId = String((storedContent as any)?.Id || '').trim();
  if (!storedContentId) {
    throw new Error('failed to create stored content fixture');
  }

  await UploadSession.UpdateById(
    uploadId,
    {
      Status: 'uploaded',
      UploadedSizeBytes: 0,
      UploadedChecksumSha256: EMPTY_SHA256,
      UploadedContentType: 'text/plain',
      UploadedPayloadRef: {
        kind: 'stored_content',
        storedContentId}} as any,
    ['Id'] as any
  );
}

async function createActiveContentRecord(input: { backend: 'db' | 's3'; mimeType: string; sizeBytes: number; checksumSha256?: string }): Promise<string> {
  const checksumSha256 = input.checksumSha256 ?? EMPTY_SHA256;

  const storedContentPayload: Record<string, unknown> = {
    Provider: input.backend,
    CompanyId: TEST_COMPANY_ID};
  if (input.backend === 's3') {
    storedContentPayload.LocatorJson = {
      bucket: 'choysum-attachments-test',
      key: `s3/test/${uid('obj')}`};
  }

  const createdStored = await StoredContent.Create(storedContentPayload as any, ['Id'] as any);
  const storedContentId = String((createdStored as any)?.Id || '').trim();
  if (!storedContentId) {
    throw new Error('failed to create stored content fixture');
  }

  const created = await AttachmentObject.Create(
    {
      StoredContentId: storedContentId,
      SizeBytes: input.sizeBytes,
      MimeType: input.mimeType,
      ChecksumSha256: checksumSha256,
      CompanyId: TEST_COMPANY_ID} as any,
    ['Id'] as any
  );
  const attachmentContentId = String((created as any)?.Id || '').trim();
  if (!attachmentContentId) {
    throw new Error('failed to create attachment content fixture');
  }
  return attachmentContentId;
}

async function createActiveObject(ownerRecordId: string, fieldName: string, companyId = TEST_COMPANY_ID): Promise<string> {
  const businessRequestId = uid('biz_for_binding');
  const prepared = await AttachmentObject.PrepareUpload({
    OwnerModel: 'auth.User',
    OwnerRecordId: ownerRecordId,
    FieldName: fieldName,
    Operation: 'update',
    BusinessRequestId: businessRequestId,
    ProposedContentType: 'text/plain',
    ProposedSizeBytes: 0});

  await markSessionUploaded(prepared.UploadId, companyId);

  const finalized = await AttachmentObject.FinalizeUpload({
    UploadId: prepared.UploadId,
    BusinessRequestId: businessRequestId});
  return finalized.AttachmentContentId;
}

async function createActiveObjectForBackend(ownerRecordId: string, fieldName: string, backend: 'db' | 's3'): Promise<string> {
  if (backend === 'db') {
    return createActiveObject(ownerRecordId, fieldName);
  }
  return createActiveContentRecord({
    backend: 's3',
    mimeType: 'application/octet-stream',
    sizeBytes: 0});
}

test('document.attachment_binding: Bind replays first success snapshot by mutationId', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);
    const mutationId = uid('mutation_bind');

    const first = await AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      DisplayFileName: 'contract.txt',
      DownloadDisposition: 'attachment',
      MutationId: mutationId});

    const replay = await AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      DisplayFileName: 'contract.txt',
      DownloadDisposition: 'attachment',
      MutationId: mutationId});

    expect(first.Status).toBe('active');
    expect(replay.AttachmentBindingId).toBe(first.AttachmentBindingId);
    expect(replay.Descriptor.Id).toBe(first.Descriptor.Id);
    expect(replay.Descriptor.DownloadUrl).toBe(`/_document/bindings/${first.AttachmentBindingId}/content`);
  });
});

test('document.attachment_binding: Bind rejects unauthenticated and does not create binding', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind_unauth');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);

    const jsCtx = ensureRequestContext();
    jsCtx.identity = {};

    try {
      await AttachmentBinding.Bind({
        AttachmentContentId: attachmentObjectId,
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: fieldName,
        MutationId: uid('mutation_bind_unauth')});
      throw new Error('expected bind unauthenticated error');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('UNAUTHENTICATED');
    }

    const rows = await AttachmentBinding.Search(
      {
        And: [
          ['OwnerModel', '=', 'auth.User'],
          ['OwnerRecordId', '=', ownerRecordId],
          ['FieldName', '=', fieldName],
          ['Status', '=', 'active'],
        ]} as any,
      { limit: 1 } as any
    );
    expect(rows.length).toBe(0);
  });
});

test('document.attachment_binding: Bind rejects when owner write authorization denies', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind_owner_denied');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);

    try {
      await AttachmentBinding.Bind({
        AttachmentContentId: attachmentObjectId,
        OwnerModel: 'unknown.Model',
        OwnerRecordId: ownerRecordId,
        FieldName: fieldName,
        MutationId: uid('mutation_bind_owner_denied')});
      throw new Error('expected owner authorization denied on bind');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('PERMISSION_DENIED');
      expect(oe.metadata?.stage).toBe('bind');
    }
  });
});

test('document.attachment_binding: Unbind replays first success snapshot by mutationId', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_unbind');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);

    const bound = await AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_bind_for_unbind')});

    const mutationId = uid('mutation_unbind');
    const first = await AttachmentBinding.Unbind({
      AttachmentBindingId: bound.AttachmentBindingId,
      MutationId: mutationId,
      Reason: 'clear'});

    const replay = await AttachmentBinding.Unbind({
      AttachmentBindingId: bound.AttachmentBindingId,
      MutationId: mutationId,
      Reason: 'clear'});

    expect(first.Status).toBe('unbound');
    expect(replay.AttachmentBindingId).toBe(first.AttachmentBindingId);
    expect(replay.GcEligibleAfter).toBe(first.GcEligibleAfter);
  });
});

test('document.attachment_binding: Unbind handles stale unbound row for same owner field', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_unbind_conflict_cleanup');
    const fieldName = 'AttachmentField';

    const firstObjectId = await createActiveObject(ownerRecordId, fieldName);
    const firstBind = await AttachmentBinding.Bind({
      AttachmentContentId: firstObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_bind_conflict_cleanup_1')});
    await AttachmentBinding.Unbind({
      AttachmentBindingId: firstBind.AttachmentBindingId,
      MutationId: uid('mutation_unbind_conflict_cleanup_1'),
      Reason: 'clear'});

    const secondObjectId = await createActiveObject(ownerRecordId, fieldName);
    const secondBind = await AttachmentBinding.Bind({
      AttachmentContentId: secondObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_bind_conflict_cleanup_2')});

    const secondUnbind = await AttachmentBinding.Unbind({
      AttachmentBindingId: secondBind.AttachmentBindingId,
      MutationId: uid('mutation_unbind_conflict_cleanup_2'),
      Reason: 'clear'});

    expect(secondUnbind.Status).toBe('unbound');

    const unboundRows = await AttachmentBinding.Search(
      {
        And: [
          ['OwnerModel', '=', 'auth.User'],
          ['OwnerRecordId', '=', ownerRecordId],
          ['FieldName', '=', fieldName],
          ['Status', '=', 'unbound'],
        ]} as any,
      { limit: 10 } as any
    );
    expect(unboundRows.length).toBe(1);
    expect(String((unboundRows[0] as any)?.Id || '')).toBe(secondBind.AttachmentBindingId);
  });
});

test('document.attachment_binding: Bind handles stale unbound row when replacing active binding', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind_conflict_cleanup');
    const fieldName = 'AttachmentField';

    const firstObjectId = await createActiveObject(ownerRecordId, fieldName);
    const firstBind = await AttachmentBinding.Bind({
      AttachmentContentId: firstObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_bind_replace_conflict_1')});
    await AttachmentBinding.Unbind({
      AttachmentBindingId: firstBind.AttachmentBindingId,
      MutationId: uid('mutation_unbind_replace_conflict_1'),
      Reason: 'clear'});

    const secondObjectId = await createActiveObject(ownerRecordId, fieldName);
    const secondBind = await AttachmentBinding.Bind({
      AttachmentContentId: secondObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_bind_replace_conflict_2')});

    const thirdObjectId = await createActiveObject(ownerRecordId, fieldName);
    const thirdBind = await AttachmentBinding.Bind({
      AttachmentContentId: thirdObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_bind_replace_conflict_3')});

    expect(thirdBind.Status).toBe('active');
    expect(thirdBind.AttachmentBindingId).not.toBe(secondBind.AttachmentBindingId);

    const activeRows = await AttachmentBinding.Search(
      {
        And: [
          ['OwnerModel', '=', 'auth.User'],
          ['OwnerRecordId', '=', ownerRecordId],
          ['FieldName', '=', fieldName],
          ['Status', '=', 'active'],
        ]} as any,
      { limit: 10 } as any
    );
    expect(activeRows.length).toBe(1);
    expect(String((activeRows[0] as any)?.Id || '')).toBe(thirdBind.AttachmentBindingId);

    const unboundRows = await AttachmentBinding.Search(
      {
        And: [
          ['OwnerModel', '=', 'auth.User'],
          ['OwnerRecordId', '=', ownerRecordId],
          ['FieldName', '=', fieldName],
          ['Status', '=', 'unbound'],
        ]} as any,
      { limit: 10 } as any
    );
    expect(unboundRows.length).toBe(1);
    expect(String((unboundRows[0] as any)?.Id || '')).toBe(secondBind.AttachmentBindingId);
  });
});

test('document.attachment_binding: Unbind rejects when owner write authorization denies', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_unbind_owner_denied');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);

    const created = await AttachmentBinding.Create(
      {
        OwnerModel: 'unknown.Model',
        OwnerRecordId: ownerRecordId,
        FieldName: fieldName,
        AttachmentContentId: attachmentObjectId,
        DownloadDisposition: 'attachment',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id', 'Status'] as any
    );

    const attachmentBindingId = String((created as any)?.Id || '');
    expect(attachmentBindingId).toBeTruthy();

    try {
      await AttachmentBinding.Unbind({
        AttachmentBindingId: attachmentBindingId,
        MutationId: uid('mutation_unbind_owner_denied')});
      throw new Error('expected owner authorization denied on unbind');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('PERMISSION_DENIED');
      expect(oe.metadata?.stage).toBe('unbind');
    }

    const reloaded = await AttachmentBinding.Search(['Id', '=', attachmentBindingId] as any, { limit: 1 } as any);
    expect(reloaded.length).toBe(1);
    expect(String((reloaded[0] as any)?.Status || '')).toBe('active');
  });
});

test('document.attachment_binding: descriptor read interface allows same-company authenticated caller', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    for (const backend of ['db', 's3'] as const) {
      const ownerRecordId = uid(`owner_descriptor_allow_${backend}`);
      const fieldName = 'AttachmentField';
      const attachmentObjectId = await createActiveObjectForBackend(ownerRecordId, fieldName, backend);

      const bound = await AttachmentBinding.Bind({
        AttachmentContentId: attachmentObjectId,
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: fieldName,
        DisplayFileName: 'descriptor.txt',
        MutationId: uid(`mutation_bind_descriptor_allow_${backend}`)});

      const descriptor = await AttachmentBindingDescriptorTestProxy.BuildDescriptor(bound.AttachmentBindingId);
      expect(descriptor.Id).toBe(bound.AttachmentBindingId);
      expect(descriptor.FileName).toBe('descriptor.txt');
      expect(descriptor.DownloadUrl).toBe(`/_document/bindings/${bound.AttachmentBindingId}/content`);
    }
  });
});

test('document.attachment_binding: descriptor read interface denies unauthenticated caller', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_descriptor_unauth');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);

    const bound = await AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_bind_descriptor_unauth')});

    const jsCtx = ensureRequestContext();
    jsCtx.identity = {};

    try {
      await AttachmentBindingDescriptorTestProxy.BuildDescriptor(bound.AttachmentBindingId);
      throw new Error('expected unauthenticated descriptor error');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('UNAUTHENTICATED');
    }
  });
});

test('document.attachment_binding: descriptor read interface denies activeCompany mismatch (download parity)', async () => {
  resetRequestContext();

  const ownerRecordId = uid('owner_descriptor_company_mismatch');
  const fieldName = 'AttachmentField';
  const attachmentObjectId = await withScope('cmp_desc_a', ['cmp_desc_a'], 'usr_desc_a', async () => {
    return createActiveObject(ownerRecordId, fieldName, 'cmp_desc_a');
  });

  const bound = await withScope('cmp_desc_a', ['cmp_desc_a'], 'usr_desc_a', async () => {
    return AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_bind_descriptor_company_mismatch')});
  });

  await withScope('cmp_desc_b', ['cmp_desc_a', 'cmp_desc_b'], 'usr_desc_a', async () => {
    try {
      await AttachmentBindingDescriptorTestProxy.BuildDescriptor(bound.AttachmentBindingId);
      throw new Error('expected company mismatch descriptor error');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('PERMISSION_DENIED');
      expect(oe.metadata?.stage).toBe('descriptor');
    }
  });
});

test('document.attachment_binding: descriptor read interface denies owner record-rule false', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    for (const backend of ['db', 's3'] as const) {
      const ownerRecordId = uid(`owner_descriptor_rr_false_${backend}`);
      const fieldName = 'AttachmentField';
      const attachmentObjectId = await createActiveObjectForBackend(ownerRecordId, fieldName, backend);

      const created = await AttachmentBinding.Create(
        {
          OwnerModel: 'unknown.Model',
          OwnerRecordId: ownerRecordId,
          FieldName: fieldName,
          AttachmentContentId: attachmentObjectId,
          DownloadDisposition: 'attachment',
          Status: 'active',
          CompanyId: TEST_COMPANY_ID} as any,
        ['Id'] as any
      );
      const attachmentBindingId = String((created as any)?.Id || '').trim();
      expect(attachmentBindingId).toBeTruthy();

      try {
        await AttachmentBindingDescriptorTestProxy.BuildDescriptor(attachmentBindingId);
        throw new Error(`expected owner record-rule false error on descriptor read (backend=${backend})`);
      } catch (err) {
        expect(err instanceof ChoysumError).toBe(true);
        const oe = err as ChoysumError;
        expect(oe.domain).toBe('document');
        expect(oe.code).toBe('PERMISSION_DENIED');
        expect(oe.metadata?.stage).toBe('descriptor');
      }
    }
  });
});

test('document.attachment_binding: descriptor read interface denies owner field deny-read', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const deniedFieldName = 'PasswordHash';
    const queriedFieldRuleModels: string[] = [];

    await withDocumentAuthUserStubOverride(
      {
        GetFieldRuleSpec: async (model: string) => {
          queriedFieldRuleModels.push(model);
          return {
            denyReadFields: [deniedFieldName],
            denyWriteFields: [],
            reason: 'document_test_field_deny'};
        }},
      async () => {
        for (const backend of ['db', 's3'] as const) {
          const ownerRecordId = uid(`owner_descriptor_field_deny_${backend}`);
          const attachmentObjectId = await createActiveObjectForBackend(ownerRecordId, 'AttachmentField', backend);

          const createdBinding = await AttachmentBinding.Create(
            {
              OwnerModel: 'auth.User',
              OwnerRecordId: ownerRecordId,
              FieldName: deniedFieldName,
              AttachmentContentId: attachmentObjectId,
              DownloadDisposition: 'attachment',
              Status: 'active',
              CompanyId: TEST_COMPANY_ID} as any,
            ['Id'] as any
          );
          const attachmentBindingId = String((createdBinding as any)?.Id || '').trim();
          expect(attachmentBindingId).toBeTruthy();

          try {
            await AttachmentBindingDescriptorTestProxy.BuildDescriptor(attachmentBindingId);
            throw new Error(`expected owner field deny-read error on descriptor read (backend=${backend})`);
          } catch (err) {
            expect(err instanceof ChoysumError).toBe(true);
            const oe = err as ChoysumError;
            expect(oe.domain).toBe('document');
            expect(oe.code).toBe('PERMISSION_DENIED');
            expect(oe.metadata?.stage).toBe('descriptor');
          }
        }
      }
    );
    expect(queriedFieldRuleModels.length).toBeGreaterThan(0);
    expect(queriedFieldRuleModels.every(model => model === 'auth.User')).toBe(true);
  });
});

test('document.attachment_binding: ResolveDownloadContent returns read ticket and inline semantics for visible binding', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_resolve_allow');
    const fieldName = 'AttachmentField';

    const attachmentContentId = await createActiveContentRecord({
      backend: 's3',
      mimeType: 'image/png',
      sizeBytes: 32});

    const created = await AttachmentBinding.Create(
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: fieldName,
        AttachmentContentId: attachmentContentId,
        DisplayFileName: 'cover.png',
        DownloadDisposition: 'inline',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    const attachmentBindingId = String((created as any)?.Id || '').trim();
    expect(attachmentBindingId).toBeTruthy();

    const jsCtx = ensureRequestContext();
    const savedIdentity = jsCtx.identity;
    jsCtx.identity = {};
    try {
      await AttachmentBinding.ResolveDownloadContent({ AttachmentBindingId: attachmentBindingId });
      throw new Error('expected missing session identity to be rejected');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('UNAUTHENTICATED');
    } finally {
      jsCtx.identity = savedIdentity;
    }

    const resolved = await AttachmentBinding.ResolveDownloadContent({
      AttachmentBindingId: attachmentBindingId
    });

    expect(resolved.AttachmentBindingId).toBe(attachmentBindingId);
    expect(resolved.MimeType).toBe('image/png');
    expect(resolved.SizeBytes).toBe(32);
    expect(resolved.ChecksumSha256).toBe(EMPTY_SHA256);
    expect(resolved.FileName).toBe('cover.png');
    expect(resolved.DownloadDisposition).toBe('inline');
    expect(resolved.Etag).toBe(`"sha256:${EMPTY_SHA256}"`);

    const readTicket = JSON.parse(resolved.PayloadReadTicket) as Record<string, unknown>;
    expect(readTicket.attachmentBindingId).toBe(attachmentBindingId);
    expect(readTicket.attachmentContentId).toBe(attachmentContentId);
    expect(String(readTicket.storedContentId || '')).toBeTruthy();
  });
});

test('document.attachment_binding: ResolveDownloadContent downgrades inline to attachment for non-inline mime', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_resolve_attachment_only');
    const fieldName = 'AttachmentField';
    const checksumSha256 = 'a'.repeat(64);

    const attachmentContentId = await createActiveContentRecord({
      backend: 'db',
      mimeType: 'application/octet-stream',
      sizeBytes: 11,
      checksumSha256});

    const created = await AttachmentBinding.Create(
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: fieldName,
        AttachmentContentId: attachmentContentId,
        DownloadDisposition: 'inline',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    const attachmentBindingId = String((created as any)?.Id || '').trim();
    expect(attachmentBindingId).toBeTruthy();

    const resolved = await AttachmentBinding.ResolveDownloadContent({
      AttachmentBindingId: attachmentBindingId
    });

    expect(resolved.MimeType).toBe('application/octet-stream');
    expect(resolved.DownloadDisposition).toBe('attachment');
    expect(resolved.FileName).toBe(`attachment-${attachmentBindingId}`);
    expect(resolved.Etag).toBe(`"sha256:${checksumSha256}"`);
  });
});

test('document.attachment_binding: ResolveDownloadContent rejects activeCompany mismatch', async () => {
  resetRequestContext();

  const ownerRecordId = uid('owner_resolve_company_mismatch');
  const fieldName = 'AttachmentField';

  const attachmentObjectId = await withScope('cmp_resolve_a', ['cmp_resolve_a'], 'usr_resolve_a', async () => {
    return createActiveObject(ownerRecordId, fieldName, 'cmp_resolve_a');
  });

  const bound = await withScope('cmp_resolve_a', ['cmp_resolve_a'], 'usr_resolve_a', async () => {
    return AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_resolve_company_mismatch')});
  });

  await withScope('cmp_resolve_b', ['cmp_resolve_a', 'cmp_resolve_b'], 'usr_resolve_a', async () => {
    try {
      await AttachmentBinding.ResolveDownloadContent({
        AttachmentBindingId: bound.AttachmentBindingId
      });
      throw new Error('expected company mismatch to be denied');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('PERMISSION_DENIED');
      expect(oe.metadata?.stage).toBe('resolve_download_content');
    }
  });
});

test('document.attachment_binding: ResolveDownloadContent keeps stable etag for same attachment', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_resolve_etag_stable');
    const fieldName = 'AttachmentField';
    const checksumSha256 = 'b'.repeat(64);

    const attachmentContentId = await createActiveContentRecord({
      backend: 'db',
      mimeType: 'text/plain',
      sizeBytes: 7,
      checksumSha256});

    const created = await AttachmentBinding.Create(
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: fieldName,
        AttachmentContentId: attachmentContentId,
        DisplayFileName: 'etag.txt',
        DownloadDisposition: 'attachment',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    const attachmentBindingId = String((created as any)?.Id || '').trim();
    expect(attachmentBindingId).toBeTruthy();

    const first = await AttachmentBinding.ResolveDownloadContent({
      AttachmentBindingId: attachmentBindingId
    });
    const second = await AttachmentBinding.ResolveDownloadContent({
      AttachmentBindingId: attachmentBindingId
    });

    expect(first.Etag).toBe(`"sha256:${checksumSha256}"`);
    expect(second.Etag).toBe(first.Etag);
    expect(second.PayloadReadTicket).toBe(first.PayloadReadTicket);
  });
});

test('document.attachment_binding: BatchDescribe returns descriptors in request order for visible active bindings', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_batch_describe_allow');
    const fieldName = 'AttachmentField';

    const imageObjectId = await createActiveContentRecord({
      backend: 'db',
      mimeType: 'image/png',
      sizeBytes: 8});
    const textObjectId = await createActiveContentRecord({
      backend: 'db',
      mimeType: 'text/plain',
      sizeBytes: 12});
    expect(imageObjectId).toBeTruthy();
    expect(textObjectId).toBeTruthy();

    const createdImageBinding = await AttachmentBinding.Create(
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: fieldName,
        AttachmentContentId: imageObjectId,
        DisplayFileName: 'cover.png',
        DownloadDisposition: 'inline',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    const createdTextBinding = await AttachmentBinding.Create(
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: `${fieldName}Second`,
        AttachmentContentId: textObjectId,
        DisplayFileName: 'notes.txt',
        DownloadDisposition: 'attachment',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );

    const imageBindingId = String((createdImageBinding as any)?.Id || '').trim();
    const textBindingId = String((createdTextBinding as any)?.Id || '').trim();
    expect(imageBindingId).toBeTruthy();
    expect(textBindingId).toBeTruthy();

    const response = await AttachmentBinding.BatchDescribe({
      AttachmentBindingIds: [textBindingId, uid('missing_binding'), imageBindingId, textBindingId]});

    expect(response.Items.map(item => item.AttachmentBindingId)).toEqual([textBindingId, imageBindingId]);

    const textItem = response.Items[0];
    const imageItem = response.Items[1];

    expect(textItem.DisplayName).toBe('notes.txt');
    expect(textItem.Descriptor.FileName).toBe('notes.txt');
    expect(textItem.Descriptor.MimeType).toBe('text/plain');
    expect(textItem.PreviewUrl).toBeUndefined();

    expect(imageItem.DisplayName).toBe('cover.png');
    expect(imageItem.Descriptor.FileName).toBe('cover.png');
    expect(imageItem.Descriptor.MimeType).toBe('image/png');
    expect(imageItem.PreviewUrl).toBe(`/_document/bindings/${imageBindingId}/content`);
  });
});

test('document.attachment_binding: BatchDescribe rejects unauthenticated caller', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_batch_describe_unauth');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);

    const created = await AttachmentBinding.Create(
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: fieldName,
        AttachmentContentId: attachmentObjectId,
        DisplayFileName: 'unauth.txt',
        DownloadDisposition: 'attachment',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    const attachmentBindingId = String((created as any)?.Id || '').trim();
    expect(attachmentBindingId).toBeTruthy();

    const jsCtx = ensureRequestContext();
    jsCtx.identity = {};

    try {
      await AttachmentBinding.BatchDescribe({ AttachmentBindingIds: [attachmentBindingId] });
      throw new Error('expected batch describe unauthenticated error');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('UNAUTHENTICATED');
    }
  });
});

test('document.attachment_binding: BatchDescribe denies owner record-rule false', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_batch_describe_rr_false');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);

    const created = await AttachmentBinding.Create(
      {
        OwnerModel: 'unknown.Model',
        OwnerRecordId: ownerRecordId,
        FieldName: fieldName,
        AttachmentContentId: attachmentObjectId,
        DownloadDisposition: 'attachment',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    const attachmentBindingId = String((created as any)?.Id || '').trim();
    expect(attachmentBindingId).toBeTruthy();

    try {
      await AttachmentBinding.BatchDescribe({ AttachmentBindingIds: [attachmentBindingId] });
      throw new Error('expected owner record-rule false error on batch describe');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('PERMISSION_DENIED');
      expect(oe.metadata?.stage).toBe('descriptor');
    }
  });
});

test('document.attachment_binding: BatchDescribe rejects when attachmentBindingIds exceeds max batch size', () => {
  const oversizedIds = Array.from({ length: 201 }, (_, i) => `bid_${i}`);
  let caught: ChoysumError | undefined;
  try {
    assertBatchDescribeReq({ AttachmentBindingIds: oversizedIds } as any);
  } catch (err) {
    caught = err as ChoysumError;
  }
  expect(caught).toBeDefined();
  expect(caught!.domain).toBe('document');
  expect(caught!.code).toBe('INVALID_ARGUMENT');
  expect(caught!.metadata?.field).toBe('AttachmentBindingIds');
});

test('document.attachment_binding: BatchDescribe returns empty list for empty attachmentBindingIds', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const response = await AttachmentBinding.BatchDescribe({ AttachmentBindingIds: [] });
    expect(response.Items).toEqual([]);
  });
});

test('document.attachment_binding: Bind patches presentation when rebinding same content', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind_presentation');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);

    const first = await AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      DisplayFileName: 'a.txt',
      DownloadDisposition: 'attachment',
      MutationId: uid('mutation_bind_presentation_1')});
    const second = await AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      DisplayFileName: 'b.txt',
      DownloadDisposition: 'inline',
      MutationId: uid('mutation_bind_presentation_2')});

    expect(second.AttachmentBindingId).toBe(first.AttachmentBindingId);
    expect(second.Descriptor.FileName).toBe('b.txt');
  });
});

test('document.attachment_binding: Bind rejects failed and invalid succeeded mutation ledger rows', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const attachmentObjectId = await createActiveObject(uid('owner_bind_ledger'), 'AttachmentField');

    const failedMutationId = uid('mutation_bind_ledger_failed');
    await AttachmentMutationLedger.Create(
      {
        Action: 'bind',
        MutationId: failedMutationId,
        RequestJson: {},
        ResponseJson: {},
        Status: 'failed',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    try {
      await AttachmentBinding.Bind({
        AttachmentContentId: attachmentObjectId,
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_bind_ledger_failed'),
        FieldName: 'Doc',
        MutationId: failedMutationId});
      throw new Error('expected bind ledger failed rejection');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    }

    const badSnapshotId = uid('mutation_bind_ledger_bad_snapshot');
    await AttachmentMutationLedger.Create(
      {
        Action: 'bind',
        MutationId: badSnapshotId,
        RequestJson: {},
        ResponseJson: { status: 'broken' },
        Status: 'succeeded',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    try {
      await AttachmentBinding.Bind({
        AttachmentContentId: attachmentObjectId,
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_bind_ledger_bad_snapshot'),
        FieldName: 'Doc2',
        MutationId: badSnapshotId});
      throw new Error('expected invalid bind ledger snapshot rejection');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    }
  });
});

test('document.attachment_binding: Unbind is idempotent for already unbound rows and BatchDescribe falls back fileName', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_unbind_idempotent');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);
    const bound = await AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_unbind_idempotent_bind')});
    const firstUnbind = await AttachmentBinding.Unbind({
      AttachmentBindingId: bound.AttachmentBindingId,
      MutationId: uid('mutation_unbind_idempotent_1'),
      Reason: 'clear'});
    expect(firstUnbind.Status).toBe('unbound');

    const root: any = (globalThis as any).$choysum ?? {};
    await root.db.execute(
      'update document_attachment_binding set unbound_at = null where id = ?',
      JSON.stringify([bound.AttachmentBindingId])
    );

    const secondUnbind = await AttachmentBinding.Unbind({
      AttachmentBindingId: bound.AttachmentBindingId,
      MutationId: uid('mutation_unbind_idempotent_2'),
      Reason: 'other'});
    expect(secondUnbind.Status).toBe('unbound');

    const contentId = await createActiveContentRecord({
      backend: 'db',
      mimeType: 'image/png',
      sizeBytes: 4});
    const noName = await AttachmentBinding.Create(
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_batch_no_display'),
        FieldName: 'AttachmentField',
        AttachmentContentId: contentId,
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    const described = await AttachmentBinding.BatchDescribe({
      AttachmentBindingIds: [String((noName as any)?.Id || '')]});
    expect(described.Items.length).toBe(1);
    expect(described.Items[0].DisplayName).toBeTruthy();
    expect(described.Items[0].PreviewUrl).toBeTruthy();
  });
});

test('document.attachment_binding: replay reports empty ledger status when status column is blank', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const bindMutationId = uid('mutation_bind_blank_status');
    await AttachmentMutationLedger.Create(
      {
        Action: 'bind',
        MutationId: bindMutationId,
        RequestJson: {},
        ResponseJson: {},
        Status: 'failed',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    const root: any = (globalThis as any).$choysum ?? {};
    await root.db.execute(
      'update document_attachment_mutation_ledger set status = ? where mutation_id = ?',
      JSON.stringify(['', bindMutationId])
    );
    try {
      await AttachmentBinding.Bind({
        AttachmentContentId: await createActiveObject(uid('owner_blank_status'), 'AttachmentField'),
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_blank_status'),
        FieldName: 'AttachmentField',
        MutationId: bindMutationId});
      throw new Error('expected blank bind ledger status rejection');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    }

    const unbindMutationId = uid('mutation_unbind_blank_status');
    await AttachmentMutationLedger.Create(
      {
        Action: 'unbind',
        MutationId: unbindMutationId,
        RequestJson: {},
        ResponseJson: {},
        Status: 'failed',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    await root.db.execute(
      'update document_attachment_mutation_ledger set status = ? where mutation_id = ?',
      JSON.stringify(['', unbindMutationId])
    );
    const ownerRecordId = uid('owner_unbind_blank_status');
    const bound = await AttachmentBinding.Bind({
      AttachmentContentId: await createActiveObject(ownerRecordId, 'AttachmentField'),
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: 'AttachmentField',
      MutationId: uid('mutation_unbind_blank_status_ok')});
    try {
      await AttachmentBinding.Unbind({
        AttachmentBindingId: bound.AttachmentBindingId,
        MutationId: unbindMutationId,
        Reason: 'other'});
      throw new Error('expected blank unbind ledger status rejection');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    }
  });
});

test('document.attachment_binding: hard delete cleanup removes the binding row through ORM', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const contentId = await createActiveContentRecord({
      backend: 'db',
      mimeType: 'text/plain',
      sizeBytes: 1});
    const created = await AttachmentBinding.Create(
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_hard_delete'),
        FieldName: 'AttachmentField',
        AttachmentContentId: contentId,
        Status: 'unbound',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    const bindingId = String((created as any)?.Id || '').trim();
    expect(bindingId).toBeTruthy();
    await documentHardDeleteBindingForTest(bindingId, TEST_COMPANY_ID);
    const remaining = await AttachmentBinding.Search(['Id', '=', bindingId] as any, { limit: 1 } as any);
    expect(remaining.length).toBe(0);
  });
});

test('document.attachment_binding: ResolveDownloadContent rejects missing active content and stored content', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const missingContentId = await createActiveContentRecord({
      backend: 'db',
      mimeType: 'text/plain',
      sizeBytes: 1});
    const missingContentBinding = await AttachmentBinding.Create(
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_resolve_missing_content'),
        FieldName: 'AttachmentField',
        AttachmentContentId: missingContentId,
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    const missingContentBindingId = String((missingContentBinding as any)?.Id || '');
    const root: any = (globalThis as any).$choysum ?? {};
    await root.db.execute(
      'update document_attachment_binding set attachment_content_id = ? where id = ?',
      JSON.stringify([uid('missing_active_content'), missingContentBindingId])
    );
    try {
      await AttachmentBinding.ResolveDownloadContent({
        AttachmentBindingId: missingContentBindingId
      });
      throw new Error('expected missing active content');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('NOT_FOUND');
    }

    const contentId = await createActiveContentRecord({
      backend: 'db',
      mimeType: 'text/plain',
      sizeBytes: 1});
    const binding = await AttachmentBinding.Create(
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_resolve_missing_stored'),
        FieldName: 'AttachmentField',
        AttachmentContentId: contentId,
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    await root.db.execute(
      'update document_attachment_content set stored_content_id = ? where id = ?',
      JSON.stringify([uid('missing_stored_content'), contentId])
    );
    try {
      await AttachmentBinding.ResolveDownloadContent({
        AttachmentBindingId: String((binding as any)?.Id || '')
      });
      throw new Error('expected missing stored content');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('NOT_FOUND');
    }
  });
});

test('document.attachment_binding: Bind no-ops presentation patch when values are unchanged', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind_noop_patch');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);
    const first = await AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      DisplayFileName: 'same.txt',
      DownloadDisposition: 'attachment',
      MutationId: uid('mutation_bind_noop_1')});
    const second = await AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      DisplayFileName: 'same.txt',
      DownloadDisposition: 'attachment',
      MutationId: uid('mutation_bind_noop_2')});
    expect(second.AttachmentBindingId).toBe(first.AttachmentBindingId);
    expect(second.Descriptor.FileName).toBe('same.txt');
  });
});

test('document.attachment_binding: Unbind and BuildDescriptor reject missing bindings', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    try {
      await AttachmentBinding.Unbind({
        AttachmentBindingId: uid('missing_binding_unbind'),
        MutationId: uid('mutation_unbind_missing'),
        Reason: 'other'});
      throw new Error('expected missing binding on unbind');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('NOT_FOUND');
    }

    try {
      await AttachmentBindingDescriptorTestProxy.BuildDescriptor(uid('missing_binding_descriptor'));
      throw new Error('expected missing binding on descriptor');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('NOT_FOUND');
    }
  });
});

test('document.attachment_binding: BatchDescribe skips active bindings whose content is unavailable', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const orphanContentId = await createActiveContentRecord({
      backend: 'db',
      mimeType: 'text/plain',
      sizeBytes: 1});
    const orphan = await AttachmentBinding.Create(
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_batch_orphan_content'),
        FieldName: 'AttachmentField',
        AttachmentContentId: orphanContentId,
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    const orphanBindingId = String((orphan as any)?.Id || '');
    const root: any = (globalThis as any).$choysum ?? {};
    await root.db.execute(
      'update document_attachment_binding set attachment_content_id = ? where id = ?',
      JSON.stringify([uid('missing_batch_content'), orphanBindingId])
    );
    const response = await AttachmentBinding.BatchDescribe({
      AttachmentBindingIds: [orphanBindingId]});
    expect(response.Items).toEqual([]);

    const unknown = await AttachmentBinding.BatchDescribe({
      AttachmentBindingIds: [uid('batch_unknown_binding')]});
    expect(unknown.Items).toEqual([]);
  });
});

test('document.attachment_binding: Bind rejects missing active content in company scope', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    try {
      await AttachmentBinding.Bind({
        AttachmentContentId: uid('missing_bind_content'),
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_bind_missing_content'),
        FieldName: 'AttachmentField',
        MutationId: uid('mutation_bind_missing_content')});
      throw new Error('expected missing active content on bind');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('NOT_FOUND');
    }
  });
});

test('document.attachment_binding: purge keeps the requested unbound row and removes others', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_purge_keep');
    const fieldName = 'AttachmentField';
    const firstObjectId = await createActiveObject(ownerRecordId, fieldName);
    const first = await AttachmentBinding.Bind({
      AttachmentContentId: firstObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_purge_keep_1')});
    await AttachmentBinding.Unbind({
      AttachmentBindingId: first.AttachmentBindingId,
      MutationId: uid('mutation_purge_keep_unbind_1'),
      Reason: 'clear'});

    const secondObjectId = await createActiveObject(ownerRecordId, fieldName);
    const second = await AttachmentBinding.Bind({
      AttachmentContentId: secondObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_purge_keep_2')});
    await AttachmentBinding.Unbind({
      AttachmentBindingId: second.AttachmentBindingId,
      MutationId: uid('mutation_purge_keep_unbind_2'),
      Reason: 'clear'});

    await documentPurgeConflictingUnboundBindingsForTest(
      'auth.User',
      ownerRecordId,
      fieldName,
      TEST_COMPANY_ID,
      second.AttachmentBindingId
    );

    const remaining = await AttachmentBinding.Search(
      {
        And: [
          ['OwnerModel', '=', 'auth.User'],
          ['OwnerRecordId', '=', ownerRecordId],
          ['FieldName', '=', fieldName],
          ['Status', '=', 'unbound'],
        ]} as any,
      { fields: ['Id'], limit: 10 } as any
    );
    expect(remaining.length).toBe(1);
    expect(String((remaining[0] as any)?.Id || '')).toBe(second.AttachmentBindingId);
  });
});

test('document.attachment_binding: mutation ledger Create conflict replays succeeded snapshot', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const mutationId = uid('mutation_ledger_replay_success');
    const snapshot = {
      AttachmentBindingId: uid('binding_ledger_replay'),
      Status: 'active',
      Descriptor: {
        Id: uid('binding_ledger_replay'),
        FileName: 'replay.txt',
        MimeType: 'text/plain',
        SizeBytes: 1,
        ChecksumSha256: EMPTY_SHA256,
        DownloadUrl: '/_document/bindings/x/content'}};
    await AttachmentMutationLedger.Create(
      {
        Action: 'bind',
        MutationId: mutationId,
        RequestJson: { mutationId },
        ResponseJson: snapshot,
        Status: 'succeeded',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );

    await documentRecordMutationSuccessForTest('bind', mutationId, TEST_COMPANY_ID, { mutationId }, snapshot as any);

    const unbindMutationId = uid('mutation_ledger_replay_unbind');
    const unbindSnapshot = {
      AttachmentBindingId: uid('binding_ledger_unbind'),
      Status: 'unbound',
      GcEligibleAfter: new Date().toISOString()};
    await AttachmentMutationLedger.Create(
      {
        Action: 'unbind',
        MutationId: unbindMutationId,
        RequestJson: { MutationId: unbindMutationId },
        ResponseJson: unbindSnapshot,
        Status: 'succeeded',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    await documentRecordMutationSuccessForTest(
      'unbind',
      unbindMutationId,
      TEST_COMPANY_ID,
      { MutationId: unbindMutationId },
      unbindSnapshot as any
    );
  });
});

test('document.attachment_binding: content index helper skips rows without Id', () => {
  const indexed = documentIndexAttachmentContentsByIdForTest([{}, { Id: 'content_keep' }, { Id: '  ' }]);
  expect(indexed.size).toBe(1);
  expect(indexed.has('content_keep')).toBe(true);

  const collected = documentCollectBindingsForDescribeForTest([
    {},
    { Id: 'binding_a' },
    { Id: 'binding_b', AttachmentContentId: 'content_b' },
    { Id: '  ', AttachmentContentId: 'content_c' },
  ]);
  expect(collected.bindingIds).toEqual(['binding_b']);
  expect(collected.attachmentContentIds).toEqual(['content_b']);
});

test('document.attachment_binding: mutation ledger create failure rethrows when replay is unavailable', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ledgerModel = AttachmentMutationLedger as any;
    const originalCreate = ledgerModel.Create;
    ledgerModel.Create = async () => {
      throw Object.assign(new Error('forced ledger create failure'), { code: 'INTERNAL' });
    };
    try {
      await documentRecordMutationSuccessForTest(
        'bind',
        uid('mutation_ledger_no_replay'),
        TEST_COMPANY_ID,
        { MutationId: 'x' },
        { status: 'active' }
      );
      throw new Error('expected forced create failure to be rethrown');
    } catch (err) {
      expect(String((err as Error).message || err)).toContain('forced ledger create failure');
    } finally {
      ledgerModel.Create = originalCreate;
    }
  });
});

test('document.attachment_binding: Unbind rejects failed and invalid succeeded mutation ledger rows', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_unbind_ledger');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);
    const bound = await AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_unbind_ledger_ok')});

    const failedMutationId = uid('mutation_unbind_ledger_failed');
    await AttachmentMutationLedger.Create(
      {
        Action: 'unbind',
        MutationId: failedMutationId,
        RequestJson: {},
        ResponseJson: {},
        Status: 'failed',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    try {
      await AttachmentBinding.Unbind({
        AttachmentBindingId: bound.AttachmentBindingId,
        MutationId: failedMutationId,
        Reason: 'other'});
      throw new Error('expected unbind ledger failed rejection');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    }

    const badSnapshotId = uid('mutation_unbind_ledger_bad_snapshot');
    await AttachmentMutationLedger.Create(
      {
        Action: 'unbind',
        MutationId: badSnapshotId,
        RequestJson: {},
        ResponseJson: { status: 'broken' },
        Status: 'succeeded',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    try {
      await AttachmentBinding.Unbind({
        AttachmentBindingId: bound.AttachmentBindingId,
        MutationId: badSnapshotId,
        Reason: 'other'});
      throw new Error('expected invalid unbind ledger snapshot rejection');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    }
  });
});

test('document.attachment_binding: Bind rejects content marked deleted by previous GC cleanup state', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind_cleanup_deleted');
    const attachmentObjectId = await createActiveObject(ownerRecordId, 'AttachmentField');
    await AttachmentObject.UpdateById(
      attachmentObjectId,
      { MetadataJson: { cleanup: { state: 'deleted' } } } as any,
      ['Id'] as any
    );

    try {
      await AttachmentBinding.Bind({
        AttachmentContentId: attachmentObjectId,
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: 'AttachmentField',
        MutationId: uid('mutation_bind_cleanup_deleted')});
      throw new Error('expected bind to reject cleanup-deleted content');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      expect((err as ChoysumError).code).toBe('NOT_FOUND');
    }
  });
});

test('document.attachment_binding: Bind and Unbind replay legacy camelCase ledger snapshots', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_legacy_replay');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);
    const bindMutationId = uid('mutation_legacy_bind');
    const unbindMutationId = uid('mutation_legacy_unbind');

    const bound = await AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: bindMutationId});

    await AttachmentMutationLedger.Update(
      {
        And: [
          ['Action', '=', 'bind'],
          ['MutationId', '=', bindMutationId],
          ['CompanyId', '=', TEST_COMPANY_ID],
        ]} as any,
      {
        ResponseJson: {
          attachmentBindingId: bound.AttachmentBindingId,
          status: 'active',
          descriptor: {
            id: bound.Descriptor.Id,
            fileName: bound.Descriptor.FileName,
            mimeType: bound.Descriptor.MimeType,
            sizeBytes: bound.Descriptor.SizeBytes,
            checksumSha256: bound.Descriptor.ChecksumSha256,
            downloadUrl: bound.Descriptor.DownloadUrl,
          },
        },
      } as any,
      ['Id'] as any
    );

    const bindReplay = await AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: bindMutationId});
    expect(bindReplay.AttachmentBindingId).toBe(bound.AttachmentBindingId);

    const unbound = await AttachmentBinding.Unbind({
      AttachmentBindingId: bound.AttachmentBindingId,
      MutationId: unbindMutationId,
      Reason: 'other'});
    await AttachmentMutationLedger.Update(
      {
        And: [
          ['Action', '=', 'unbind'],
          ['MutationId', '=', unbindMutationId],
          ['CompanyId', '=', TEST_COMPANY_ID],
        ]} as any,
      {
        ResponseJson: {
          attachmentBindingId: unbound.AttachmentBindingId,
          status: 'unbound',
          gcEligibleAfter: unbound.GcEligibleAfter,
        },
      } as any,
      ['Id'] as any
    );

    const unbindReplay = await AttachmentBinding.Unbind({
      AttachmentBindingId: bound.AttachmentBindingId,
      MutationId: unbindMutationId,
      Reason: 'other'});
    expect(unbindReplay.AttachmentBindingId).toBe(bound.AttachmentBindingId);
    expect(unbindReplay.Status).toBe('unbound');
  });
});

test('document.attachment_binding: Unbind replay succeeds after GC removes the binding row', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_unbind_after_gc');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);
    const bound = await AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_bind_before_gc')});
    const mutationId = uid('mutation_unbind_before_gc');
    const unbound = await AttachmentBinding.Unbind({
      AttachmentBindingId: bound.AttachmentBindingId,
      MutationId: mutationId,
      Reason: 'other'});

    await AttachmentObject.RunGarbageCollection(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString());
    const remaining = await AttachmentBinding.Search(['Id', '=', bound.AttachmentBindingId] as any, { limit: 1 } as any);
    expect(remaining.length).toBe(0);

    const replay = await AttachmentBinding.Unbind({
      AttachmentBindingId: bound.AttachmentBindingId,
      MutationId: mutationId,
      Reason: 'other'});
    expect(replay.AttachmentBindingId).toBe(unbound.AttachmentBindingId);
    expect(replay.Status).toBe('unbound');
  });
});

test('document.attachment_binding: Unbind replay rejects a mutationId recorded for another binding', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const fieldName = 'AttachmentField';
    const firstOwner = uid('owner_unbind_mismatch_a');
    const secondOwner = uid('owner_unbind_mismatch_b');
    const firstContent = await createActiveObject(firstOwner, fieldName);
    const secondContent = await createActiveObject(secondOwner, fieldName);
    const firstBound = await AttachmentBinding.Bind({
      AttachmentContentId: firstContent,
      OwnerModel: 'auth.User',
      OwnerRecordId: firstOwner,
      FieldName: fieldName,
      MutationId: uid('mutation_unbind_mismatch_bind_a')});
    const secondBound = await AttachmentBinding.Bind({
      AttachmentContentId: secondContent,
      OwnerModel: 'auth.User',
      OwnerRecordId: secondOwner,
      FieldName: fieldName,
      MutationId: uid('mutation_unbind_mismatch_bind_b')});
    const mutationId = uid('mutation_unbind_mismatch');
    await AttachmentBinding.Unbind({
      AttachmentBindingId: firstBound.AttachmentBindingId,
      MutationId: mutationId,
      Reason: 'other'});

    try {
      await AttachmentBinding.Unbind({
        AttachmentBindingId: secondBound.AttachmentBindingId,
        MutationId: mutationId,
        Reason: 'other'});
      throw new Error('expected unbind replay binding mismatch');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    }

    try {
      await AttachmentBinding.Unbind({
        AttachmentBindingId: uid('bnd_missing_mismatch'),
        MutationId: mutationId,
        Reason: 'other'});
      throw new Error('expected unbind replay missing-binding mismatch');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    }
  });
});

test('document.attachment_binding: Unbind replay after GC still requires owner write authorization', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_unbind_after_gc_denied');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);
    const bound = await AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_bind_before_gc_denied')});
    const mutationId = uid('mutation_unbind_before_gc_denied');
    await AttachmentBinding.Unbind({
      AttachmentBindingId: bound.AttachmentBindingId,
      MutationId: mutationId,
      Reason: 'other'});

    await AttachmentObject.RunGarbageCollection(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString());
    const remaining = await AttachmentBinding.Search(['Id', '=', bound.AttachmentBindingId] as any, { limit: 1 } as any);
    expect(remaining.length).toBe(0);

    await withDocumentAuthUserStubOverride(
      {
        GetRecordRuleCondition: async (params: { Model: string; Op: string }) => {
          if (params.Op === 'write') return { kind: 'false', reason: 'document_test_write_denied' };
          return { kind: 'true', reason: 'document_test_allow' };
        }},
      async () => {
        try {
          await AttachmentBinding.Unbind({
            AttachmentBindingId: bound.AttachmentBindingId,
            MutationId: mutationId,
            Reason: 'other'});
          throw new Error('expected owner authorization denied on unbind replay after GC');
        } catch (err) {
          expect(err instanceof ChoysumError).toBe(true);
          expect((err as ChoysumError).code).toBe('PERMISSION_DENIED');
          expect((err as ChoysumError).metadata?.stage).toBe('unbind');
        }
      }
    );
  });
});

test('document.attachment_binding: Unbind replay after GC rejects ledger rows without owner fields', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_unbind_after_gc_missing_owner');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);
    const bound = await AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_bind_before_gc_missing_owner')});
    const mutationId = uid('mutation_unbind_before_gc_missing_owner');
    await AttachmentBinding.Unbind({
      AttachmentBindingId: bound.AttachmentBindingId,
      MutationId: mutationId,
      Reason: 'other'});

    const ledgerRows = await AttachmentMutationLedger.Search(
      { And: [['Action', '=', 'unbind'], ['MutationId', '=', mutationId]] } as any,
      { limit: 1, fields: ['Id'] as any } as any
    );
    const ledgerId = String((ledgerRows[0] as any)?.Id || '').trim();
    expect(ledgerId).toBeTruthy();
    await AttachmentObject.RunGarbageCollection(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString());

    await AttachmentMutationLedger.UpdateById(
      ledgerId,
      {
        RequestJson: {
          AttachmentBindingId: bound.AttachmentBindingId,
          MutationId: mutationId,
          Reason: 'other'}} as any,
      ['Id'] as any
    );

    try {
      await AttachmentBinding.Unbind({
        AttachmentBindingId: bound.AttachmentBindingId,
        MutationId: mutationId,
        Reason: 'other'});
      throw new Error('expected unbind replay without owner fields to fail');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    }
  });
});

test('document.attachment_binding: GC backfills owner fields onto legacy unbind ledger rows', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_unbind_legacy_backfill');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);
    const bound = await AttachmentBinding.Bind({
      AttachmentContentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_bind_legacy_backfill')});
    const mutationId = uid('mutation_unbind_legacy_backfill');
    const unbound = await AttachmentBinding.Unbind({
      AttachmentBindingId: bound.AttachmentBindingId,
      MutationId: mutationId,
      Reason: 'other'});

    const ledgerRows = await AttachmentMutationLedger.Search(
      { And: [['Action', '=', 'unbind'], ['MutationId', '=', mutationId]] } as any,
      { limit: 1, fields: ['Id'] as any } as any
    );
    const ledgerId = String((ledgerRows[0] as any)?.Id || '').trim();
    expect(ledgerId).toBeTruthy();
    await AttachmentMutationLedger.UpdateById(
      ledgerId,
      {
        RequestJson: {
          attachmentBindingId: bound.AttachmentBindingId,
          mutationId,
          reason: 'other'}} as any,
      ['Id'] as any
    );

    await AttachmentObject.RunGarbageCollection(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString());
    const remaining = await AttachmentBinding.Search(['Id', '=', bound.AttachmentBindingId] as any, { limit: 1 } as any);
    expect(remaining.length).toBe(0);

    const repaired = await AttachmentMutationLedger.Search(
      ['Id', '=', ledgerId] as any,
      { limit: 1, fields: ['RequestJson'] as any } as any
    );
    const requestJson = (repaired[0] as any)?.RequestJson || {};
    expect(requestJson.OwnerModel).toBe('auth.User');
    expect(requestJson.OwnerRecordId).toBe(ownerRecordId);
    expect(requestJson.FieldName).toBe(fieldName);

    const replay = await AttachmentBinding.Unbind({
      AttachmentBindingId: bound.AttachmentBindingId,
      MutationId: mutationId,
      Reason: 'other'});
    expect(replay.AttachmentBindingId).toBe(unbound.AttachmentBindingId);
    expect(replay.Status).toBe('unbound');
  });
});

test('document owner auth fixtures: restore env and suite-owned RR/FR fixtures (binding suite)', async () => {
  await restoreDocumentOwnerAuthFixtures();
});
