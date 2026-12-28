// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getCurrentReq, withContext } from '@/core/service/api/context';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { ChoysumError } from '@/core/service/error';
import AttachmentObject from '../models/attachment';
import { garbageCollectUnboundAttachments } from '../models/_attachment_gc';
import UploadSession from '../models/upload_session';
import StoredContent from '../models/stored_content';
import {
  assertTrustedDocumentWrite,
  isTrustedDocumentWrite,
  withTrustedDocumentWrite,
} from '../models/_trusted_write';
import {
  assertOwnerReadAuthorization,
  assertOwnerWriteAuthorization,
  documentProbeOwnerRecordForTest,
} from '../models/_owner_authorization';
import {
  ensureDocumentAuthUserStub,
  disableRepositoryFieldRuleForDocumentTests,
  disableRepositoryRecordRuleForDocumentTests,
  withDocumentAuthUserStubOverride,
} from './_owner_auth_test_fixtures';

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');

const TEST_COMPANY_ID = 'cmp_document_test';
const TEST_USER_ID = 'usr_document_test';
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

class AttachmentUploadProxy extends AttachmentObject {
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
    const uploadId = await AttachmentUploadProxy.CreateUploadSession({
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: 'Avatar',
      Operation: 'update',
      BusinessRequestId: uid('biz_cov_proxy')});
    expect(uploadId).toBeTruthy();

