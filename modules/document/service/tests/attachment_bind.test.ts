// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext } from '@/core/service/api/context';
import { ChoysumError } from '@/core/service/error';
import Attachment, { documentIndexAttachmentsByIdForTest } from '../models/attachment';
import UploadSession from '../models/upload_session';
import StoredContent from '../models/stored_content';
import { assertBatchDescribeReq } from '../models/_attachment_codec';
import { withTrustedDocumentWrite } from '../models/_trusted_write';
import {
  ensureDocumentAuthUserStub,
  disableRepositoryRecordRuleForDocumentTests,
  disableRepositoryFieldRuleForDocumentTests,
  restoreDocumentOwnerAuthFixtures,
  withDocumentAuthUserStubOverride,
} from './_owner_auth_test_fixtures';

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
    fieldRuleMode: 'skip',
  };
  jsCtx.identity = {
    userId: TEST_USER_ID,
  };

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
      enabledCompanyIds: [TEST_COMPANY_ID],
    } as any,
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
      enabledCompanyIds,
    } as any,
    async () => {
      const jsCtx = ensureRequestContext();
      jsCtx.ctx = {};
      jsCtx.req = {
        depth: 0,
        fieldRuleMode: 'skip',
      };
      jsCtx.identity = {
        userId,
      };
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
      CompanyId: companyId,
    } as any,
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
        storedContentId,
      },
    } as any,
    ['Id'] as any
  );
}

async function createUnboundAttachment(input: {
  backend: 'db' | 's3';
  mimeType: string;
  sizeBytes: number;
  checksumSha256?: string;
  companyId?: string;
}): Promise<string> {
  const checksumSha256 = input.checksumSha256 ?? EMPTY_SHA256;
  const companyId = input.companyId ?? TEST_COMPANY_ID;
  const storedContentPayload: Record<string, unknown> = {
    Provider: input.backend,
    CompanyId: companyId,
  };
  if (input.backend === 's3') {
    storedContentPayload.LocatorJson = {
      bucket: 'choysum-attachments-test',
      key: `s3/test/${uid('obj')}`,
    };
  }

  const createdStored = await StoredContent.Create(storedContentPayload as any, ['Id'] as any);
  const storedContentId = String((createdStored as any)?.Id || '').trim();
  if (!storedContentId) {
    throw new Error('failed to create stored content fixture');
  }

  const created = await Attachment.Create(
    {
      StoredContentId: storedContentId,
      SizeBytes: input.sizeBytes,
      MimeType: input.mimeType,
      ChecksumSha256: checksumSha256,
      DownloadDisposition: 'attachment',
      CompanyId: companyId,
    } as any,
    ['Id'] as any
  );
  const attachmentId = String((created as any)?.Id || '').trim();
  if (!attachmentId) {
    throw new Error('failed to create attachment fixture');
  }
  return attachmentId;
}

async function createActiveObject(ownerRecordId: string, fieldName: string, companyId = TEST_COMPANY_ID): Promise<string> {
  const businessRequestId = uid('biz_for_attachment');
  const prepared = await Attachment.PrepareUpload({
    OwnerModel: 'auth.User',
    OwnerRecordId: ownerRecordId,
    FieldName: fieldName,
    Operation: 'update',
    BusinessRequestId: businessRequestId,
    ProposedContentType: 'text/plain',
    ProposedSizeBytes: 0,
  });

  await markSessionUploaded(prepared.UploadId, companyId);

  const finalized = await Attachment.FinalizeUpload({
    UploadId: prepared.UploadId,
    BusinessRequestId: businessRequestId,
  });
  return finalized.AttachmentId;
}

async function createActiveObjectForBackend(ownerRecordId: string, fieldName: string, backend: 'db' | 's3'): Promise<string> {
  if (backend === 'db') {
    return createActiveObject(ownerRecordId, fieldName);
  }
  return createUnboundAttachment({
    backend: 's3',
    mimeType: 'application/octet-stream',
    sizeBytes: 0,
  });
}

async function bindToOwner(attachmentId: string, ownerRecordId: string, fieldName: string, extra: Record<string, unknown> = {}) {
  return Attachment.Bind({
    AttachmentId: attachmentId,
    OwnerModel: 'auth.User',
    OwnerRecordId: ownerRecordId,
    FieldName: fieldName,
    MutationId: uid('mutation_bind_helper'),
    ...extra,
  } as any);
}

test('document.attachment: Bind replays first success snapshot by mutationId', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);
    const mutationId = uid('mutation_bind');

    const first = await Attachment.Bind({
      AttachmentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      DisplayFileName: 'contract.txt',
      DownloadDisposition: 'attachment',
      MutationId: mutationId,
    });

    const replay = await Attachment.Bind({
      AttachmentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      DisplayFileName: 'contract.txt',
      DownloadDisposition: 'attachment',
      MutationId: mutationId,
    });

    expect(replay.AttachmentId).toBe(first.AttachmentId);
    expect(replay.Descriptor.Id).toBe(first.Descriptor.Id);
    expect(replay.Descriptor.DownloadUrl).toBe(`/_document/attachments/${first.AttachmentId}/content`);
  });
});

test('document.attachment: Bind rejects unauthenticated and does not attach the row', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind_unauth');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);

    const jsCtx = ensureRequestContext();
    jsCtx.identity = {};

    try {
      await Attachment.Bind({
        AttachmentId: attachmentObjectId,
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: fieldName,
        MutationId: uid('mutation_bind_unauth'),
      });
      throw new Error('expected bind unauthenticated error');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('UNAUTHENTICATED');
    }

    const rows = await Attachment.Search(
      {
        And: [
          ['OwnerModel', '=', 'auth.User'],
          ['OwnerRecordId', '=', ownerRecordId],
          ['FieldName', '=', fieldName],
        ],
      } as any,
      { limit: 1 } as any
    );
    expect(rows.length).toBe(0);
  });
});

