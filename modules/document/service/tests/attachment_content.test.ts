// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext } from '@/core/service/api/context';
import { ChoysumError } from '@/core/service/error';
import { normalizeRefId } from '@/core/service/utils/normalization';
import AttachmentObject from '../models/attachment_content';
import AttachmentBinding from '../models/attachment_binding';
import UploadSession from '../models/attachment_upload_session';
import StoredContent from '../models/stored_content';
import {
  ensureDocumentAuthUserStub,
  disableRepositoryRecordRuleForDocumentTests,
  disableRepositoryFieldRuleForDocumentTests,
  restoreDocumentOwnerAuthFixtures} from './_owner_auth_test_fixtures';

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');

const TEST_COMPANY_ID = 'cmp_document_test';
const TEST_USER_ID = 'usr_document_test';
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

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

async function withScope<T>(companyId: string, userId: string, fn: () => Promise<T>): Promise<T> {
  return withContext(
    {
      activeCompanyId: companyId,
      enabledCompanyIds: [companyId]} as any,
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

async function markSessionUploaded(uploadId: string, contentType = 'text/plain', companyId = TEST_COMPANY_ID): Promise<void> {
  const storedContentId = await createStoredContentRecord({
    companyId,
    backend: 'db',
    dbPayload: ''});

  await UploadSession.UpdateById(
    uploadId,
    {
      Status: 'uploaded',
      UploadedSizeBytes: 0,
      UploadedChecksumSha256: EMPTY_SHA256,
      UploadedContentType: contentType,
      UploadedPayloadRef: {
        kind: 'stored_content',
        storedContentId}} as any,
    ['Id'] as any
  );
}

function futureNowISO(daysAhead = 2): string {
  return new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000).toISOString();
}

async function createActiveAttachmentObjectRecord(input: {
  companyId: string;
  backend: 'db' | 's3';
  sizeBytes: number;
  mimeType: string;
  checksumSha256?: string;
  dbPayload?: string;
  bucket?: string;
  documentKey?: string;
}): Promise<string> {
  const checksumSha256 = input.checksumSha256 ?? EMPTY_SHA256;

  const storedContentId = await createStoredContentRecord({
    companyId: input.companyId,
    backend: input.backend,
    dbPayload: input.dbPayload,
    bucket: input.bucket,
    documentKey: input.documentKey});

  const created = await AttachmentObject.Create(
    {
      StoredContentId: storedContentId,
      SizeBytes: input.sizeBytes,
      MimeType: input.mimeType,
      ChecksumSha256: checksumSha256,
      CompanyId: input.companyId} as any,
    ['Id'] as any
  );

  const objectId = String((created as any)?.Id || '').trim();
  if (!objectId) {
    throw new Error('failed to create attachment content fixture');
  }

  return objectId;
}

async function createStoredContentRecord(input: {
  companyId: string;
  backend: 'db' | 's3';
  dbPayload?: string;
  bucket?: string;
  documentKey?: string;
}): Promise<string> {
  const storedPayload: Record<string, unknown> = {
    Provider: input.backend,
    CompanyId: input.companyId};
  if (input.backend === 's3') {
    storedPayload.LocatorJson = {
      bucket: input.bucket ?? 'choysum-attachments-test',
      key: input.documentKey ?? `s3/test/${uid('obj')}`};
  } else if (input.dbPayload !== undefined && input.dbPayload !== '') {
    storedPayload.BlobData = input.dbPayload;
  }

  const stored = await StoredContent.Create(storedPayload as any, ['Id'] as any);
  const storedContentId = String((stored as any)?.Id || '').trim();
  if (!storedContentId) {
    throw new Error('failed to create stored content fixture');
  }

  return storedContentId;
}

async function loadAttachmentObjectById(objectId: string): Promise<any> {
  const rows = await AttachmentObject.Search(
    ['Id', '=', objectId] as any,
    {
      limit: 1,
      fields: ['Id', 'StoredContentId', 'MetadataJson'] as any} as any
  );
  expect(rows.length).toBe(1);

  const objectRecord = rows[0] as any;
  const storedContentId = normalizeRefId(objectRecord?.StoredContentId) ?? '';
  expect(storedContentId).toBeTruthy();

  const storedRows = await StoredContent.Search(
    ['Id', '=', storedContentId] as any,
    {
      limit: 1,
      fields: ['Id', 'Provider', 'BlobData', 'LocatorJson'] as any} as any
  );
  expect(storedRows.length).toBe(1);

  const stored = storedRows[0] as any;
  return {
    ...objectRecord,
    StoredContentId: storedContentId,
    Backend: stored?.Provider,
    BlobData: stored?.BlobData,
    LocatorJson: stored?.LocatorJson,
    };
}

function cleanupStateOf(record: any): Record<string, any> {
  const metadata = (record?.MetadataJson as Record<string, any> | undefined) ?? {};
  const cleanup = metadata.cleanup;
  if (!cleanup || typeof cleanup !== 'object' || Array.isArray(cleanup)) {
    return {};
  }
  return cleanup as Record<string, any>;
}

test('document.attachment_object: PrepareUpload rejects unauthenticated and creates no upload session', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const businessRequestId = uid('biz_prepare_unauth');
    const jsCtx = ensureRequestContext();
    jsCtx.identity = {};

    try {
      await AttachmentObject.PrepareUpload({
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_no_auth'),
        FieldName: 'Avatar',
        Operation: 'update',
        BusinessRequestId: businessRequestId});
      throw new Error('expected unauthenticated error');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('UNAUTHENTICATED');
    }

    const sessions = await UploadSession.Search(['BusinessRequestId', '=', businessRequestId] as any, { limit: 1 } as any);
    expect(sessions.length).toBe(0);
  });
});

