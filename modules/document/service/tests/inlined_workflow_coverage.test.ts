// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext } from '@/core/service/api/context';
import { ChoysumError } from '@/core/service/error';
import AttachmentObject from '../models/attachment_content';
import UploadSession from '../models/attachment_upload_session';
import StoredContent from '../models/stored_content';
import {
  assertOwnerReadAuthorization,
  assertOwnerWriteAuthorization,
  documentProbeOwnerRecordForTest} from '../models/_owner_authorization';
import {
  ensureDocumentAuthUserStub,
  disableRepositoryFieldRuleForDocumentTests,
  disableRepositoryRecordRuleForDocumentTests,
  withDocumentAuthUserStubOverride} from './_owner_auth_test_fixtures';

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');

const TEST_COMPANY_ID = 'cmp_document_test';
const TEST_USER_ID = 'usr_document_test';
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

class AttachmentContentUploadProxy extends AttachmentObject {
  public static CreateUploadSession(req: Parameters<typeof AttachmentObject.PrepareUpload>[0]): Promise<string> {
    return (AttachmentObject as any).createUploadSessionInternal(req);
  }

  public static FinalizeUploadInternal(uploadId: string): Promise<Awaited<ReturnType<typeof AttachmentObject.FinalizeUpload>>> {
    return (AttachmentObject as any).finalizeUploadInternal(uploadId);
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
  jsCtx.req = { depth: 0, fieldRuleMode: 'skip' };
  jsCtx.identity = { userId: TEST_USER_ID };
  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
  disableRepositoryRecordRuleForDocumentTests();
  disableRepositoryFieldRuleForDocumentTests();
}

async function withDocumentScope<T>(fn: () => Promise<T>): Promise<T> {
  return withContext(
    { activeCompanyId: TEST_COMPANY_ID, enabledCompanyIds: [TEST_COMPANY_ID] } as any,
    async () => {
      ensureDocumentAuthUserStub();
      return fn();
    },
    { merge: false }
  );
}

async function createStoredContent(companyId: string): Promise<string> {
  const row = await StoredContent.Create(
    { Provider: 'db', CompanyId: companyId, BlobData: 'x' } as any,
    ['Id'] as any
  );
  return String((row as any).Id);
}

async function prepareUploadedSession(ownerRecordId: string, fieldName: string): Promise<{ UploadId: string; BusinessRequestId: string }> {
  const businessRequestId = uid('biz_cov');
  const prepared = await AttachmentObject.PrepareUpload({
    OwnerModel: 'auth.User',
    OwnerRecordId: ownerRecordId,
    FieldName: fieldName,
    Operation: 'update',
    BusinessRequestId: businessRequestId,
    ProposedContentType: 'text/plain'});
  const storedContentId = await createStoredContent(TEST_COMPANY_ID);
  await UploadSession.UpdateById(
    prepared.UploadId,
    {
      Status: 'uploaded',
      UploadedSizeBytes: 1,
      UploadedChecksumSha256: EMPTY_SHA256,
      UploadedContentType: 'text/plain',
      UploadedPayloadRef: { kind: 'stored_content', storedContentId }} as any,
    ['Id'] as any
  );
  return { UploadId: prepared.UploadId, BusinessRequestId: businessRequestId };
}

async function markUploaded(uploadId: string, companyId = TEST_COMPANY_ID): Promise<void> {
  const storedContentId = await createStoredContent(companyId);
  await UploadSession.UpdateById(
    uploadId,
    {
      Status: 'uploaded',
      UploadedSizeBytes: 1,
      UploadedChecksumSha256: EMPTY_SHA256,
      UploadedContentType: 'text/plain',
      UploadedPayloadRef: { kind: 'stored_content', storedContentId }} as any,
    ['Id'] as any
  );
}

test('inlined upload coverage: protected seams and finalize reuse partial content', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_cov_proxy');
    const uploadId = await AttachmentContentUploadProxy.CreateUploadSession({
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: 'Avatar',
      Operation: 'update',
      BusinessRequestId: uid('biz_cov_proxy')});
    expect(uploadId).toBeTruthy();

    await markUploaded(uploadId);
    const first = await AttachmentContentUploadProxy.FinalizeUploadInternal(uploadId);
    const replay = await AttachmentContentUploadProxy.FinalizeUploadInternal(uploadId);
    expect(replay.AttachmentContentId).toBe(first.AttachmentContentId);
  });
});