test('document.attachment: Bind rejects when owner write authorization denies', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind_owner_denied');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);

    try {
      await Attachment.Bind({
        AttachmentId: attachmentObjectId,
        OwnerModel: 'unknown.Model',
        OwnerRecordId: ownerRecordId,
        FieldName: fieldName,
        MutationId: uid('mutation_bind_owner_denied'),
      });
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

test('document.attachment: Unbind replays first success snapshot by mutationId', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_unbind');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);

    const bound = await bindToOwner(attachmentObjectId, ownerRecordId, fieldName);
    const mutationId = uid('mutation_unbind');
    const first = await Attachment.Unbind({
      AttachmentId: bound.AttachmentId,
      MutationId: mutationId,
      Reason: 'clear',
    });
    const replay = await Attachment.Unbind({
      AttachmentId: bound.AttachmentId,
      MutationId: mutationId,
      Reason: 'clear',
    });

    expect(replay.AttachmentId).toBe(first.AttachmentId);
    expect(replay.GcEligibleAfter).toBe(first.GcEligibleAfter);
  });
});

test('document.attachment: Unbind is idempotent for already unbound rows', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_unbind_conflict_cleanup');
    const fieldName = 'AttachmentField';

    const firstObjectId = await createActiveObject(ownerRecordId, fieldName);
    const firstBind = await bindToOwner(firstObjectId, ownerRecordId, fieldName);
    await Attachment.Unbind({
      AttachmentId: firstBind.AttachmentId,
      MutationId: uid('mutation_unbind_conflict_cleanup_1'),
      Reason: 'clear',
    });

    const secondObjectId = await createActiveObject(ownerRecordId, fieldName);
    const secondBind = await bindToOwner(secondObjectId, ownerRecordId, fieldName);
    const secondUnbind = await Attachment.Unbind({
      AttachmentId: secondBind.AttachmentId,
      MutationId: uid('mutation_unbind_conflict_cleanup_2'),
      Reason: 'clear',
    });
    expect(secondUnbind.AttachmentId).toBe(secondBind.AttachmentId);

    const attachedRows = await Attachment.Search(
      {
        And: [
          ['OwnerModel', '=', 'auth.User'],
          ['OwnerRecordId', '=', ownerRecordId],
          ['FieldName', '=', fieldName],
        ],
      } as any,
      { limit: 10 } as any
    );
    expect(attachedRows.length).toBe(0);
  });
});

test('document.attachment: Bind replaces the currently attached row', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind_conflict_cleanup');
    const fieldName = 'AttachmentField';

    const firstObjectId = await createActiveObject(ownerRecordId, fieldName);
    const firstBind = await bindToOwner(firstObjectId, ownerRecordId, fieldName);
    await Attachment.Unbind({
      AttachmentId: firstBind.AttachmentId,
      MutationId: uid('mutation_unbind_replace_conflict_1'),
      Reason: 'clear',
    });

    const secondObjectId = await createActiveObject(ownerRecordId, fieldName);
    const secondBind = await bindToOwner(secondObjectId, ownerRecordId, fieldName);

    const thirdObjectId = await createActiveObject(ownerRecordId, fieldName);
    const thirdBind = await bindToOwner(thirdObjectId, ownerRecordId, fieldName);

    expect(thirdBind.AttachmentId).not.toBe(secondBind.AttachmentId);

    const attachedRows = await Attachment.Search(
      {
        And: [
          ['OwnerModel', '=', 'auth.User'],
          ['OwnerRecordId', '=', ownerRecordId],
          ['FieldName', '=', fieldName],
        ],
      } as any,
      { limit: 10 } as any
    );
    expect(attachedRows.length).toBe(1);
    expect(String((attachedRows[0] as any)?.Id || '')).toBe(thirdBind.AttachmentId);

    const replaced = await Attachment.Search(['Id', '=', secondBind.AttachmentId] as any, { limit: 1 } as any);
    expect(String((replaced[0] as any)?.OwnerRecordId || '')).toBe('');
  });
});

test('document.attachment: Unbind rejects when owner write authorization denies', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_unbind_owner_denied');
    const fieldName = 'AttachmentField';
    const attachmentId = await createActiveObject(ownerRecordId, fieldName);
    await Attachment.UpdateById(
      attachmentId,
      {
        OwnerModel: 'unknown.Model',
        OwnerRecordId: ownerRecordId,
        FieldName: fieldName,
      } as any,
      ['Id'] as any
    );

    try {
      await Attachment.Unbind({
        AttachmentId: attachmentId,
        MutationId: uid('mutation_unbind_owner_denied'),
      });
      throw new Error('expected owner authorization denied on unbind');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('PERMISSION_DENIED');
      expect(oe.metadata?.stage).toBe('unbind');
    }

    const reloaded = await Attachment.Search(['Id', '=', attachmentId] as any, { limit: 1 } as any);
    expect(reloaded.length).toBe(1);
    expect(String((reloaded[0] as any)?.OwnerRecordId || '')).toBe(ownerRecordId);
  });
});

test('document.attachment: BatchDescribe allows same-company authenticated caller', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    for (const backend of ['db', 's3'] as const) {
      const ownerRecordId = uid(`owner_descriptor_allow_${backend}`);
      const fieldName = 'AttachmentField';
      const attachmentObjectId = await createActiveObjectForBackend(ownerRecordId, fieldName, backend);
      const bound = await bindToOwner(attachmentObjectId, ownerRecordId, fieldName, {
        DisplayFileName: 'descriptor.txt',
      });
      const described = await Attachment.BatchDescribe({ AttachmentIds: [bound.AttachmentId] });
      expect(described.Items[0]?.Descriptor.Id).toBe(bound.AttachmentId);
      expect(described.Items[0]?.Descriptor.FileName).toBe('descriptor.txt');
      expect(described.Items[0]?.Descriptor.DownloadUrl).toBe(`/_document/attachments/${bound.AttachmentId}/content`);
    }
  });
});