test('document.attachment_object: PrepareUpload rejects when owner write authorization denies', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const businessRequestId = uid('biz_prepare_owner_denied');
    try {
      await AttachmentObject.PrepareUpload({
        OwnerModel: 'unknown.Model',
        OwnerRecordId: uid('owner_unknown_model'),
        FieldName: 'Avatar',
        Operation: 'update',
        BusinessRequestId: businessRequestId});
      throw new Error('expected owner authorization denied error');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('PERMISSION_DENIED');
      expect(oe.metadata?.stage).toBe('prepare');
    }

    const sessions = await UploadSession.Search(['BusinessRequestId', '=', businessRequestId] as any, { limit: 1 } as any);
    expect(sessions.length).toBe(0);
  });
});

test('document.attachment_object: PrepareUpload replays same uploadId for same businessRequestId', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const req = {
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner'),
      FieldName: 'Avatar',
      Operation: 'update' as const,
      BusinessRequestId: uid('biz_prepare_replay'),
      ProposedFileName: 'avatar.png',
      ProposedContentType: 'image/png',
      ProposedSizeBytes: 12};

    const first = await AttachmentObject.PrepareUpload(req);
    const replay = await AttachmentObject.PrepareUpload(req);

    expect(first.UploadId).toBeTruthy();
    expect(replay.UploadId).toBe(first.UploadId);
    expect(first.UploadTarget.Url).toBe(`/_document/uploads/${first.UploadId}`);
    expect(first.UploadTarget.Method).toBe('PUT');
  });
});

test('document.attachment_object: PrepareUpload idempotency key is isolated by company and issuer', async () => {
  resetRequestContext();
  const businessRequestId = uid('biz_prepare_scope');

  const req = {
    OwnerModel: 'auth.User',
    OwnerRecordId: uid('owner_scope'),
    FieldName: 'Avatar',
    Operation: 'update' as const,
    BusinessRequestId: businessRequestId};

  const first = await withScope('cmp_scope_a', 'usr_scope_a', async () => AttachmentObject.PrepareUpload(req));
  const second = await withScope('cmp_scope_b', 'usr_scope_b', async () => AttachmentObject.PrepareUpload(req));

  expect(first.UploadId).toBeTruthy();
  expect(second.UploadId).toBeTruthy();
  expect(second.UploadId).not.toBe(first.UploadId);
});

test('document.attachment_object: AuthorizeUploadPut rejects caller mismatch', async () => {
  resetRequestContext();
  const prepared = await withDocumentScope(async () => {
    return AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_authorize_mismatch'),
      FieldName: 'Avatar',
      Operation: 'update',
      BusinessRequestId: uid('biz_authorize_mismatch'),
    });
  });

  await withScope(TEST_COMPANY_ID, uid('usr_mismatch'), async () => {
    try {
      await AttachmentObject.AuthorizeUploadPut({
        UploadId: prepared.UploadId,
      });
      throw new Error('expected principal mismatch error');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('PERMISSION_DENIED');
      expect(oe.metadata?.stage).toBe('authorize_upload_put');
    }
  });
});

test('document.attachment_object: AuthorizeUploadPut / CommitUploadPut reject missing session identity', async () => {
  resetRequestContext();
  const prepared = await withDocumentScope(async () => {
    return AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_authorize_no_identity'),
      FieldName: 'Avatar',
      Operation: 'update',
      BusinessRequestId: uid('biz_authorize_no_identity'),
    });
  });

  await withDocumentScope(async () => {
    const jsCtx = ensureRequestContext();
    const savedIdentity = jsCtx.identity;
    jsCtx.identity = {};
    try {
      try {
        await AttachmentObject.AuthorizeUploadPut({ UploadId: prepared.UploadId });
        throw new Error('expected missing session identity to be rejected on authorize');
      } catch (err) {
        expect(err instanceof ChoysumError).toBe(true);
        const oe = err as ChoysumError;
        expect(oe.domain).toBe('document');
        expect(oe.code).toBe('UNAUTHENTICATED');
      }

      try {
        await AttachmentObject.CommitUploadPut({
          UploadId: prepared.UploadId,
          PayloadReceipt: {
            PayloadId: `sc:${uid('sc_missing')}`,
            SizeBytes: 1,
            ChecksumSha256: EMPTY_SHA256,
            ContentType: 'text/plain',
          },
        });
        throw new Error('expected missing session identity to be rejected on commit');
      } catch (err) {
        expect(err instanceof ChoysumError).toBe(true);
        const oe = err as ChoysumError;
        expect(oe.domain).toBe('document');
        expect(oe.code).toBe('UNAUTHENTICATED');
      }
    } finally {
      jsCtx.identity = savedIdentity;
    }
  });
});