    await markUploaded(uploadId);
    const first = await AttachmentUploadProxy.FinalizeUploadInternal(uploadId);
    const replay = await AttachmentUploadProxy.FinalizeUploadInternal(uploadId);
    expect(replay.AttachmentId).toBe(first.AttachmentId);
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
      'update document_upload_session set status = ? where id = ?',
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
        'update document_upload_session set max_upload_bytes = ? where id = ?',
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
        'update document_upload_session set max_upload_bytes = ? where id = ?',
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
        'update document_upload_session set status = ? where id = ?',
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
        'update document_upload_session set business_request_id = ? where id = ?',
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
        'update document_upload_session set proposed_content_type = ? where id = ?',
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

test('inlined trusted-write coverage: rejects interactive CRUD and allows workflow wrappers', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const req = getCurrentReq() as Record<string, unknown>;
    const previousDepth = req.__documentTrustInternalWriteDepth;
    delete req.__documentTrustInternalWriteDepth;
    try {
      expect(isTrustedDocumentWrite()).toBe(false);
      try {
        assertTrustedDocumentWrite();
        throw new Error('expected trusted-write rejection');
      } catch (err) {
        expect((err as ChoysumError).code).toBe('WRITE_FORBIDDEN');
      }
      try {
        await StoredContent.Create({ Provider: 'db', CompanyId: TEST_COMPANY_ID } as any, ['Id'] as any);
        throw new Error('expected stored content create rejection');
      } catch (err) {
        expect((err as ChoysumError).code).toBe('WRITE_FORBIDDEN');
      }
    } finally {
      req.__documentTrustInternalWriteDepth = previousDepth ?? 1;
    }

    const storedId = await createStoredContent(TEST_COMPANY_ID);
    await StoredContent.CreateMany([{ Provider: 'db', CompanyId: TEST_COMPANY_ID, BlobData: 'many' }] as any, ['Id'] as any);
    await StoredContent.Update(['Id', '=', storedId] as any, { BlobData: 'y' } as any, ['Id'] as any);
    await StoredContent.UpdateById(storedId, { BlobData: 'z' } as any, ['Id'] as any);
    const storedMany = await StoredContent.Search(['Id', '=', storedId] as any, { limit: 1, fields: ['Id', 'DisplayName'] } as any);
    expect(storedMany.length).toBe(1);

    const content = await AttachmentObject.Create(
      {
        StoredContentId: storedId,
        SizeBytes: 1,
        MimeType: 'text/plain',
        ChecksumSha256: EMPTY_SHA256,
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    const contentId = String((content as any).Id);
    await AttachmentObject.CreateMany(
      [
        {
          StoredContentId: storedId,
          SizeBytes: 1,
          MimeType: 'text/plain',
          ChecksumSha256: EMPTY_SHA256,
          CompanyId: TEST_COMPANY_ID},
      ] as any,
      ['Id'] as any
    );
    await AttachmentObject.Update(['Id', '=', contentId] as any, { MimeType: 'text/plain' } as any, ['Id'] as any);
    await AttachmentObject.UpdateById(contentId, { SizeBytes: 1 } as any, ['Id'] as any);
    await AttachmentObject.Delete(['Id', '=', contentId] as any);

    const extraContent = await AttachmentObject.Search(['StoredContentId', '=', storedId] as any, { limit: 10 } as any);
    for (const row of extraContent) {
      await AttachmentObject.DeleteById(String((row as any).Id));
    }

    const session = await UploadSession.Create(
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: TEST_USER_ID,
        FieldName: 'Avatar',
        Operation: 'update',
        IssuerUserId: TEST_USER_ID,
        BusinessRequestId: uid('session_cov'),
        MaxUploadBytes: 1024,
        RequiredChecksumAlgorithm: 'sha256',
        Status: 'prepared',
        CompanyId: TEST_COMPANY_ID,
        ExpiresAt: new Date(Date.now() + 60_000)} as any,
      ['Id'] as any
    );
    const sessionId = String((session as any).Id);
    await UploadSession.CreateMany(
      [
        {
          OwnerModel: 'auth.User',
          OwnerRecordId: TEST_USER_ID,
          FieldName: 'Banner',
          Operation: 'update',
          IssuerUserId: TEST_USER_ID,
          BusinessRequestId: uid('session_cov_many'),
          MaxUploadBytes: 1024,
          RequiredChecksumAlgorithm: 'sha256',
          Status: 'prepared',
          CompanyId: TEST_COMPANY_ID,
          ExpiresAt: new Date(Date.now() + 60_000)},
      ] as any,
      ['Id'] as any
    );
    await UploadSession.Update(['Id', '=', sessionId] as any, { Status: 'prepared' } as any, ['Id'] as any);
    await UploadSession.Delete(['Id', '=', sessionId] as any);
    const leftoverSessions = await UploadSession.Search(['CompanyId', '=', TEST_COMPANY_ID] as any, { limit: 20 } as any);
    for (const row of leftoverSessions) {
      await UploadSession.DeleteById(String((row as any).Id));
    }

    const bindingContentId = await (async () => {
      const stored = await createStoredContent(TEST_COMPANY_ID);
      const created = await AttachmentObject.Create(
        {
          StoredContentId: stored,
          SizeBytes: 1,
          MimeType: 'text/plain',
          ChecksumSha256: EMPTY_SHA256,
          CompanyId: TEST_COMPANY_ID} as any,
        ['Id'] as any
      );
      return String((created as any).Id);
    })();
    await AttachmentObject.UpdateById(
      bindingContentId,
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: TEST_USER_ID,
        FieldName: 'Avatar',
      } as any,
      ['Id'] as any
    );
    await AttachmentObject.CreateMany(
      [
        {
          StoredContentId: (
            await AttachmentObject.Search(['Id', '=', bindingContentId] as any, {
              limit: 1,
              fields: ['Id', 'StoredContentId'] as any} as any)
          )[0]?.StoredContentId,
          SizeBytes: 1,
          MimeType: 'text/plain',
          ChecksumSha256: EMPTY_SHA256,
          OwnerModel: 'auth.User',
          OwnerRecordId: TEST_USER_ID,
          FieldName: 'Banner',
          CompanyId: TEST_COMPANY_ID},
      ] as any,
      ['Id'] as any
    );
    await AttachmentObject.Update(['Id', '=', bindingContentId] as any, { DisplayFileName: 'avatar.txt' } as any, ['Id'] as any);
    await AttachmentObject.DeleteById(bindingContentId);
    const leftoverBindings = await AttachmentObject.Search(['OwnerRecordId', '=', TEST_USER_ID] as any, { limit: 10 } as any);
    for (const row of leftoverBindings) {
      await AttachmentObject.Delete(['Id', '=', String((row as any).Id)] as any);
    }
    await StoredContent.Delete(['CompanyId', '=', TEST_COMPANY_ID] as any);
    const leftoverStored = await StoredContent.Search(['CompanyId', '=', TEST_COMPANY_ID] as any, { limit: 20 } as any);
    for (const row of leftoverStored) {
      await StoredContent.DeleteById(String((row as any).Id));
    }
    const disposableStoredId = await createStoredContent(TEST_COMPANY_ID);
    await StoredContent.DeleteById(disposableStoredId);
  });
});