test('inlined upload coverage: finalize rejects stored content company and inactive status', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_cov_finalize');
    const bizA = uid('biz_cov_finalize_a');
    const prepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: 'Avatar',
      Operation: 'update',
      BusinessRequestId: bizA});

    const wrongCompanyStored = await withContext(
      { activeCompanyId: TEST_COMPANY_ID, enabledCompanyIds: [TEST_COMPANY_ID, 'cmp_cov_other'] } as any,
      () => createStoredContent('cmp_cov_other')
    );
    await UploadSession.UpdateById(
      prepared.UploadId,
      {
        Status: 'uploaded',
        UploadedPayloadRef: { kind: 'stored_content', storedContentId: wrongCompanyStored },
        UploadedSizeBytes: 1,
        UploadedChecksumSha256: EMPTY_SHA256,
        UploadedContentType: 'text/plain'} as any,
      ['Id'] as any
    );
    try {
      await AttachmentObject.FinalizeUpload({ UploadId: prepared.UploadId, BusinessRequestId: bizA });
      throw new Error('expected company mismatch');
    } catch (err) {
      expect(['PERMISSION_DENIED', 'NOT_FOUND']).toContain((err as ChoysumError).code);
    }

    const bizB = uid('biz_cov_finalize_b');
    const prepared2 = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: 'Avatar',
      Operation: 'update',
      BusinessRequestId: bizB});
    const inactiveStored = uid('missing_stored');
    await UploadSession.UpdateById(
      prepared2.UploadId,
      {
        Status: 'uploaded',
        UploadedPayloadRef: { kind: 'stored_content', storedContentId: inactiveStored },
        UploadedSizeBytes: 1,
        UploadedChecksumSha256: EMPTY_SHA256,
        UploadedContentType: 'text/plain'} as any,
      ['Id'] as any
    );
    try {
      await AttachmentObject.FinalizeUpload({ UploadId: prepared2.UploadId, BusinessRequestId: bizB });
      throw new Error('expected inactive stored content');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('NOT_FOUND');
    }
  });
});