test('document.attachment_object: AuthorizeUploadPut enforces max upload size', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const prepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_authorize_size'),
      FieldName: 'IdentityDocument',
      Operation: 'update',
      BusinessRequestId: uid('biz_authorize_size'),
      ProposedContentType: 'text/plain'});

    await UploadSession.UpdateById(
      prepared.UploadId,
      {
        MaxUploadBytes: 4} as any,
      ['Id'] as any
    );

    try {
      await AttachmentObject.AuthorizeUploadPut({
        UploadId: prepared.UploadId,
        RequestMeta: {
          ContentType: 'text/plain',
          ContentLength: 8}});
      throw new Error('expected max upload size error');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('UPLOAD_TOO_LARGE');
    }
  });
});

test('document.attachment_object: AuthorizeUploadPut validates mime and checksum constraints', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const expectedChecksum = 'a'.repeat(64);
    const prepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_authorize_constraints'),
      FieldName: 'IdentityDocument',
      Operation: 'update',
      BusinessRequestId: uid('biz_authorize_constraints'),
      ChecksumSha256: expectedChecksum,
      ProposedContentType: 'image/png'});

    await UploadSession.UpdateById(
      prepared.UploadId,
      {
        AllowedMimeTypes: ['image/png']} as any,
      ['Id'] as any
    );

    try {
      await AttachmentObject.AuthorizeUploadPut({
        UploadId: prepared.UploadId,
        RequestMeta: {
          ContentType: 'text/plain',
          ContentLength: 1,
          ChecksumSha256: expectedChecksum}});
      throw new Error('expected mime type deny error');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('MIME_TYPE_NOT_ALLOWED');
    }

    try {
      await AttachmentObject.AuthorizeUploadPut({
        UploadId: prepared.UploadId,
        RequestMeta: {
          ContentType: 'image/png',
          ContentLength: 1,
          ChecksumSha256: 'b'.repeat(64)}});
      throw new Error('expected checksum mismatch error');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('CHECKSUM_MISMATCH');
    }
  });
});

test('document.attachment_object: AuthorizeUploadPut treats object AllowedMimeTypes as unset allow-list', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const prepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_authorize_object_allowlist'),
      FieldName: 'Avatar',
      Operation: 'update',
      BusinessRequestId: uid('biz_authorize_object_allowlist'),
      ProposedContentType: 'image/jpeg'});

    await UploadSession.UpdateById(
      prepared.UploadId,
      {
        AllowedMimeTypes: {} as any} as any,
      ['Id'] as any
    );

    const authorized = await AttachmentObject.AuthorizeUploadPut({
      UploadId: prepared.UploadId,
      RequestMeta: {
        ContentType: 'image/jpeg',
        ContentLength: 1}});

    expect(authorized.UploadId).toBe(prepared.UploadId);
    expect(typeof authorized.PayloadWriteTicket).toBe('string');
    expect(authorized.PayloadWriteTicket.length).toBeGreaterThan(0);
  });
});

test('document.attachment_object: CommitUploadPut persists uploaded state and supports duplicate commit', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const expectedChecksum = 'c'.repeat(64);
    const prepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_commit_ok'),
      FieldName: 'IdentityDocument',
      Operation: 'update',
      BusinessRequestId: uid('biz_commit_ok'),
      ChecksumSha256: expectedChecksum,
      ProposedContentType: 'text/plain'});

    await UploadSession.UpdateById(
      prepared.UploadId,
      {
        AllowedMimeTypes: ['text/plain']} as any,
      ['Id'] as any
    );

    const first = await AttachmentObject.CommitUploadPut({
      UploadId: prepared.UploadId,
      PayloadReceipt: {
        PayloadId: `sc:${await createStoredContentRecord({ companyId: TEST_COMPANY_ID, backend: 'db', dbPayload: 'abc' })}`,
        SizeBytes: 3,
        ChecksumSha256: expectedChecksum,
        ContentType: 'text/plain'}});

    expect(first.UploadId).toBe(prepared.UploadId);
    expect(first.AttachmentUploadSessionStatus).toBe('uploaded');

    const replay = await AttachmentObject.CommitUploadPut({
      UploadId: prepared.UploadId,
      PayloadReceipt: {
        PayloadId: String(
          (await UploadSession.Search(['Id', '=', prepared.UploadId] as any, { limit: 1 } as any))[0]?.UploadedPayloadRef?.storedContentId
            ? `sc:${(await UploadSession.Search(['Id', '=', prepared.UploadId] as any, { limit: 1 } as any))[0]?.UploadedPayloadRef?.storedContentId}`
            : ''
        ),
        SizeBytes: 3,
        ChecksumSha256: expectedChecksum,
        ContentType: 'text/plain'}});

    expect(replay.UploadId).toBe(prepared.UploadId);
    expect(replay.AttachmentUploadSessionStatus).toBe('uploaded');

    const rows = await UploadSession.Search(['Id', '=', prepared.UploadId] as any, { limit: 1 } as any);
    expect(rows.length).toBe(1);
    const saved = rows[0] as any;
    expect(String(saved.Status || '')).toBe('uploaded');
    expect(String(saved.UploadedChecksumSha256 || '')).toBe(expectedChecksum);
    expect(Number(saved.UploadedSizeBytes || 0)).toBe(3);
    expect(String(saved.UploadedContentType || '')).toBe('text/plain');
    expect(saved.UploadedPayloadRef).toEqual({
      kind: 'stored_content',
      storedContentId: String(saved.UploadedPayloadRef?.storedContentId || '')});
  });
});