test('inlined trusted-write coverage: unbound depth tracks writes without a request bag', async () => {
  resetRequestContext();
  const root: any = (globalThis as any).$choysum;
  const previousReq = root.request.context.req;
  delete root.request.context.req;
  try {
    expect(isTrustedDocumentWrite()).toBe(false);
    await withTrustedDocumentWrite(async () => {
      expect(isTrustedDocumentWrite()).toBe(true);
    });
    expect(isTrustedDocumentWrite()).toBe(false);
  } finally {
    root.request.context.req = previousReq;
  }
});

test('inlined GC coverage: expire sessions, reuse content, and sweep orphan stored payloads', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const expiredPrepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: TEST_USER_ID,
      FieldName: 'Avatar',
      Operation: 'update',
      BusinessRequestId: uid('biz_gc_expire')});
    await UploadSession.UpdateById(
      expiredPrepared.UploadId,
      { ExpiresAt: new Date(Date.now() - 60_000), Status: 'prepared' } as any,
      ['Id'] as any
    );

    const first = await prepareUploadedSession(uid('owner_gc_reuse'), 'Avatar');
    const finalized = await AttachmentObject.FinalizeUpload({
      UploadId: first.UploadId,
      BusinessRequestId: first.BusinessRequestId});
    const contentRows = await AttachmentObject.Search(['Id', '=', finalized.AttachmentId] as any, {
      limit: 1,
      fields: ['Id', 'StoredContentId', 'MimeType', 'SizeBytes', 'ChecksumSha256'] as any} as any);
    const storedContentId = normalizeRefId((contentRows[0] as any)?.StoredContentId) ?? '';
    expect(storedContentId).toBeTruthy();

    const secondBiz = uid('biz_gc_reuse_second');
    const second = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_gc_reuse_second'),
      FieldName: 'Avatar',
      Operation: 'update',
      BusinessRequestId: secondBiz,
      ProposedContentType: 'text/plain',
      ProposedSizeBytes: 1});
    await UploadSession.UpdateById(
      second.UploadId,
      {
        Status: 'uploaded',
        UploadedSizeBytes: 1,
        UploadedChecksumSha256: EMPTY_SHA256,
        UploadedContentType: 'text/plain',
        UploadedPayloadRef: { kind: 'stored_content', storedContentId }} as any,
      ['Id'] as any
    );
    const reused = await AttachmentObject.FinalizeUpload({
      UploadId: second.UploadId,
      BusinessRequestId: secondBiz});
    expect(reused.AttachmentId).not.toBe(finalized.AttachmentId);
    const reusedRows = await AttachmentObject.Search(['Id', '=', reused.AttachmentId] as any, {
      limit: 1,
      fields: ['Id', 'StoredContentId'] as any} as any);
    expect(normalizeRefId((reusedRows[0] as any)?.StoredContentId)).toBe(storedContentId);

    const orphanA = await createStoredContent(TEST_COMPANY_ID);
    const orphanB = await createStoredContent(TEST_COMPANY_ID);
    expect(orphanA && orphanB).toBeTruthy();

    const envRoot: any = globalThis as any;
    const envKey = '__choysumBackendEnv';
    const prevEnv = envRoot[envKey] && typeof envRoot[envKey] === 'object' ? { ...envRoot[envKey] } : {};
    envRoot[envKey] = { ...prevEnv, CHOYSUM_DOCUMENT_GC_BATCH_SIZE: 1 };

    const root: any = (globalThis as any).$choysum ?? {};

    const originalSessionSearch = UploadSession.Search.bind(UploadSession);
    const originalStoredSearch = StoredContent.Search.bind(StoredContent);
    let sessionSearchCalls = 0;
    (UploadSession as any).Search = async (condition: unknown, options?: unknown) => {
      sessionSearchCalls += 1;
      if (sessionSearchCalls === 1) return [{}];
      return originalSessionSearch(condition as any, options as any);
    };

    const previousStorage = root.document;
    const hasStorage = Object.prototype.hasOwnProperty.call(root, 'document');
    let deleteMode: 'not_found' | 'boom' | 'ok' = 'not_found';
    root.document = {
      ...(previousStorage && typeof previousStorage === 'object' ? previousStorage : {}),
      deleteStoredContent: async () => {
        if (deleteMode === 'not_found') {
          const err: any = new Error('stored content not found');
          err.status = 404;
          throw err;
        }
        if (deleteMode === 'boom') throw new Error('stored content delete failed');
      }};

    try {
      const future = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
      const expired = await UploadSession.garbageCollectExpired(future);
      expect(expired.expiredCount).toBeGreaterThanOrEqual(0);

      deleteMode = 'not_found';
      const gcNotFound = await AttachmentObject.RunGarbageCollection(future);
      expect(Number((gcNotFound as any)?.storedContents?.deletedCount || 0)).toBeGreaterThanOrEqual(1);

      const orphanC = await createStoredContent(TEST_COMPANY_ID);
      expect(orphanC).toBeTruthy();
      deleteMode = 'boom';
      const gcBoom = await AttachmentObject.RunGarbageCollection(future);
      expect(Number((gcBoom as any)?.storedContents?.skippedCount || 0)).toBeGreaterThanOrEqual(1);

      (StoredContent as any).Search = async () => [{}];
      try {
        await AttachmentObject.RunGarbageCollection(future);
        throw new Error('expected missing stored content id abort');
      } catch (err) {
        expect(String((err as Error).message || err)).toMatch(/missing a valid Id/);
      }
    } finally {
      (UploadSession as any).Search = originalSessionSearch;
      (StoredContent as any).Search = originalStoredSearch;
      if (Object.keys(prevEnv).length) envRoot[envKey] = prevEnv;
      else delete envRoot[envKey];
      if (hasStorage) root.document = previousStorage;
      else delete root.document;
    }
  });
});