test('inlined upload coverage: authorize and commit guard rails', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_cov_auth');
    const uploaded = await prepareUploadedSession(ownerRecordId, 'Avatar');
    await AttachmentObject.FinalizeUpload({ UploadId: uploaded.UploadId, BusinessRequestId: uploaded.BusinessRequestId });

    try {
      await AttachmentObject.AuthorizeUploadPut({ UploadId: uploaded.UploadId});
      throw new Error('expected finalized authorize reject');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('UPLOAD_SESSION_FINALIZED');
    }

    const expiredPrepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: 'Avatar',
      Operation: 'update',
      BusinessRequestId: uid('biz_cov_expired')});
    await UploadSession.UpdateById(
      expiredPrepared.UploadId,
      { ExpiresAt: new Date(Date.now() - 60_000), Status: 'prepared' } as any,
      ['Id'] as any
    );
    try {
      await AttachmentObject.AuthorizeUploadPut({ UploadId: expiredPrepared.UploadId});
      throw new Error('expected expired authorize reject');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('UPLOAD_SESSION_EXPIRED');
    }

    const commitBiz = uid('biz_cov_commit_ready');
    const commitReady = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: 'Doc',
      Operation: 'update',
      BusinessRequestId: commitBiz,
      ProposedContentType: 'text/plain'});
    await markUploaded(commitReady.UploadId);
    await AttachmentObject.FinalizeUpload({ UploadId: commitReady.UploadId, BusinessRequestId: commitBiz });

    try {
      await AttachmentObject.CommitUploadPut({
        UploadId: commitReady.UploadId,
        PayloadReceipt: { PayloadId: 'stored_content:abc', SizeBytes: 1, ChecksumSha256: EMPTY_SHA256, ContentType: 'text/plain' }});
      throw new Error('expected commit on finalized reject');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('UPLOAD_SESSION_FINALIZED');
    }

    const badStatusBiz = uid('biz_cov_bad_status');
    const badStatus = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: 'Doc2',
      Operation: 'update',
      BusinessRequestId: badStatusBiz});
    await UploadSession.UpdateById(badStatus.UploadId, { Status: 'finalized' } as any, ['Id'] as any);
    try {
      await AttachmentObject.CommitUploadPut({
        UploadId: badStatus.UploadId,
        PayloadReceipt: { PayloadId: 'stored_content:abc', SizeBytes: 1, ChecksumSha256: EMPTY_SHA256, ContentType: 'text/plain' }});
      throw new Error('expected commit bad status');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('UPLOAD_SESSION_FINALIZED');
    }

    const limitsBiz = uid('biz_cov_limits');
    const limitsPrepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: 'Doc3',
      Operation: 'update',
      BusinessRequestId: limitsBiz,
      ProposedContentType: 'text/plain'});
    await UploadSession.UpdateById(limitsPrepared.UploadId, { MaxUploadBytes: 2, AllowedMimeTypes: ['image/png'] } as any, ['Id'] as any);

    try {
      await AttachmentObject.CommitUploadPut({
        UploadId: limitsPrepared.UploadId,
        PayloadReceipt: { PayloadId: 'stored_content:abc', SizeBytes: 99, ChecksumSha256: EMPTY_SHA256, ContentType: 'text/plain' }});
      throw new Error('expected commit size');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('UPLOAD_TOO_LARGE');
    }

    try {
      await AttachmentObject.CommitUploadPut({
        UploadId: limitsPrepared.UploadId,
        PayloadReceipt: { PayloadId: 'stored_content:abc', SizeBytes: 1, ChecksumSha256: EMPTY_SHA256, ContentType: 'text/plain' }});
      throw new Error('expected commit mime');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('MIME_TYPE_NOT_ALLOWED');
    }

    await UploadSession.UpdateById(
      limitsPrepared.UploadId,
      { ChecksumSha256: 'b'.repeat(64), AllowedMimeTypes: ['text/plain'] } as any,
      ['Id'] as any
    );
    try {
      await AttachmentObject.CommitUploadPut({
        UploadId: limitsPrepared.UploadId,
        PayloadReceipt: { PayloadId: 'stored_content:abc', SizeBytes: 1, ChecksumSha256: EMPTY_SHA256, ContentType: 'text/plain' }});
      throw new Error('expected commit checksum');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('CHECKSUM_MISMATCH');
    }
  });
});

test('inlined upload coverage: finalize expires stale uploaded session', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_cov_expire_finalize');
    const expireBiz = uid('biz_cov_expire_finalize');
    const prepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: 'Avatar',
      Operation: 'update',
      BusinessRequestId: expireBiz});
    const storedContentId = await createStoredContent(TEST_COMPANY_ID);
    await UploadSession.UpdateById(
      prepared.UploadId,
      {
        Status: 'uploaded',
        ExpiresAt: new Date(Date.now() - 60_000),
        UploadedPayloadRef: { kind: 'stored_content', storedContentId },
        UploadedSizeBytes: 1,
        UploadedChecksumSha256: EMPTY_SHA256,
        UploadedContentType: 'text/plain'} as any,
      ['Id'] as any
    );
    try {
      await AttachmentObject.FinalizeUpload({ UploadId: prepared.UploadId, BusinessRequestId: expireBiz });
      throw new Error('expected expired finalize');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('UPLOAD_SESSION_EXPIRED');
    }
  });
});