test('document.attachment_object: CommitUploadPut rejects expired upload session', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const prepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_commit_expired'),
      FieldName: 'IdentityDocument',
      Operation: 'update',
      BusinessRequestId: uid('biz_commit_expired'),
      ProposedContentType: 'text/plain'});

    await UploadSession.UpdateById(
      prepared.UploadId,
      {
        ExpiresAt: new Date(Date.now() - 60 * 1000)} as any,
      ['Id'] as any
    );

    try {
      const storedContentId = await createStoredContentRecord({ companyId: TEST_COMPANY_ID, backend: 'db', dbPayload: 'abc' });
      await AttachmentObject.CommitUploadPut({
        UploadId: prepared.UploadId,
        PayloadReceipt: {
          PayloadId: `sc:${storedContentId}`,
          SizeBytes: 3,
          ChecksumSha256: EMPTY_SHA256,
          ContentType: 'text/plain'}});
      throw new Error('expected expired session error');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('UPLOAD_SESSION_EXPIRED');
    }
  });
});

test('document.attachment_object: CommitUploadPut rejects inline byte payload ids', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const prepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_commit_inline_payload'),
      FieldName: 'IdentityDocument',
      Operation: 'update',
      BusinessRequestId: uid('biz_commit_inline_payload'),
      ProposedContentType: 'application/octet-stream'});

    try {
      await AttachmentObject.CommitUploadPut({
        UploadId: prepared.UploadId,
        PayloadReceipt: {
          PayloadId: 'inline_base64:AAECAw==',
          SizeBytes: 3,
          ChecksumSha256: EMPTY_SHA256,
          ContentType: 'application/octet-stream'}});
      throw new Error('expected inline payload id rejection');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('INVALID_ARGUMENT');
      expect(oe.metadata?.field).toBe('payloadReceipt.payloadId');
    }
  });
});

test('document.attachment_object: CommitUploadPut rejects data-url payload ids', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const prepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_commit_data_url_payload'),
      FieldName: 'IdentityDocument',
      Operation: 'update',
      BusinessRequestId: uid('biz_commit_data_url_payload'),
      ProposedContentType: 'application/octet-stream'});

    try {
      await AttachmentObject.CommitUploadPut({
        UploadId: prepared.UploadId,
        PayloadReceipt: {
          PayloadId: 'data:application/octet-stream;base64,AAECAw==',
          SizeBytes: 3,
          ChecksumSha256: EMPTY_SHA256,
          ContentType: 'application/octet-stream'}});
      throw new Error('expected data-url payload id rejection');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('INVALID_ARGUMENT');
      expect(oe.metadata?.field).toBe('payloadReceipt.payloadId');
    }
  });
});

test('document.attachment_object: FinalizeUpload creates active object and supports replay', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const businessRequestId = uid('biz_finalize');
    const prepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_finalize'),
      FieldName: 'IdentityDocument',
      Operation: 'update',
      BusinessRequestId: businessRequestId,
      ProposedFileName: 'doc.txt',
      ProposedContentType: 'text/plain',
      ProposedSizeBytes: 0});

    await markSessionUploaded(prepared.UploadId, 'text/plain');

    const finalized = await AttachmentObject.FinalizeUpload({
      UploadId: prepared.UploadId,
      BusinessRequestId: businessRequestId});

    expect(finalized.AttachmentContentId).toBeTruthy();
    expect(finalized.MimeType).toBe('text/plain');

    const replay = await AttachmentObject.FinalizeUpload({
      UploadId: prepared.UploadId,
      BusinessRequestId: businessRequestId});
    expect(replay.AttachmentContentId).toBe(finalized.AttachmentContentId);
  });
});