test('inlined GC coverage: orphan sweep keeps payloads for unexpired upload sessions', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const envRoot: any = globalThis as any;
    const envKey = '__choysumBackendEnv';
    const prevEnv = envRoot[envKey] && typeof envRoot[envKey] === 'object' ? { ...envRoot[envKey] } : {};
    envRoot[envKey] = {
      ...prevEnv,
      CHOYSUM_DOCUMENT_GC_BATCH_SIZE: 1,
      CHOYSUM_DOCUMENT_ATTACHMENT_UNBOUND_OBJECT_GRACE_SECONDS: 60};

    try {
      const first = await prepareUploadedSession(uid('owner_gc_live_session_a'), 'Avatar');
      const second = await prepareUploadedSession(uid('owner_gc_live_session_b'), 'Banner');
      const firstRows = await UploadSession.Search(['Id', '=', first.UploadId] as any, {
        limit: 1,
        fields: ['Id', 'UploadedPayloadRef'] as any} as any);
      const secondRows = await UploadSession.Search(['Id', '=', second.UploadId] as any, {
        limit: 1,
        fields: ['Id', 'UploadedPayloadRef'] as any} as any);
      const firstStoredId = normalizeRefId((firstRows[0] as any)?.UploadedPayloadRef?.storedContentId) ?? '';
      const secondStoredId = normalizeRefId((secondRows[0] as any)?.UploadedPayloadRef?.storedContentId) ?? '';
      expect(firstStoredId && secondStoredId).toBeTruthy();

      const prepared = await AttachmentObject.PrepareUpload({
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_gc_live_session_prepared'),
        FieldName: 'Avatar',
        Operation: 'update',
        BusinessRequestId: uid('biz_gc_live_prepared')});
      expect(prepared.UploadId).toBeTruthy();

      const gcNow = new Date(Date.now() + 120_000).toISOString();
      await AttachmentObject.RunGarbageCollection(gcNow);

      const remainingFirst = await StoredContent.Search(['Id', '=', firstStoredId] as any, { limit: 1 } as any);
      const remainingSecond = await StoredContent.Search(['Id', '=', secondStoredId] as any, { limit: 1 } as any);
      expect(remainingFirst.length).toBe(1);
      expect(remainingSecond.length).toBe(1);

      const originalSearch = UploadSession.Search.bind(UploadSession);
      (UploadSession as any).Search = async (condition: unknown, options?: { fields?: unknown }) => {
        const fields = Array.isArray(options?.fields) ? options.fields : [];
        if (fields.includes('UploadedPayloadRef') && fields.includes('Id') && fields.length === 2) {
          return [{}];
        }
        return originalSearch(condition as any, options as any);
      };
      try {
        await AttachmentObject.RunGarbageCollection(gcNow);
        throw new Error('expected missing upload session id abort');
      } catch (err) {
        expect(String((err as Error).message || err)).toMatch(/missing a valid Id/);
      } finally {
        (UploadSession as any).Search = originalSearch;
      }
    } finally {
      if (Object.keys(prevEnv).length) envRoot[envKey] = prevEnv;
      else delete envRoot[envKey];
    }
  });
});