test('document.attachment: BatchDescribe rejects unauthenticated caller', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_descriptor_unauth');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);
    const bound = await bindToOwner(attachmentObjectId, ownerRecordId, fieldName);

    const jsCtx = ensureRequestContext();
    jsCtx.identity = {};

    try {
      await Attachment.BatchDescribe({ AttachmentIds: [bound.AttachmentId] });
      throw new Error('expected unauthenticated descriptor error');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('UNAUTHENTICATED');
    }
  });
});

test('document.attachment: BatchDescribe denies activeCompany mismatch', async () => {
  resetRequestContext();

  const ownerRecordId = uid('owner_descriptor_company_mismatch');
  const fieldName = 'AttachmentField';
  const attachmentObjectId = await withScope('cmp_desc_a', ['cmp_desc_a'], 'usr_desc_a', async () => {
    return createActiveObject(ownerRecordId, fieldName, 'cmp_desc_a');
  });

  const bound = await withScope('cmp_desc_a', ['cmp_desc_a'], 'usr_desc_a', async () => {
    return Attachment.Bind({
      AttachmentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_bind_descriptor_company_mismatch'),
    });
  });

  await withScope('cmp_desc_b', ['cmp_desc_a', 'cmp_desc_b'], 'usr_desc_a', async () => {
    const described = await Attachment.BatchDescribe({ AttachmentIds: [bound.AttachmentId] });
    expect(described.Items).toEqual([]);
  });
});

test('document.attachment: BatchDescribe denies owner record-rule false', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    for (const backend of ['db', 's3'] as const) {
      const ownerRecordId = uid(`owner_descriptor_rr_false_${backend}`);
      const fieldName = 'AttachmentField';
      const attachmentId = await createActiveObjectForBackend(ownerRecordId, fieldName, backend);
      await Attachment.UpdateById(
        attachmentId,
        {
          OwnerModel: 'unknown.Model',
          OwnerRecordId: ownerRecordId,
          FieldName: fieldName,
        } as any,
        ['Id'] as any
      );

      try {
        await Attachment.BatchDescribe({ AttachmentIds: [attachmentId] });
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

test('document.attachment: BatchDescribe denies owner field deny-read', async () => {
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
            reason: 'document_test_field_deny',
          };
        },
      },
      async () => {
        for (const backend of ['db', 's3'] as const) {
          const ownerRecordId = uid(`owner_descriptor_field_deny_${backend}`);
          const attachmentId = await createActiveObjectForBackend(ownerRecordId, 'AttachmentField', backend);
          await Attachment.UpdateById(
            attachmentId,
            {
              OwnerModel: 'auth.User',
              OwnerRecordId: ownerRecordId,
              FieldName: deniedFieldName,
            } as any,
            ['Id'] as any
          );

          try {
            await Attachment.BatchDescribe({ AttachmentIds: [attachmentId] });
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

test('document.attachment: ResolveDownloadContent returns read ticket and inline semantics', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_resolve_allow');
    const fieldName = 'AttachmentField';
    const attachmentId = await createUnboundAttachment({
      backend: 's3',
      mimeType: 'image/png',
      sizeBytes: 32,
    });
    await Attachment.UpdateById(
      attachmentId,
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: fieldName,
        DisplayFileName: 'cover.png',
        DownloadDisposition: 'inline',
      } as any,
      ['Id'] as any
    );

    const jsCtx = ensureRequestContext();
    const savedIdentity = jsCtx.identity;
    jsCtx.identity = {};
    try {
      await Attachment.ResolveDownloadContent({ AttachmentId: attachmentId });
      throw new Error('expected missing session identity to be rejected');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('UNAUTHENTICATED');
    } finally {
      jsCtx.identity = savedIdentity;
    }

    const resolved = await Attachment.ResolveDownloadContent({
      AttachmentId: attachmentId,
    });

    expect(resolved.AttachmentId).toBe(attachmentId);
    expect(resolved.MimeType).toBe('image/png');
    expect(resolved.SizeBytes).toBe(32);
    expect(resolved.ChecksumSha256).toBe(EMPTY_SHA256);
    expect(resolved.FileName).toBe('cover.png');
    expect(resolved.DownloadDisposition).toBe('inline');
    expect(resolved.Etag).toBe(`"sha256:${EMPTY_SHA256}"`);

    const readTicket = JSON.parse(resolved.PayloadReadTicket) as Record<string, unknown>;
    expect(readTicket.attachmentId).toBe(attachmentId);
    expect(String(readTicket.storedContentId || '')).toBeTruthy();
  });
});

test('document.attachment: ResolveDownloadContent downgrades inline to attachment for non-inline mime', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_resolve_attachment_only');
    const fieldName = 'AttachmentField';
    const checksumSha256 = 'a'.repeat(64);
    const attachmentId = await createUnboundAttachment({
      backend: 'db',
      mimeType: 'application/octet-stream',
      sizeBytes: 11,
      checksumSha256,
    });
    await Attachment.UpdateById(
      attachmentId,
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: fieldName,
        DownloadDisposition: 'inline',
      } as any,
      ['Id'] as any
    );

    const resolved = await Attachment.ResolveDownloadContent({
      AttachmentId: attachmentId,
    });

    expect(resolved.MimeType).toBe('application/octet-stream');
    expect(resolved.DownloadDisposition).toBe('attachment');
    expect(resolved.FileName).toBe(`attachment-${attachmentId}`);
    expect(resolved.Etag).toBe(`"sha256:${checksumSha256}"`);
  });
});