test('document.attachment_object: FinalizeUpload accepts stored_content payload handle and reuses payload row', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const businessRequestId = uid('biz_finalize_reuse_stored_content');
    const prepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_finalize_reuse_stored_content'),
      FieldName: 'IdentityDocument',
      Operation: 'update',
      BusinessRequestId: businessRequestId,
      ProposedFileName: 'doc.bin',
      ProposedContentType: 'application/octet-stream',
      ProposedSizeBytes: 5});

    const precreatedStoredContent = await StoredContent.Create(
      {
        Provider: 'db',
        BlobData: 'hello',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    const storedContentId = String((precreatedStoredContent as any)?.Id || '').trim();
    expect(storedContentId).toBeTruthy();

    await UploadSession.UpdateById(
      prepared.UploadId,
      {
        Status: 'uploaded',
        UploadedSizeBytes: 5,
        UploadedChecksumSha256: EMPTY_SHA256,
        UploadedContentType: 'application/octet-stream',
        UploadedPayloadRef: {
          kind: 'stored_content',
          storedContentId}} as any,
      ['Id'] as any
    );

    const finalized = await AttachmentObject.FinalizeUpload({
      UploadId: prepared.UploadId,
      BusinessRequestId: businessRequestId});

    const reloaded = await loadAttachmentObjectById(finalized.AttachmentContentId);
    expect(String(reloaded.StoredContentId || '')).toBe(storedContentId);
    expect(String(reloaded.BlobData || '')).toBe('hello');
  });
});

test('document.attachment_object: FinalizeUpload rejects uploaded session without payload handle', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const businessRequestId = uid('biz_finalize_missing_payload_ref');
    const prepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_finalize_missing_payload_ref'),
      FieldName: 'IdentityDocument',
      Operation: 'update',
      BusinessRequestId: businessRequestId,
      ProposedFileName: 'doc.bin',
      ProposedContentType: 'application/octet-stream',
      ProposedSizeBytes: 5});

    await UploadSession.UpdateById(
      prepared.UploadId,
      {
        Status: 'uploaded',
        UploadedSizeBytes: 5,
        UploadedChecksumSha256: EMPTY_SHA256,
        UploadedContentType: 'application/octet-stream'} as any,
      ['Id'] as any
    );

    try {
      await AttachmentObject.FinalizeUpload({
        UploadId: prepared.UploadId,
        BusinessRequestId: businessRequestId});
      throw new Error('expected missing uploaded payload reference rejection');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('FAILED_PRECONDITION');
    }
  });
});

test('document.attachment_object: CommitUploadPut rejects legacy s3 payload ids', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const prepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_commit_legacy_s3_payload'),
      FieldName: 'IdentityDocument',
      Operation: 'update',
      BusinessRequestId: uid('biz_commit_legacy_s3_payload'),
      ProposedContentType: 'application/octet-stream'});

    try {
      await AttachmentObject.CommitUploadPut({
        UploadId: prepared.UploadId,
        PayloadReceipt: {
          PayloadId: `s3://choysum-attachments-test/staging/${prepared.UploadId}/payload`,
          SizeBytes: 3,
          ChecksumSha256: EMPTY_SHA256,
          ContentType: 'application/octet-stream'}});
      throw new Error('expected legacy s3 payload id rejection');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('INVALID_ARGUMENT');
      expect(oe.metadata?.field).toBe('payloadReceipt.payloadId');
    }
  });
});

test('document.attachment_object: FinalizeUpload reuses stored_content payload row when provider=s3', async () => {
  resetRequestContext();

  const envKey = '__choysumBackendEnv';
  const root = globalThis as any;
  const previousEnv = root[envKey];
  root[envKey] = {
    ...(previousEnv && typeof previousEnv === 'object' ? previousEnv : {}),
    CHOYSUM_DOCUMENT_ATTACHMENT_BACKEND: 's3'};

  try {
    await withDocumentScope(async () => {
      const businessRequestId = uid('biz_finalize_s3');
      const prepared = await AttachmentObject.PrepareUpload({
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_finalize_s3'),
        FieldName: 'IdentityDocument',
        Operation: 'update',
        BusinessRequestId: businessRequestId,
        ProposedFileName: 'doc.txt',
        ProposedContentType: 'text/plain',
        ProposedSizeBytes: 0});

      const stagingRef = {
        backend: 's3',
        bucket: 'choysum-attachments-test',
        key: `staging/${prepared.UploadId}/manual`};
      const storedContentId = await createStoredContentRecord({
        companyId: TEST_COMPANY_ID,
        backend: 's3',
        bucket: stagingRef.bucket,
        documentKey: stagingRef.key});
      await UploadSession.UpdateById(
        prepared.UploadId,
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

      const finalized = await AttachmentObject.FinalizeUpload({
        UploadId: prepared.UploadId,
        BusinessRequestId: businessRequestId});

      const reloaded = await loadAttachmentObjectById(finalized.AttachmentContentId);
      expect(String(reloaded.Backend || '')).toBe('s3');
      expect(reloaded.LocatorJson).toMatchObject({ bucket: stagingRef.bucket, key: stagingRef.key });
      expect(reloaded.BlobData === null || reloaded.BlobData === undefined || reloaded.BlobData === '').toBe(true);
    });
  } finally {
    if (previousEnv === undefined) {
      delete root[envKey];
    } else {
      root[envKey] = previousEnv;
    }
  }
});

test('document.attachment_object: FinalizeUpload rejects when upload session has not been uploaded', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const businessRequestId = uid('biz_finalize_without_upload');
    const prepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_finalize_without_upload'),
      FieldName: 'Avatar',
      Operation: 'update',
      BusinessRequestId: businessRequestId});

    try {
      await AttachmentObject.FinalizeUpload({
        UploadId: prepared.UploadId,
        BusinessRequestId: businessRequestId});
      throw new Error('expected finalize precondition error');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('FAILED_PRECONDITION');
    }
  });
});