test('inlined upload coverage: finalize rejects stored-content company drift and commit rejects unknown status', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const biz = uid('biz_cov_stored_company');
    const prepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_cov_stored_company'),
      FieldName: 'Avatar',
      Operation: 'update',
      BusinessRequestId: biz});

    // Create visible stored content, then rewrite CompanyId so load succeeds but company check fails.
    const storedContentId = await createStoredContent(TEST_COMPANY_ID);
    const root: any = (globalThis as any).$choysum ?? {};
    const execute = root.db?.execute?.bind(root.db);
    expect(typeof execute).toBe('function');
    await execute(
      'update document_stored_content set company_id = ? where id = ?',
      JSON.stringify(['cmp_cov_foreign', storedContentId])
    );
    await UploadSession.UpdateById(
      prepared.UploadId,
      {
        Status: 'uploaded',
        UploadedPayloadRef: { kind: 'stored_content', storedContentId },
        UploadedSizeBytes: 1,
        UploadedChecksumSha256: EMPTY_SHA256,
        UploadedContentType: 'text/plain'} as any,
      ['Id'] as any
    );
    try {
      await withContext(
        { activeCompanyId: TEST_COMPANY_ID, enabledCompanyIds: [TEST_COMPANY_ID, 'cmp_cov_foreign'] } as any,
        async () => {
          await AttachmentObject.FinalizeUpload({ UploadId: prepared.UploadId, BusinessRequestId: biz });
        },
        { merge: false }
      );
      throw new Error('expected stored content company mismatch');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('PERMISSION_DENIED');
    }

    const commitBiz = uid('biz_cov_unknown_status');
    const commitPrepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_cov_unknown_status'),
      FieldName: 'Doc',
      Operation: 'update',
      BusinessRequestId: commitBiz,
      ProposedContentType: 'text/plain'});
    await execute(
      'update document_attachment_upload_session set status = ? where id = ?',
      JSON.stringify(['', commitPrepared.UploadId])
    );
    try {
      await AttachmentObject.CommitUploadPut({
        UploadId: commitPrepared.UploadId,
        PayloadReceipt: {
          PayloadId: `sc:${await createStoredContent(TEST_COMPANY_ID)}`,
          SizeBytes: 1,
          ChecksumSha256: EMPTY_SHA256,
          ContentType: 'text/plain'}});
      throw new Error('expected commit unknown status rejection');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    }
  });
});

test('inlined upload coverage: authorize short-circuits when session status is already expired', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const prepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_cov_already_expired'),
      FieldName: 'Avatar',
      Operation: 'update',
      BusinessRequestId: uid('biz_cov_already_expired')});
    await UploadSession.UpdateById(prepared.UploadId, { Status: 'expired' } as any, ['Id'] as any);
    try {
      await AttachmentObject.AuthorizeUploadPut({
        UploadId: prepared.UploadId
      });
      throw new Error('expected already-expired authorize reject');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('UPLOAD_SESSION_EXPIRED');
    }
  });
});