test('document.attachment: ResolveDownloadContent rejects activeCompany mismatch', async () => {
  resetRequestContext();

  const ownerRecordId = uid('owner_resolve_company_mismatch');
  const fieldName = 'AttachmentField';

  const attachmentObjectId = await withScope('cmp_resolve_a', ['cmp_resolve_a'], 'usr_resolve_a', async () => {
    return createActiveObject(ownerRecordId, fieldName, 'cmp_resolve_a');
  });

  const bound = await withScope('cmp_resolve_a', ['cmp_resolve_a'], 'usr_resolve_a', async () => {
    return Attachment.Bind({
      AttachmentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_resolve_company_mismatch'),
    });
  });

  await withScope('cmp_resolve_b', ['cmp_resolve_a', 'cmp_resolve_b'], 'usr_resolve_a', async () => {
    try {
      await Attachment.ResolveDownloadContent({
        AttachmentId: bound.AttachmentId,
      });
      throw new Error('expected company mismatch to be denied');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      const oe = err as ChoysumError;
      expect(oe.domain).toBe('document');
      expect(oe.code).toBe('NOT_FOUND');
    }
  });
});

test('document.attachment: ResolveDownloadContent keeps stable etag for same attachment', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_resolve_etag_stable');
    const fieldName = 'AttachmentField';
    const checksumSha256 = 'b'.repeat(64);
    const attachmentId = await createUnboundAttachment({
      backend: 'db',
      mimeType: 'text/plain',
      sizeBytes: 7,
      checksumSha256,
    });
    await Attachment.UpdateById(
      attachmentId,
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: fieldName,
        DisplayFileName: 'etag.txt',
        DownloadDisposition: 'attachment',
      } as any,
      ['Id'] as any
    );

    const first = await Attachment.ResolveDownloadContent({ AttachmentId: attachmentId });
    const second = await Attachment.ResolveDownloadContent({ AttachmentId: attachmentId });
    expect(first.Etag).toBe(`"sha256:${checksumSha256}"`);
    expect(second.Etag).toBe(first.Etag);
    expect(second.PayloadReadTicket).toBe(first.PayloadReadTicket);
  });
});

test('document.attachment: ResolveDownloadContent rejects unbound attachments', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const attachmentId = await createUnboundAttachment({
      backend: 'db',
      mimeType: 'text/plain',
      sizeBytes: 1,
    });
    try {
      await Attachment.ResolveDownloadContent({ AttachmentId: attachmentId });
      throw new Error('expected unbound download rejection');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    }
  });
});

test('document.attachment: BatchDescribe returns descriptors in request order', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_batch_describe_allow');
    const imageId = await createUnboundAttachment({
      backend: 'db',
      mimeType: 'image/png',
      sizeBytes: 8,
    });
    const textId = await createUnboundAttachment({
      backend: 'db',
      mimeType: 'text/plain',
      sizeBytes: 12,
    });
    await Attachment.UpdateById(
      imageId,
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: 'AttachmentField',
        DisplayFileName: 'cover.png',
        DownloadDisposition: 'inline',
      } as any,
      ['Id'] as any
    );
    await Attachment.UpdateById(
      textId,
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: 'AttachmentFieldSecond',
        DisplayFileName: 'notes.txt',
        DownloadDisposition: 'attachment',
      } as any,
      ['Id'] as any
    );

    const response = await Attachment.BatchDescribe({
      AttachmentIds: [textId, uid('missing_binding'), imageId, textId],
    });
    expect(response.Items.map(item => item.AttachmentId)).toEqual([textId, imageId]);
    expect(response.Items[0].DisplayName).toBe('notes.txt');
    expect(response.Items[0].PreviewUrl).toBeUndefined();
    expect(response.Items[1].DisplayName).toBe('cover.png');
    expect(response.Items[1].PreviewUrl).toBe(`/_document/attachments/${imageId}/content`);
  });
});

test('document.attachment: BatchDescribe rejects when attachmentIds exceeds max batch size', () => {
  const oversizedIds = Array.from({ length: 201 }, (_, i) => `bid_${i}`);
  let caught: ChoysumError | undefined;
  try {
    assertBatchDescribeReq({ AttachmentIds: oversizedIds } as any);
  } catch (err) {
    caught = err as ChoysumError;
  }
  expect(caught).toBeDefined();
  expect(caught!.domain).toBe('document');
  expect(caught!.code).toBe('INVALID_ARGUMENT');
  expect(caught!.metadata?.field).toBe('AttachmentIds');
});

test('document.attachment: BatchDescribe returns empty list for empty attachmentIds', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const response = await Attachment.BatchDescribe({ AttachmentIds: [] });
    expect(response.Items).toEqual([]);
  });
});

test('document.attachment: Bind patches presentation when rebinding the same attachment', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind_presentation');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);

    const first = await Attachment.Bind({
      AttachmentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      DisplayFileName: 'a.txt',
      DownloadDisposition: 'attachment',
      MutationId: uid('mutation_bind_presentation_1'),
    });
    const second = await Attachment.Bind({
      AttachmentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      DisplayFileName: 'b.txt',
      DownloadDisposition: 'inline',
      MutationId: uid('mutation_bind_presentation_2'),
    });

    expect(second.AttachmentId).toBe(first.AttachmentId);
    expect(second.Descriptor.FileName).toBe('b.txt');
  });
});

test('document.attachment: Bind clones an attachment already owned by another field', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind_clone');
    const attachmentObjectId = await createActiveObject(ownerRecordId, 'AttachmentField');
    const first = await bindToOwner(attachmentObjectId, ownerRecordId, 'AttachmentField');
    const cloned = await bindToOwner(attachmentObjectId, ownerRecordId, 'AttachmentFieldCopy');
    expect(cloned.AttachmentId).not.toBe(first.AttachmentId);
    const source = await Attachment.Search(['Id', '=', first.AttachmentId] as any, {
      limit: 1,
      fields: ['Id', 'StoredContentId'] as any,
    } as any);
    const copy = await Attachment.Search(['Id', '=', cloned.AttachmentId] as any, {
      limit: 1,
      fields: ['Id', 'StoredContentId'] as any,
    } as any);
    expect(String((copy[0] as any)?.StoredContentId || '')).toBe(String((source[0] as any)?.StoredContentId || ''));
  });
});