test('document.attachment_object: FinalizeUpload rejects when company context drifts', async () => {
  resetRequestContext();

  const businessRequestId = uid('biz_finalize_company_mismatch');
  const prepared = await withScope('cmp_finalize_a', 'usr_finalize_a', async () => {
    const result = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_finalize_company_mismatch'),
      FieldName: 'Avatar',
      Operation: 'update',
      BusinessRequestId: businessRequestId});
    await markSessionUploaded(result.UploadId, 'application/octet-stream', 'cmp_finalize_a');
    return result;
  });

  await withContext(
    {
      activeCompanyId: 'cmp_finalize_b',
      enabledCompanyIds: ['cmp_finalize_a', 'cmp_finalize_b']} as any,
    async () => {
      const jsCtx = ensureRequestContext();
      jsCtx.ctx = {};
      jsCtx.req = {
        depth: 0,
        fieldRuleMode: 'skip'};
      jsCtx.identity = {
        userId: 'usr_finalize_a'};

      try {
        await AttachmentObject.FinalizeUpload({
          UploadId: prepared.UploadId,
          BusinessRequestId: businessRequestId});
        throw new Error('expected finalize company mismatch error');
      } catch (err) {
        expect(err instanceof ChoysumError).toBe(true);
        const oe = err as ChoysumError;
        expect(oe.domain).toBe('document');
        expect(oe.code).toBe('PERMISSION_DENIED');
        expect(oe.metadata?.stage).toBe('finalize');
      }
    },
    { merge: false }
  );
});

test('document.attachment_object: FinalizeUpload rejects mismatched businessRequestId', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const prepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_finalize_mismatch'),
      FieldName: 'Avatar',
      Operation: 'update',
      BusinessRequestId: uid('biz_finalize_match')});

    await markSessionUploaded(prepared.UploadId, 'application/octet-stream');

    try {
      await AttachmentObject.FinalizeUpload({
        UploadId: prepared.UploadId,
        BusinessRequestId: uid('biz_finalize_mismatch')});
      throw new Error('expected finalize mismatch error');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('IDEMPOTENCY_KEY_REUSED');
    }
  });
});

test('document.attachment_object: FinalizeUpload rejects when owner write authorization denies', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const businessRequestId = uid('biz_finalize_owner_denied');
    const created = await UploadSession.Create(
      {
        OwnerModel: 'unknown.Model',
        OwnerRecordId: uid('owner_finalize_owner_denied'),
        FieldName: 'Avatar',
        Operation: 'update',
        IssuerUserId: TEST_USER_ID,
        BusinessRequestId: businessRequestId,
        MaxUploadBytes: 1024,
        RequiredChecksumAlgorithm: 'sha256',
        ExpiresAt: new Date(Date.now() + 5 * 60 * 1000),
        Status: 'uploaded',
        UploadedSizeBytes: 0,
        UploadedChecksumSha256: EMPTY_SHA256,
        UploadedContentType: 'application/octet-stream',
        UploadedPayloadRef: {
          kind: 'stored_content',
          storedContentId: await createStoredContentRecord({ companyId: TEST_COMPANY_ID, backend: 'db', dbPayload: '' })},
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );

    const uploadId = String((created as any)?.Id || '');
    expect(uploadId).toBeTruthy();

    try {
      await AttachmentObject.FinalizeUpload({
        UploadId: uploadId,
        BusinessRequestId: businessRequestId});
      throw new Error('expected owner authorization denied on finalize');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('PERMISSION_DENIED');
      expect(oe.metadata?.stage).toBe('finalize');
    }
  });
});

test('document.attachment_object: RunGarbageCollection deletes unbound db object and clears blob data', async () => {
  resetRequestContext();
  const companyId = uid('cmp_gc_db');
  const userId = uid('usr_gc_db');

  await withScope(companyId, userId, async () => {
    const objectId = await createActiveAttachmentObjectRecord({
      companyId,
      backend: 'db',
      sizeBytes: 5,
      mimeType: 'text/plain',
      checksumSha256: EMPTY_SHA256,
      dbPayload: 'hello'});
    expect(objectId).toBeTruthy();

    const gcResult = await AttachmentObject.RunGarbageCollection(futureNowISO());
    expect(Number((gcResult as any)?.objects?.deletedCount || 0)).toBeGreaterThanOrEqual(1);

    const remaining = await AttachmentObject.Search(['Id', '=', objectId] as any, { limit: 1 } as any);
    expect(remaining.length).toBe(0);
  });
});