test('inlined upload coverage: branch fallbacks for create op, defaults, and finalize metadata', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    await withDocumentAuthUserStubOverride(
      {
        GetRecordRuleCondition: async (params) => {
          if (String(params?.Model || '').trim().toLowerCase() !== 'auth.user') {
            return { kind: 'false', reason: 'unknown_model' };
          }
          if (params?.Op === 'read' || params?.Op === 'write' || params?.Op === 'create') {
            return { kind: 'true', reason: 'document_test_allow_create' };
          }
          return { kind: 'false', reason: 'document_test_op_denied' };
        }},
      async () => {
      const createPrepared = await AttachmentObject.PrepareUpload({
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_cov_create_op'),
        FieldName: 'Avatar',
        Operation: 'create',
        BusinessRequestId: uid('biz_cov_create_op'),
        ProposedContentType: 'text/plain'});
      const authorized = await AttachmentObject.AuthorizeUploadPut({
        UploadId: createPrepared.UploadId
      } as any);
      expect(authorized.UploadId).toBe(createPrepared.UploadId);
      expect(authorized.AllowedMimeTypes).toBeUndefined();

      await UploadSession.UpdateById(createPrepared.UploadId, { AllowedMimeTypes: ['image/png'] } as any, ['Id'] as any);
      const root: any = (globalThis as any).$choysum ?? {};
      // DB forbids NULL on max_upload_bytes; negative values normalize to undefined → DEFAULT_MAX_UPLOAD_BYTES.
      await root.db.execute(
        'update document_attachment_upload_session set max_upload_bytes = ? where id = ?',
        JSON.stringify([-1, createPrepared.UploadId])
      );
      const withAllowList = await AttachmentObject.AuthorizeUploadPut({
        UploadId: createPrepared.UploadId,
        RequestMeta: { ContentType: 'image/png', ContentLength: 1 }} as any);
      expect(withAllowList.AllowedMimeTypes).toEqual(['image/png']);
      expect(withAllowList.MaxUploadBytes).toBeGreaterThan(0);

      try {
        await AttachmentObject.AuthorizeUploadPut({
          UploadId: createPrepared.UploadId,
          RequestMeta: { ContentType: 'text/plain', ContentLength: 1 }} as any);
        throw new Error('expected mime deny');
      } catch (err) {
        expect((err as ChoysumError).code).toBe('MIME_TYPE_NOT_ALLOWED');
      }

      // Missing contentLength exercises `(normalized.requestMeta.contentLength ?? 0)`.
      await AttachmentObject.AuthorizeUploadPut({
        UploadId: createPrepared.UploadId,
        RequestMeta: { ContentType: 'image/png' }} as any);

      const commitPrepared = await AttachmentObject.PrepareUpload({
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_cov_commit_defaults'),
        FieldName: 'Doc',
        Operation: 'create',
        BusinessRequestId: uid('biz_cov_commit_defaults'),
        ProposedContentType: 'text/plain'});
      await UploadSession.UpdateById(commitPrepared.UploadId, { AllowedMimeTypes: ['text/plain'] } as any, ['Id'] as any);
      await root.db.execute(
        'update document_attachment_upload_session set max_upload_bytes = ? where id = ?',
        JSON.stringify([-1, commitPrepared.UploadId])
      );
      const storedForCommit = await createStoredContent(TEST_COMPANY_ID);
      await AttachmentObject.CommitUploadPut({
        UploadId: commitPrepared.UploadId,
        PayloadReceipt: {
          PayloadId: `sc:${storedForCommit}`,
          SizeBytes: 1,
          ChecksumSha256: EMPTY_SHA256} as any});

      const finalizeBiz = uid('biz_cov_finalize_fallbacks');
      const finalizePrepared = await AttachmentObject.PrepareUpload({
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_cov_finalize_fallbacks'),
        FieldName: 'Doc2',
        Operation: 'update',
        BusinessRequestId: finalizeBiz,
        ProposedContentType: 'application/pdf'});
      const storedId = await createStoredContent(TEST_COMPANY_ID);
      await UploadSession.UpdateById(
        finalizePrepared.UploadId,
        {
          Status: 'uploaded',
          UploadedPayloadRef: { kind: 'stored_content', storedContentId: storedId },
          UploadedSizeBytes: null,
          UploadedChecksumSha256: null,
          ChecksumSha256: 'a'.repeat(64),
          UploadedContentType: null} as any,
        ['Id'] as any
      );
      const finalized = await AttachmentObject.FinalizeUpload({
        UploadId: finalizePrepared.UploadId,
        BusinessRequestId: finalizeBiz});
      expect(finalized.MimeType).toBe('application/pdf');
      expect(finalized.SizeBytes).toBe(0);
      expect(finalized.ChecksumSha256).toBe('a'.repeat(64));

      const emptyMetaBiz = uid('biz_cov_finalize_empty_meta');
      const emptyMetaPrepared = await AttachmentObject.PrepareUpload({
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_cov_finalize_empty_meta'),
        FieldName: 'Doc3',
        Operation: 'update',
        BusinessRequestId: emptyMetaBiz});
      const storedId2 = await createStoredContent(TEST_COMPANY_ID);
      await UploadSession.UpdateById(
        emptyMetaPrepared.UploadId,
        {
          Status: 'uploaded',
          UploadedPayloadRef: { kind: 'stored_content', storedContentId: storedId2 },
          UploadedSizeBytes: null,
          UploadedChecksumSha256: null,
          ChecksumSha256: null,
          UploadedContentType: null,
          ProposedContentType: null} as any,
        ['Id'] as any
      );
      const finalizedEmpty = await AttachmentObject.FinalizeUpload({
        UploadId: emptyMetaPrepared.UploadId,
        BusinessRequestId: emptyMetaBiz});
      expect(finalizedEmpty.MimeType).toBe('application/octet-stream');
      expect(finalizedEmpty.ChecksumSha256).toBe(EMPTY_SHA256);

      const blankStatusBiz = uid('biz_cov_finalize_blank_status');
      const blankStatusPrepared = await AttachmentObject.PrepareUpload({
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_cov_finalize_blank_status'),
        FieldName: 'Doc4',
        Operation: 'update',
        BusinessRequestId: blankStatusBiz});
      await root.db.execute(
        'update document_attachment_upload_session set status = ? where id = ?',
        JSON.stringify(['', blankStatusPrepared.UploadId])
      );
      try {
        await AttachmentObject.FinalizeUpload({
          UploadId: blankStatusPrepared.UploadId,
          BusinessRequestId: blankStatusBiz});
        throw new Error('expected blank status finalize rejection');
      } catch (err) {
        expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
      }

      const mismatchBiz = uid('biz_cov_finalize_blank_biz');
      const mismatchPrepared = await AttachmentObject.PrepareUpload({
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_cov_finalize_blank_biz'),
        FieldName: 'Doc5',
        Operation: 'update',
        BusinessRequestId: mismatchBiz});
      await markUploaded(mismatchPrepared.UploadId);
      await root.db.execute(
        'update document_attachment_upload_session set business_request_id = ? where id = ?',
        JSON.stringify(['', mismatchPrepared.UploadId])
      );
      try {
        await AttachmentObject.FinalizeUpload({
          UploadId: mismatchPrepared.UploadId,
          BusinessRequestId: uid('biz_cov_finalize_blank_biz_other')});
        throw new Error('expected blank businessRequestId mismatch');
      } catch (err) {
        expect((err as ChoysumError).code).toBe('IDEMPOTENCY_KEY_REUSED');
      }

      const inactiveStoredBiz = uid('biz_cov_inactive_status_empty');
      const inactivePrepared = await AttachmentObject.PrepareUpload({
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_cov_inactive_status_empty'),
        FieldName: 'Doc6',
        Operation: 'update',
        BusinessRequestId: inactiveStoredBiz});
      const inactiveStored = uid('missing_stored_empty');
      await UploadSession.UpdateById(
        inactivePrepared.UploadId,
        {
          Status: 'uploaded',
          UploadedPayloadRef: { kind: 'stored_content', storedContentId: inactiveStored },
          UploadedSizeBytes: 1,
          UploadedChecksumSha256: EMPTY_SHA256,
          UploadedContentType: 'text/plain'} as any,
        ['Id'] as any
      );
      try {
        await AttachmentObject.FinalizeUpload({
          UploadId: inactivePrepared.UploadId,
          BusinessRequestId: inactiveStoredBiz});
        throw new Error('expected missing stored content rejection');
      } catch (err) {
        expect(['NOT_FOUND', 'FAILED_PRECONDITION']).toContain((err as ChoysumError).code);
      }

      // Empty contentType fallback: clear proposed type so authorize/commit see falsy contentType.
      await root.db.execute(
        'update document_attachment_upload_session set proposed_content_type = ? where id = ?',
        JSON.stringify(['', createPrepared.UploadId])
      );
      try {
        await AttachmentObject.AuthorizeUploadPut({
          UploadId: createPrepared.UploadId,
          RequestMeta: { ContentLength: 1 }} as any);
        throw new Error('expected empty contentType mime deny on authorize');
      } catch (err) {
        expect((err as ChoysumError).code).toBe('MIME_TYPE_NOT_ALLOWED');
      }

      try {
        await AttachmentObject.CommitUploadPut({
          UploadId: createPrepared.UploadId,
          PayloadReceipt: {
            PayloadId: `sc:${await createStoredContent(TEST_COMPANY_ID)}`,
            SizeBytes: 1,
            ChecksumSha256: EMPTY_SHA256} as any});
        throw new Error('expected empty contentType mime reject on commit');
      } catch (err) {
        expect((err as ChoysumError).code).toBe('MIME_TYPE_NOT_ALLOWED');
      }

      // Finalize with operation=create covers the create ternary in finalizeUpload.
      const createFinalizeBiz = uid('biz_cov_finalize_create_op');
      const createFinalizePrepared = await AttachmentObject.PrepareUpload({
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_cov_finalize_create_op'),
        FieldName: 'Avatar',
        Operation: 'create',
        BusinessRequestId: createFinalizeBiz,
        ProposedContentType: 'text/plain'});
      const createFinalizeStored = await createStoredContent(TEST_COMPANY_ID);
      await UploadSession.UpdateById(
        createFinalizePrepared.UploadId,
        {
          Status: 'uploaded',
          UploadedPayloadRef: { kind: 'stored_content', storedContentId: createFinalizeStored },
          UploadedSizeBytes: 1,
          UploadedChecksumSha256: EMPTY_SHA256,
          UploadedContentType: 'text/plain'} as any,
        ['Id'] as any
      );
      const createFinalized = await AttachmentObject.FinalizeUpload({
        UploadId: createFinalizePrepared.UploadId,
        BusinessRequestId: createFinalizeBiz});
      expect(createFinalized.MimeType).toBe('text/plain');
      }
    );
  });
});