test('document.attachment: Unbind remains idempotent after owner fields are cleared', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_unbind_idempotent');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);
    const bound = await bindToOwner(attachmentObjectId, ownerRecordId, fieldName);
    const firstUnbind = await Attachment.Unbind({
      AttachmentId: bound.AttachmentId,
      MutationId: uid('mutation_unbind_idempotent_1'),
      Reason: 'clear',
    });
    expect(firstUnbind.AttachmentId).toBe(bound.AttachmentId);

    const secondUnbind = await Attachment.Unbind({
      AttachmentId: bound.AttachmentId,
      MutationId: uid('mutation_unbind_idempotent_2'),
      Reason: 'other',
    });
    expect(secondUnbind.AttachmentId).toBe(bound.AttachmentId);

    const imageId = await createUnboundAttachment({
      backend: 'db',
      mimeType: 'image/png',
      sizeBytes: 4,
    });
    await Attachment.UpdateById(
      imageId,
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_batch_no_display'),
        FieldName: 'AttachmentField',
      } as any,
      ['Id'] as any
    );
    const described = await Attachment.BatchDescribe({ AttachmentIds: [imageId] });
    expect(described.Items.length).toBe(1);
    expect(described.Items[0].DisplayName).toBeTruthy();
    expect(described.Items[0].PreviewUrl).toBeTruthy();
  });
});

test('document.attachment: ResolveDownloadContent rejects missing stored content', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const attachmentId = await createUnboundAttachment({
      backend: 'db',
      mimeType: 'text/plain',
      sizeBytes: 1,
    });
    await Attachment.UpdateById(
      attachmentId,
      {
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_resolve_missing_stored'),
        FieldName: 'AttachmentField',
      } as any,
      ['Id'] as any
    );
    const root: any = (globalThis as any).$choysum ?? {};
    await root.db.execute(
      'update document_attachment set stored_content_id = ? where id = ?',
      JSON.stringify([uid('missing_stored_content'), attachmentId])
    );
    try {
      await Attachment.ResolveDownloadContent({ AttachmentId: attachmentId });
      throw new Error('expected missing stored content');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('NOT_FOUND');
    }
  });
});

test('document.attachment: Bind no-ops presentation patch when values are unchanged', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind_noop_patch');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);
    const first = await Attachment.Bind({
      AttachmentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      DisplayFileName: 'same.txt',
      DownloadDisposition: 'attachment',
      MutationId: uid('mutation_bind_noop_1'),
    });
    const second = await Attachment.Bind({
      AttachmentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      DisplayFileName: 'same.txt',
      DownloadDisposition: 'attachment',
      MutationId: uid('mutation_bind_noop_2'),
    });
    expect(second.AttachmentId).toBe(first.AttachmentId);
    expect(second.Descriptor.FileName).toBe('same.txt');
  });
});

test('document.attachment: Unbind rejects missing attachments', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    try {
      await Attachment.Unbind({
        AttachmentId: uid('missing_binding_unbind'),
        MutationId: uid('mutation_unbind_missing'),
        Reason: 'other',
      });
      throw new Error('expected missing binding on unbind');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('NOT_FOUND');
    }
  });
});

test('document.attachment: BatchDescribe skips unbound and unknown attachments', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const unboundId = await createUnboundAttachment({
      backend: 'db',
      mimeType: 'text/plain',
      sizeBytes: 1,
    });
    const response = await Attachment.BatchDescribe({ AttachmentIds: [unboundId] });
    expect(response.Items).toEqual([]);
    const unknown = await Attachment.BatchDescribe({ AttachmentIds: [uid('batch_unknown_binding')] });
    expect(unknown.Items).toEqual([]);
  });
});

test('document.attachment: Bind rejects missing attachment in company scope', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    try {
      await Attachment.Bind({
        AttachmentId: uid('missing_bind_content'),
        OwnerModel: 'auth.User',
        OwnerRecordId: uid('owner_bind_missing_content'),
        FieldName: 'AttachmentField',
        MutationId: uid('mutation_bind_missing_content'),
      });
      throw new Error('expected missing active content on bind');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('NOT_FOUND');
    }
  });
});

test('document.attachment: content index helper skips rows without Id', () => {
  const indexed = documentIndexAttachmentsByIdForTest([{}, { Id: 'content_keep' }, { Id: '  ' }]);
  expect(indexed.size).toBe(1);
  expect(indexed.has('content_keep')).toBe(true);
});

test('document.attachment: Bind rejects content marked deleted by previous GC cleanup state', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind_cleanup_deleted');
    const attachmentObjectId = await createActiveObject(ownerRecordId, 'AttachmentField');
    await Attachment.UpdateById(
      attachmentObjectId,
      { MetadataJson: { cleanup: { state: 'deleted' } } } as any,
      ['Id'] as any
    );

    try {
      await Attachment.Bind({
        AttachmentId: attachmentObjectId,
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: 'AttachmentField',
        MutationId: uid('mutation_bind_cleanup_deleted'),
      });
      throw new Error('expected bind to reject cleanup-deleted content');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      expect((err as ChoysumError).code).toBe('NOT_FOUND');
    }
  });
});

test('document.attachment: Unbind replay after GC returns NotFound', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_unbind_after_gc');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);
    const bound = await bindToOwner(attachmentObjectId, ownerRecordId, fieldName);
    const mutationId = uid('mutation_unbind_before_gc');
    await Attachment.Unbind({
      AttachmentId: bound.AttachmentId,
      MutationId: mutationId,
      Reason: 'other',
    });

    await Attachment.RunGarbageCollection(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString());
    const remaining = await Attachment.Search(['Id', '=', bound.AttachmentId] as any, { limit: 1 } as any);
    expect(remaining.length).toBe(0);

    try {
      await Attachment.Unbind({
        AttachmentId: bound.AttachmentId,
        MutationId: mutationId,
        Reason: 'other',
      });
      throw new Error('expected unbind replay after GC to miss');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('NOT_FOUND');
    }
  });
});