test('document.attachment_object: RunGarbageCollection deletes unbound s3 stored content through document bridge', async () => {
  resetRequestContext();

  const root: any = (globalThis as any).$choysum ?? {};
  const hasStorage = Object.prototype.hasOwnProperty.call(root, 'document');
  const previousStorage = root.document;
  const deleteCalls: Array<{ storedContentId: string }> = [];

  const baseStorage = previousStorage && typeof previousStorage === 'object' ? previousStorage : {};
  root.document = {
    ...baseStorage,
    deleteStoredContent: async (payload: { storedContentId?: string }) => {
      deleteCalls.push({
        storedContentId: String(payload?.storedContentId || '')});
    }};
  (globalThis as any).$choysum = root;

  try {
    const companyId = uid('cmp_gc_s3');
    const userId = uid('usr_gc_s3');

    await withScope(companyId, userId, async () => {
      const bucket = 'choysum-attachments-test';
      const documentKey = `s3/gc/${uid('obj')}`;
      const objectId = await createActiveAttachmentObjectRecord({
        companyId,
        backend: 's3',
        sizeBytes: 0,
        mimeType: 'application/octet-stream',
        checksumSha256: EMPTY_SHA256,
        bucket,
        documentKey});
      expect(objectId).toBeTruthy();

      const beforeGc = await AttachmentObject.Search(['Id', '=', objectId] as any, {
        limit: 1,
        fields: ['Id', 'StoredContentId'] as any} as any);
      const storedContentId = normalizeRefId((beforeGc[0] as any)?.StoredContentId) ?? '';
      expect(storedContentId).toBeTruthy();

      const gcResult = await AttachmentObject.RunGarbageCollection(futureNowISO());
      expect(Number((gcResult as any)?.objects?.deletedCount || 0)).toBeGreaterThanOrEqual(1);

      const remaining = await AttachmentObject.Search(['Id', '=', objectId] as any, { limit: 1 } as any);
      expect(remaining.length).toBe(0);

      expect(deleteCalls.length).toBeGreaterThanOrEqual(1);
      expect(deleteCalls.every(call => call.storedContentId === storedContentId)).toBe(true);
    });
  } finally {
    if (hasStorage) {
      root.document = previousStorage;
    } else {
      delete root.document;
    }
    (globalThis as any).$choysum = root;
  }
});

test('document.attachment_object: RunGarbageCollection deletes unbound bindings before content rows', async () => {
  resetRequestContext();
  const companyId = uid('cmp_gc_unbound');
  const userId = uid('usr_gc_unbound');

  await withScope(companyId, userId, async () => {
    const objectId = await createActiveAttachmentObjectRecord({
      companyId,
      backend: 'db',
      sizeBytes: 4,
      mimeType: 'text/plain',
      checksumSha256: EMPTY_SHA256,
      dbPayload: 'gone'});
    const binding = await AttachmentBinding.Create(
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: userId,
        FieldName: 'Avatar',
        AttachmentContentId: objectId,
        DownloadDisposition: 'attachment',
        Status: 'unbound',
        UnboundAt: new Date(),
        CompanyId: companyId} as any,
      ['Id'] as any
    );
    const bindingId = String((binding as any)?.Id || '');
    expect(bindingId).toBeTruthy();

    const gcResult = await AttachmentObject.RunGarbageCollection(futureNowISO());
    expect(Number((gcResult as any)?.objects?.deletedCount || 0)).toBeGreaterThanOrEqual(1);

    const remainingContent = await AttachmentObject.Search(['Id', '=', objectId] as any, { limit: 1 } as any);
    expect(remainingContent.length).toBe(0);
    const remainingBinding = await AttachmentBinding.Search(['Id', '=', bindingId] as any, { limit: 1 } as any);
    expect(remainingBinding.length).toBe(0);
  });
});