test('inlined download coverage: missing stored content row is not found', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_missing_stored');
    const uploaded = await prepareUploadedSession(ownerRecordId, 'Avatar');
    const finalized = await AttachmentObject.FinalizeUpload({
      UploadId: uploaded.UploadId,
      BusinessRequestId: uploaded.BusinessRequestId,
    });
    await AttachmentObject.Bind({
      AttachmentId: finalized.AttachmentId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: 'Avatar',
      MutationId: uid('mutation_missing_stored'),
    });
    const originalStoredSearch = StoredContent.Search.bind(StoredContent);
    (StoredContent as any).Search = async () => [];
    try {
      await AttachmentObject.ResolveDownloadContent({ AttachmentId: finalized.AttachmentId });
      throw new Error('expected missing stored content');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('NOT_FOUND');
    } finally {
      (StoredContent as any).Search = originalStoredSearch;
    }
  });
});

test('inlined GC coverage: unbound sweep skips candidates without Id', async () => {
  let searches = 0;
  const result = await garbageCollectUnboundAttachments({
    Search: async () => {
      searches += 1;
      if (searches > 1) return [];
      return [
        { StoredContentId: 'stored-missing-id' },
        {
          Id: 'att-gc-skip-attached',
          OwnerRecordId: 'owner-1',
          UpdatedAt: '2000-01-01T00:00:00.000Z',
        },
      ];
    },
    UpdateById: async () => undefined,
    DeleteById: async () => undefined,
  });
  expect(result.scannedCount).toBe(2);
  expect(result.skippedCount).toBe(2);
  expect(result.deletedCount).toBe(0);
});