test('inlined owner auth coverage: probe and expr scope denials', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    expect(await documentProbeOwnerRecordForTest('bind', 'auth.User', TEST_USER_ID)).toBe(true);
    expect(await documentProbeOwnerRecordForTest('bind', 'auth.User', uid('missing_owner'))).toBe(false);
    expect(
      await documentProbeOwnerRecordForTest('bind', 'auth.User', TEST_USER_ID, ['Id', '=', uid('expr_miss')] as any)
    ).toBe(false);

    await withDocumentAuthUserStubOverride(
      {
        GetRecordRuleCondition: async () => ({
          kind: 'expr',
          expr: ['Id', '=', uid('rr_expr_block')],
          reason: 'document_test_expr_deny'})},
      async () => {
        try {
          await assertOwnerWriteAuthorization({
            stage: 'bind',
            ownerModel: 'auth.User',
            ownerRecordId: TEST_USER_ID,
            fieldName: 'Avatar',
            operation: 'update',
            companyId: TEST_COMPANY_ID,
            companyIds: [TEST_COMPANY_ID],
            userId: TEST_USER_ID});
          throw new Error('expected expr write scope deny');
        } catch (err) {
          expect((err as ChoysumError).code).toBe('PERMISSION_DENIED');
        }

        try {
          await assertOwnerReadAuthorization({
            stage: 'descriptor',
            ownerModel: 'auth.User',
            ownerRecordId: TEST_USER_ID,
            fieldName: 'Avatar',
            companyId: TEST_COMPANY_ID,
            companyIds: [TEST_COMPANY_ID],
            userId: TEST_USER_ID});
          throw new Error('expected expr read scope deny');
        } catch (err) {
          expect((err as ChoysumError).code).toBe('PERMISSION_DENIED');
        }
      }
    );
  });
});