test('document.attachment_object: FinalizeUpload does not reuse cleanup-deleted content', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const stored = await StoredContent.Create(
      {
        Provider: 'db',
        BlobData: 'hello',
        CompanyId: TEST_COMPANY_ID} as any,
      ['Id'] as any
    );
    const storedContentId = String((stored as any)?.Id || '').trim();
    expect(storedContentId).toBeTruthy();

    const firstBiz = uid('biz_finalize_skip_deleted_a');
    const firstPrepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_finalize_skip_deleted_a'),
      FieldName: 'IdentityDocument',
      Operation: 'update',
      BusinessRequestId: firstBiz,
      ProposedFileName: 'doc.bin',
      ProposedContentType: 'application/octet-stream',
      ProposedSizeBytes: 5});
    await UploadSession.UpdateById(
      firstPrepared.UploadId,
      {
        Status: 'uploaded',
        UploadedSizeBytes: 5,
        UploadedChecksumSha256: EMPTY_SHA256,
        UploadedContentType: 'application/octet-stream',
        UploadedPayloadRef: { kind: 'stored_content', storedContentId }} as any,
      ['Id'] as any
    );
    const first = await AttachmentObject.FinalizeUpload({
      UploadId: firstPrepared.UploadId,
      BusinessRequestId: firstBiz});
    await AttachmentObject.UpdateById(
      first.AttachmentContentId,
      { MetadataJson: { cleanup: { state: 'deleted' } } } as any,
      ['Id'] as any
    );

    const secondBiz = uid('biz_finalize_skip_deleted_b');
    const secondPrepared = await AttachmentObject.PrepareUpload({
      OwnerModel: 'auth.User',
      OwnerRecordId: uid('owner_finalize_skip_deleted_b'),
      FieldName: 'IdentityDocument',
      Operation: 'update',
      BusinessRequestId: secondBiz,
      ProposedFileName: 'doc.bin',
      ProposedContentType: 'application/octet-stream',
      ProposedSizeBytes: 5});
    await UploadSession.UpdateById(
      secondPrepared.UploadId,
      {
        Status: 'uploaded',
        UploadedSizeBytes: 5,
        UploadedChecksumSha256: EMPTY_SHA256,
        UploadedContentType: 'application/octet-stream',
        UploadedPayloadRef: { kind: 'stored_content', storedContentId }} as any,
      ['Id'] as any
    );
    const second = await AttachmentObject.FinalizeUpload({
      UploadId: secondPrepared.UploadId,
      BusinessRequestId: secondBiz});
    expect(second.AttachmentContentId).toBeTruthy();
    expect(second.AttachmentContentId).not.toBe(first.AttachmentContentId);
  });
});

test('document.attachment_object: failed payload delete keeps retry state on stored content', async () => {
  resetRequestContext();
  const companyId = uid('cmp_gc_payload_retry');
  const userId = uid('usr_gc_payload_retry');
  const root: any = (globalThis as any).$choysum ?? {};
  const hasStorage = Object.prototype.hasOwnProperty.call(root, 'document');
  const previousStorage = root.document;
  const baseStorage = previousStorage && typeof previousStorage === 'object' ? previousStorage : {};
  root.document = {
    ...baseStorage,
    deleteStoredContent: async () => {
      throw new Error('stored content delete failed');
    }};
  (globalThis as any).$choysum = root;

  try {
    await withScope(companyId, userId, async () => {
      const objectId = await createActiveAttachmentObjectRecord({
        companyId,
        backend: 'db',
        sizeBytes: 4,
        mimeType: 'text/plain',
        checksumSha256: EMPTY_SHA256,
        dbPayload: 'retry'});
      const beforeGc = await AttachmentObject.Search(['Id', '=', objectId] as any, {
        limit: 1,
        fields: ['Id', 'StoredContentId'] as any} as any);
      const storedContentId = normalizeRefId((beforeGc[0] as any)?.StoredContentId) ?? '';
      expect(storedContentId).toBeTruthy();

      const gcNow = futureNowISO();
      await AttachmentObject.RunGarbageCollection(gcNow);
      const remainingContent = await AttachmentObject.Search(['Id', '=', objectId] as any, { limit: 1 } as any);
      expect(remainingContent.length).toBe(0);

      const storedRows = await StoredContent.Search(['Id', '=', storedContentId] as any, {
        limit: 1,
        fields: ['Id', 'MetadataJson'] as any} as any);
      expect(storedRows.length).toBe(1);
      const cleanup = ((storedRows[0] as any)?.MetadataJson || {}).cleanup || {};
      expect(cleanup.state).toBe('retrying');
      expect(Number(cleanup.attempts || 0)).toBeGreaterThanOrEqual(1);
      expect(String(cleanup.nextRetryAt || '')).toBeTruthy();

      const blocked = await AttachmentObject.RunGarbageCollection(gcNow);
      expect(Number((blocked as any)?.storedContents?.deletedCount || 0)).toBe(0);
      const stillThere = await StoredContent.Search(['Id', '=', storedContentId] as any, { limit: 1 } as any);
      expect(stillThere.length).toBe(1);
    });
  } finally {
    if (hasStorage) {
      root.document = previousStorage;
    } else {
      delete root.document;
    }
    (globalThis as any).$choysum = root;
  }
});

test('document.attachment_object: orphan sweep skips stored content that exhausted cleanup attempts', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const storedContentId = await createStoredContentRecord({
      companyId: TEST_COMPANY_ID,
      backend: 'db',
      dbPayload: 'exhausted'});
    await StoredContent.UpdateById(
      storedContentId,
      {
        MetadataJson: {
          cleanup: {
            state: 'failed',
            attempts: 8,
            lastError: 'stored content delete failed'}}} as any,
      ['Id'] as any
    );

    await AttachmentObject.RunGarbageCollection(futureNowISO());
    const remaining = await StoredContent.Search(['Id', '=', storedContentId] as any, { limit: 1 } as any);
    expect(remaining.length).toBe(1);
  });
});

test('document owner auth fixtures: restore env and suite-owned RR grant', async () => {
  await restoreDocumentOwnerAuthFixtures();
});