test('document.attachment: Unbind replay rejects a mutationId recorded for another attachment', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const fieldName = 'AttachmentField';
    const firstOwner = uid('owner_unbind_mismatch_a');
    const secondOwner = uid('owner_unbind_mismatch_b');
    const firstContent = await createActiveObject(firstOwner, fieldName);
    const secondContent = await createActiveObject(secondOwner, fieldName);
    const firstBound = await bindToOwner(firstContent, firstOwner, fieldName);
    const secondBound = await bindToOwner(secondContent, secondOwner, fieldName);
    const mutationId = uid('mutation_unbind_mismatch');
    await Attachment.Unbind({
      AttachmentId: firstBound.AttachmentId,
      MutationId: mutationId,
      Reason: 'other',
    });

    try {
      await Attachment.Unbind({
        AttachmentId: secondBound.AttachmentId,
        MutationId: mutationId,
        Reason: 'other',
      });
      throw new Error('expected unbind replay binding mismatch');
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    }
  });
});

test('document.attachment: bind replay uses history when BindMutationId was replaced', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind_history');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);
    const firstMutation = uid('mutation_bind_history_1');
    const firstBind = await Attachment.Bind({
      AttachmentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: firstMutation,
    });
    await Attachment.Unbind({
      AttachmentId: firstBind.AttachmentId,
      MutationId: uid('mutation_unbind_history'),
      Reason: 'clear',
    });
    await Attachment.Bind({
      AttachmentId: firstBind.AttachmentId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_bind_history_2'),
    });
    const replay = await Attachment.Bind({
      AttachmentId: firstBind.AttachmentId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: firstMutation,
    });
    expect(replay.AttachmentId).toBe(firstBind.AttachmentId);
  });
});

test('document.attachment: Unbind tryLoadAttachment rethrows unexpected errors', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const originalSearch = Attachment.Search.bind(Attachment);
    (Attachment as any).Search = async (condition: any, options?: any) => {
      if (JSON.stringify(condition).includes('UnbindMutationId')) {
        return originalSearch(condition, options);
      }
      throw new Error('attachment load boom');
    };
    try {
      await Attachment.Unbind({
        AttachmentId: uid('unbind_load_boom'),
        MutationId: uid('mutation_unbind_load_boom'),
        Reason: 'other',
      });
      throw new Error('expected load boom');
    } catch (err) {
      expect(String((err as Error).message || err)).toMatch(/attachment load boom/);
    } finally {
      (Attachment as any).Search = originalSearch;
    }
  });
});

test('document.attachment: unbind replay without history still rejects another attachment id', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const fieldName = 'AttachmentField';
    const firstOwner = uid('owner_unbind_no_history_a');
    const secondOwner = uid('owner_unbind_no_history_b');
    const firstBound = await bindToOwner(await createActiveObject(firstOwner, fieldName), firstOwner, fieldName);
    const secondBound = await bindToOwner(await createActiveObject(secondOwner, fieldName), secondOwner, fieldName);
    const mutationId = uid('mutation_unbind_no_history');
    await Attachment.Unbind({
      AttachmentId: firstBound.AttachmentId,
      MutationId: mutationId,
      Reason: 'other',
    });
    await withTrustedDocumentWrite(async () => {
      await Attachment.UpdateById(firstBound.AttachmentId, { MetadataJson: {} } as any, ['Id', 'MetadataJson'] as any);
    });
    try {
      await Attachment.Unbind({
        AttachmentId: secondBound.AttachmentId,
        MutationId: mutationId,
        Reason: 'other',
      });
      throw new Error('expected unbind replay without history to reject');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    }
  });
});

test('document.attachment: Bind replay rejects a reused mutationId on a different owner field', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind_replay_owner');
    const attachmentObjectId = await createActiveObject(ownerRecordId, 'AttachmentField');
    const mutationId = uid('mutation_bind_replay_owner');
    await Attachment.Bind({
      AttachmentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: 'AttachmentField',
      MutationId: mutationId,
    });

    try {
      await Attachment.Bind({
        AttachmentId: attachmentObjectId,
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: 'AttachmentFieldCopy',
        MutationId: mutationId,
      });
      throw new Error('expected bind replay owner mismatch');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    }
  });
});

test('document.attachment: delayed unbind retry does not clear a later bind', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_unbind_delayed');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);
    const bound = await bindToOwner(attachmentObjectId, ownerRecordId, fieldName);
    const firstUnbindMutation = uid('mutation_unbind_delayed_1');
    await Attachment.Unbind({
      AttachmentId: bound.AttachmentId,
      MutationId: firstUnbindMutation,
      Reason: 'clear',
    });
    await Attachment.Bind({
      AttachmentId: bound.AttachmentId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_bind_delayed_2'),
    });
    await Attachment.Unbind({
      AttachmentId: bound.AttachmentId,
      MutationId: uid('mutation_unbind_delayed_2'),
      Reason: 'clear',
    });
    const rebound = await Attachment.Bind({
      AttachmentId: bound.AttachmentId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_bind_delayed_3'),
    });

    const replay = await Attachment.Unbind({
      AttachmentId: bound.AttachmentId,
      MutationId: firstUnbindMutation,
      Reason: 'clear',
    });
    expect(replay.AttachmentId).toBe(bound.AttachmentId);

    const rows = await Attachment.Search(['Id', '=', rebound.AttachmentId] as any, {
      limit: 1,
      fields: ['Id', 'OwnerRecordId', 'FieldName'] as any,
    } as any);
    expect(String((rows[0] as any)?.OwnerRecordId || '')).toBe(ownerRecordId);
    expect(String((rows[0] as any)?.FieldName || '')).toBe(fieldName);
  });
});