test('inlined finalize coverage: lost claim returns in-progress or existing attachment', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_finalize_claim');
    const uploaded = await prepareUploadedSession(ownerRecordId, 'Avatar');
    const originalUpdate = UploadSession.Update.bind(UploadSession);
    const originalSearch = UploadSession.Search.bind(UploadSession);

    let searchCalls = 0;
    (UploadSession as any).Update = async () => [];
    (UploadSession as any).Search = async (condition: unknown, options?: unknown) => {
      searchCalls += 1;
      const rows = await originalSearch(condition as any, options as any);
      if (searchCalls <= 2) return rows;
      return rows.map((row: any) => ({ ...row, Status: 'finalized', AttachmentId: null }));
    };
    try {
      await AttachmentObject.FinalizeUpload({
        UploadId: uploaded.UploadId,
        BusinessRequestId: uploaded.BusinessRequestId,
      });
      throw new Error('expected finalize in progress');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    } finally {
      (UploadSession as any).Update = originalUpdate;
      (UploadSession as any).Search = originalSearch;
    }

    const uploadedLost = await prepareUploadedSession(ownerRecordId, 'Doc');
    searchCalls = 0;
    (UploadSession as any).Update = async () => [];
    (UploadSession as any).Search = async (condition: unknown, options?: unknown) => {
      searchCalls += 1;
      return originalSearch(condition as any, options as any);
    };
    try {
      await AttachmentObject.FinalizeUpload({
        UploadId: uploadedLost.UploadId,
        BusinessRequestId: uploadedLost.BusinessRequestId,
      });
      throw new Error('expected finalize claim lost while still uploaded');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    } finally {
      (UploadSession as any).Update = originalUpdate;
      (UploadSession as any).Search = originalSearch;
    }

    const uploadedReady = await prepareUploadedSession(ownerRecordId, 'Doc2');
    const finalized = await AttachmentObject.FinalizeUpload({
      UploadId: uploadedReady.UploadId,
      BusinessRequestId: uploadedReady.BusinessRequestId,
    });
    searchCalls = 0;
    (UploadSession as any).Update = async () => [];
    (UploadSession as any).Search = async (condition: unknown, options?: unknown) => {
      searchCalls += 1;
      const rows = await originalSearch(condition as any, options as any);
      if (String((rows[0] as any)?.Id || '') !== uploadedReady.UploadId) return rows;
      if (searchCalls <= 2) {
        return rows.map((row: any) => ({ ...row, Status: 'uploaded', AttachmentId: null }));
      }
      return rows.map((row: any) => ({ ...row, Status: 'finalized', AttachmentId: finalized.AttachmentId }));
    };
    try {
      const replay = await AttachmentObject.FinalizeUpload({
        UploadId: uploadedReady.UploadId,
        BusinessRequestId: uploadedReady.BusinessRequestId,
      });
      expect(replay.AttachmentId).toBe(finalized.AttachmentId);
    } finally {
      (UploadSession as any).Update = originalUpdate;
      (UploadSession as any).Search = originalSearch;
    }

    const uploadedFail = await prepareUploadedSession(ownerRecordId, 'Doc3');
    const originalCreate = AttachmentObject.Create.bind(AttachmentObject);
    (AttachmentObject as any).Create = async () => {
      throw new Error('finalize create boom');
    };
    try {
      await AttachmentObject.FinalizeUpload({
        UploadId: uploadedFail.UploadId,
        BusinessRequestId: uploadedFail.BusinessRequestId,
      });
      throw new Error('expected finalize create failure');
    } catch (err) {
      expect(String((err as Error).message || err)).toMatch(/finalize create boom/);
    } finally {
      (AttachmentObject as any).Create = originalCreate;
    }
  });
});

test('inlined unbind coverage: non-not-found attachment load errors propagate', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const originalSearch = AttachmentObject.Search.bind(AttachmentObject);
    (AttachmentObject as any).Search = async () => {
      throw Object.assign(new Error('attachment search failed'), { code: 'INTERNAL' });
    };
    try {
      await AttachmentObject.Unbind({
        AttachmentId: 'bnd-missing',
        MutationId: uid('mutation_unbind_search_fail'),
        Reason: 'other'});
      throw new Error('expected unbind search failure');
    } catch (err) {
      expect(String((err as Error).message || err)).toMatch(/attachment search failed/);
    } finally {
      (AttachmentObject as any).Search = originalSearch;
    }
  });
});