test('document.attachment: clone bind keeps the source display file name', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_clone_filename');
    const attachmentObjectId = await createActiveObject(ownerRecordId, 'AttachmentField');
    await Attachment.Bind({
      AttachmentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: 'AttachmentField',
      DisplayFileName: 'report.pdf',
      MutationId: uid('mutation_clone_filename_1'),
    });
    const cloned = await Attachment.Bind({
      AttachmentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: 'AttachmentFieldCopy',
      MutationId: uid('mutation_clone_filename_2'),
    });
    expect(cloned.Descriptor.FileName).toBe('report.pdf');
  });
});

test('document.attachment: delayed bind retry does not replace a later bind', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind_delayed');
    const fieldName = 'AttachmentField';
    const firstMutation = uid('mutation_bind_delayed_1');
    const firstObjectId = await createActiveObject(ownerRecordId, fieldName);
    const firstBind = await Attachment.Bind({
      AttachmentId: firstObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: firstMutation,
    });
    await Attachment.Unbind({
      AttachmentId: firstBind.AttachmentId,
      MutationId: uid('mutation_unbind_delayed_bind'),
      Reason: 'clear',
    });
    const secondObjectId = await createActiveObject(ownerRecordId, fieldName);
    const secondBind = await bindToOwner(secondObjectId, ownerRecordId, fieldName);

    const replay = await Attachment.Bind({
      AttachmentId: firstObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: firstMutation,
    });
    expect(replay.AttachmentId).toBe(firstBind.AttachmentId);

    const rows = await Attachment.Search(
      {
        And: [
          ['OwnerModel', '=', 'auth.User'],
          ['OwnerRecordId', '=', ownerRecordId],
          ['FieldName', '=', fieldName],
        ],
      } as any,
      { limit: 1, fields: ['Id'] as any } as any
    );
    expect(String((rows[0] as any)?.Id || '')).toBe(secondBind.AttachmentId);
  });
});

test('document.attachment: Bind replay rejects mutation ids from another company', async () => {
  resetRequestContext();
  const ownerRecordId = uid('owner_bind_company_replay');
  const mutationId = uid('mutation_bind_company_replay');
  const attachmentObjectId = await withScope('cmp_bind_replay_a', ['cmp_bind_replay_a'], 'usr_bind_replay', async () => {
    return createActiveObject(ownerRecordId, 'AttachmentField', 'cmp_bind_replay_a');
  });
  await withScope('cmp_bind_replay_a', ['cmp_bind_replay_a'], 'usr_bind_replay', async () => {
    await Attachment.Bind({
      AttachmentId: attachmentObjectId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: 'AttachmentField',
      MutationId: mutationId,
    });
  });
  await withScope('cmp_bind_replay_b', ['cmp_bind_replay_b'], 'usr_bind_replay', async () => {
    try {
      await Attachment.Bind({
        AttachmentId: attachmentObjectId,
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: 'AttachmentField',
        MutationId: mutationId,
      });
      throw new Error('expected bind replay company mismatch');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    }
  });
});

test('document.attachment: Unbind rethrows unexpected load errors', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const originalSearch = Attachment.Search.bind(Attachment);
    (Attachment as any).Search = async () => {
      throw new Error('attachment search boom');
    };
    try {
      await Attachment.Unbind({
        AttachmentId: uid('unbind_search_boom'),
        MutationId: uid('mutation_unbind_search_boom'),
        Reason: 'other',
      });
      throw new Error('expected search boom');
    } catch (err) {
      expect(String((err as Error).message || err)).toMatch(/attachment search boom/);
    } finally {
      (Attachment as any).Search = originalSearch;
    }
  });
});

test('document.attachment: UnbindAllForOwnerDelete clears bound rows and ignores empty ids', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    await Attachment.UnbindAllForOwnerDelete({
      OwnerModel: 'auth.User',
      OwnerRecordIds: [],
      FieldNames: ['AttachmentField'],
    });
    await Attachment.UnbindAllForOwnerDelete({
      OwnerModel: 'auth.User',
      OwnerRecordIds: [uid('owner_delete_empty_fields')],
      FieldNames: [],
    });
    const ownerRecordId = uid('owner_delete_unbind');
    const attachmentObjectId = await createActiveObject(ownerRecordId, 'AttachmentField');
    const bound = await bindToOwner(attachmentObjectId, ownerRecordId, 'AttachmentField');
    await Attachment.UnbindAllForOwnerDelete({
      OwnerModel: 'auth.User',
      OwnerRecordIds: [ownerRecordId],
      FieldNames: ['AttachmentField'],
    });
    const rows = await Attachment.Search(['Id', '=', bound.AttachmentId] as any, {
      limit: 1,
      fields: ['Id', 'OwnerRecordId', 'UnboundAt'] as any,
    } as any);
    expect(String((rows[0] as any)?.OwnerRecordId || '')).toBe('');
    expect((rows[0] as any)?.UnboundAt).toBeTruthy();
  });
});

test('document.attachment: UnbindAllForOwnerDelete succeeds when attachment field write is denied', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_delete_write_deny');
    const attachmentObjectId = await createActiveObject(ownerRecordId, 'AttachmentField');
    const bound = await bindToOwner(attachmentObjectId, ownerRecordId, 'AttachmentField');
    await withDocumentAuthUserStubOverride(
      {
        GetFieldRuleSpec: async () => ({
          denyReadFields: [],
          denyWriteFields: ['AttachmentField'],
          reason: 'document_test_field_write_deny',
        }),
      },
      async () => {
        await Attachment.UnbindAllForOwnerDelete({
          OwnerModel: 'auth.User',
          OwnerRecordIds: [ownerRecordId],
          FieldNames: ['AttachmentField'],
        });
      }
    );
    const rows = await Attachment.Search(['Id', '=', bound.AttachmentId] as any, {
      limit: 1,
      fields: ['Id', 'OwnerRecordId'] as any,
    } as any);
    expect(String((rows[0] as any)?.OwnerRecordId || '')).toBe('');
  });
});

test('document.attachment: unbind replay returns the original GcEligibleAfter after rebind', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_unbind_snapshot');
    const fieldName = 'AttachmentField';
    const attachmentObjectId = await createActiveObject(ownerRecordId, fieldName);
    const bound = await bindToOwner(attachmentObjectId, ownerRecordId, fieldName);
    const mutationId = uid('mutation_unbind_snapshot');
    const first = await Attachment.Unbind({
      AttachmentId: bound.AttachmentId,
      MutationId: mutationId,
      Reason: 'clear',
    });
    await Attachment.Bind({
      AttachmentId: bound.AttachmentId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: fieldName,
      MutationId: uid('mutation_bind_after_snapshot'),
    });
    const replay = await Attachment.Unbind({
      AttachmentId: bound.AttachmentId,
      MutationId: mutationId,
      Reason: 'clear',
    });
    expect(replay.GcEligibleAfter).toBe(first.GcEligibleAfter);
    const rows = await Attachment.Search(['Id', '=', bound.AttachmentId] as any, {
      limit: 1,
      fields: ['Id', 'OwnerRecordId'] as any,
    } as any);
    expect(String((rows[0] as any)?.OwnerRecordId || '')).toBe(ownerRecordId);
  });
});

test('document.attachment: unbind replay rejects never-bound rows without owner fields', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const attachmentId = await createUnboundAttachment({
      backend: 'db',
      mimeType: 'text/plain',
      sizeBytes: 1,
    });
    const mutationId = uid('mutation_unbind_never_bound');
    await Attachment.Unbind({
      AttachmentId: attachmentId,
      MutationId: mutationId,
      Reason: 'other',
    });
    try {
      await Attachment.Unbind({
        AttachmentId: attachmentId,
        MutationId: mutationId,
        Reason: 'other',
      });
      throw new Error('expected missing owner fields');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    }
  });
});

test('document.attachment: unbind rejects a mutationId already used by another attachment', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerA = uid('owner_unbind_cross_a');
    const ownerB = uid('owner_unbind_cross_b');
    const firstId = await createActiveObject(ownerA, 'AttachmentField');
    const secondId = await createActiveObject(ownerB, 'AttachmentField');
    const first = await bindToOwner(firstId, ownerA, 'AttachmentField');
    const second = await bindToOwner(secondId, ownerB, 'AttachmentField');
    const mutationId = uid('mutation_unbind_cross');
    await Attachment.Unbind({
      AttachmentId: first.AttachmentId,
      MutationId: mutationId,
      Reason: 'clear',
    });
    try {
      await Attachment.Unbind({
        AttachmentId: second.AttachmentId,
        MutationId: mutationId,
        Reason: 'clear',
      });
      throw new Error('expected cross-attachment mutation reuse');
    } catch (err) {
      expect((err as ChoysumError).code).toBe('FAILED_PRECONDITION');
    }
  });
});

test('document.attachment: bind replacement restores the previous attachment when the new bind fails', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_bind_restore');
    const fieldName = 'AttachmentField';
    const firstId = await createActiveObject(ownerRecordId, fieldName);
    const first = await bindToOwner(firstId, ownerRecordId, fieldName);
    const secondId = await createActiveObject(ownerRecordId, fieldName);
    const originalUpdate = Attachment.UpdateById.bind(Attachment);
    (Attachment as any).UpdateById = async (id: string, values: any, fields?: any) => {
      if (String(id) === String(secondId) && values?.OwnerRecordId) {
        throw new Error('bind replacement boom');
      }
      return originalUpdate(id, values, fields);
    };
    try {
      await Attachment.Bind({
        AttachmentId: secondId,
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: fieldName,
        MutationId: uid('mutation_bind_restore'),
      });
      throw new Error('expected bind replacement failure');
    } catch (err) {
      expect(String((err as Error).message || err)).toMatch(/bind replacement boom/);
    } finally {
      (Attachment as any).UpdateById = originalUpdate;
    }
    const rows = await Attachment.Search(
      {
        And: [
          ['OwnerModel', '=', 'auth.User'],
          ['OwnerRecordId', '=', ownerRecordId],
          ['FieldName', '=', fieldName],
        ],
      } as any,
      { limit: 1, fields: ['Id'] as any } as any
    );
    expect(String((rows[0] as any)?.Id || '')).toBe(first.AttachmentId);
  });
});

test('document.attachment: clone presentation rebind persists replay history on the source', async () => {
  resetRequestContext();
  await withDocumentScope(async () => {
    const ownerRecordId = uid('owner_clone_rebind');
    const sourceId = await createActiveObject(ownerRecordId, 'AttachmentField');
    await bindToOwner(sourceId, ownerRecordId, 'AttachmentField');
    const cloned = await Attachment.Bind({
      AttachmentId: sourceId,
      OwnerModel: 'auth.User',
      OwnerRecordId: ownerRecordId,
      FieldName: 'AttachmentFieldCopy',
      MutationId: uid('mutation_clone_rebind_1'),
    });
    const originalCreate = Attachment.Create.bind(Attachment);
    (Attachment as any).Create = async () => ({ Id: cloned.AttachmentId });
    try {
      const patched = await Attachment.Bind({
        AttachmentId: sourceId,
        OwnerModel: 'auth.User',
        OwnerRecordId: ownerRecordId,
        FieldName: 'AttachmentFieldCopy',
        DisplayFileName: 'clone-rebind.txt',
        MutationId: uid('mutation_clone_rebind_2'),
      });
      expect(patched.AttachmentId).toBe(cloned.AttachmentId);
      expect(patched.Descriptor.FileName).toBe('clone-rebind.txt');
    } finally {
      (Attachment as any).Create = originalCreate;
    }
  });
});

test('document owner auth fixtures: restore env and suite-owned RR/FR fixtures (binding suite)', async () => {
  await restoreDocumentOwnerAuthFixtures();
});
