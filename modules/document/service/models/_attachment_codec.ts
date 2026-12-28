// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  normalizeOptionalString,
  normalizeOptionalNonNegativeInt,
  normalizeChecksumSha256,
  parseDownloadDisposition,
} from '@/core/service/utils/normalization';
import { createTranslate } from '@/core/service/i18n';
import {
  DownloadDisposition,
  BindReq,
  UnbindReq,
  BatchDescribeReq,
  ResolveDownloadContentReq,
  PrincipalContext,
} from '../contracts';
import { DocumentErrCode, GrpcCode, throwDocumentError } from '../error';
import type Attachment from './attachment';
import { requireText, normalizeCompanyIdList, rejectLegacyPrincipalField } from './_document_bridge';
import { inlineMimeAllowed, mimeSuffix } from '@/core/service/utils/mime';

const { _t } = createTranslate('document');

type NormalizedBindReq = {
  attachmentId: string;
  ownerModel: string;
  ownerRecordId: string;
  fieldName: string;
  displayFileName?: string;
  downloadDisposition: DownloadDisposition;
  mutationId: string;
};

type NormalizedUnbindReq = {
  attachmentId: string;
  mutationId: string;
  reason?: string;
};

type NormalizedBatchDescribeReq = {
  attachmentIds: string[];
};

type NormalizedResolveDownloadContentReq = {
  attachmentId: string;
};

export type ResolvedDownloadSemantics = {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  checksumSha256?: string;
  downloadDisposition: DownloadDisposition;
  etag?: string;
};

export function assertBindReq(req: BindReq | undefined | null): NormalizedBindReq {
  return {
    attachmentId: requireText(req?.AttachmentId, 'AttachmentId'),
    ownerModel: requireText(req?.OwnerModel, 'OwnerModel'),
    ownerRecordId: requireText(req?.OwnerRecordId, 'OwnerRecordId'),
    fieldName: requireText(req?.FieldName, 'FieldName'),
    displayFileName: normalizeOptionalString(req?.DisplayFileName),
    downloadDisposition: assertDownloadDisposition(req?.DownloadDisposition),
    mutationId: requireText(req?.MutationId, 'MutationId'),
  };
}

export function assertUnbindReq(req: UnbindReq | undefined | null): NormalizedUnbindReq {
  return {
    attachmentId: requireText(req?.AttachmentId, 'AttachmentId'),
    mutationId: requireText(req?.MutationId, 'MutationId'),
    reason: normalizeOptionalString(req?.Reason),
  };
}

export function assertBatchDescribeReq(req: BatchDescribeReq | undefined | null): NormalizedBatchDescribeReq {
  const rawIds = req?.AttachmentIds;
  if (rawIds === undefined || rawIds === null) {
    return { attachmentIds: [] };
  }
  if (!Array.isArray(rawIds)) {
    throwDocumentError(
      DocumentErrCode.INVALID_ARGUMENT,
      _t('AttachmentIds must be an array', { scope: 'service/models/_attachment_codec' }),
      GrpcCode.InvalidArgument,
      {
        field: 'AttachmentIds',
      }
    );
  }

  const MAX_BATCH_SIZE = 200;
  if (rawIds.length > MAX_BATCH_SIZE) {
    throwDocumentError(
      DocumentErrCode.INVALID_ARGUMENT,
      _t('AttachmentIds exceeds maximum batch size of %s', { scope: 'service/models/_attachment_codec' }, MAX_BATCH_SIZE),
      GrpcCode.InvalidArgument,
      {
        field: 'AttachmentIds',
      }
    );
  }

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const rawId of rawIds) {
    const attachmentId = requireText(rawId, 'AttachmentId');
    if (seen.has(attachmentId)) {
      continue;
    }
    seen.add(attachmentId);
    deduped.push(attachmentId);
  }
  return { attachmentIds: deduped };
}

export function assertResolveDownloadContentReq(req: ResolveDownloadContentReq | undefined | null): NormalizedResolveDownloadContentReq {
  rejectLegacyPrincipalField(req, 'resolve_download_content');
  return {
    attachmentId: requireText(req?.AttachmentId, 'AttachmentId'),
  };
}

export function normalizePrincipalCompanyIds(principal: PrincipalContext, activeCompanyId: string): string[] {
  return normalizeCompanyIdList(principal.enabledCompanyIds, activeCompanyId);
}

export function assertDownloadDisposition(value: unknown): DownloadDisposition {
  const parsed = parseDownloadDisposition(value);
  if (!parsed.ok) {
    throwDocumentError(
      DocumentErrCode.INVALID_ARGUMENT,
      _t('downloadDisposition must be inline or attachment', { scope: 'service/models/_attachment_codec' }),
      GrpcCode.InvalidArgument,
      {
        downloadDisposition: parsed.raw,
      }
    );
  }
  return parsed.value ?? 'attachment';
}

export function resolveDownloadSemantics(attachment: Attachment): ResolvedDownloadSemantics {
  const mimeType = normalizeOptionalString(attachment.MimeType) ?? 'application/octet-stream';
  const sizeBytes = normalizeOptionalNonNegativeInt(attachment.SizeBytes) ?? 0;
  const checksumSha256 = normalizeChecksumSha256(attachment.ChecksumSha256);

  return {
    fileName: buildFileName(attachment),
    mimeType,
    sizeBytes,
    checksumSha256,
    downloadDisposition: resolveDownloadDispositionForResponse(attachment.DownloadDisposition, mimeType),
    etag: buildEtag(checksumSha256),
  };
}

export function resolveDownloadDispositionForResponse(value: unknown, mimeType: string): DownloadDisposition {
  const requested = assertDownloadDisposition(value);
  if (requested === 'inline' && inlineMimeAllowed(mimeType)) {
    return 'inline';
  }
  return 'attachment';
}

export function buildEtag(checksumSha256: string | undefined): string | undefined {
  if (!checksumSha256) return undefined;
  return `"sha256:${checksumSha256}"`;
}

export function buildFileName(attachment: Attachment): string {
  const displayFileName = normalizeOptionalString(attachment.DisplayFileName);
  if (displayFileName) {
    return displayFileName;
  }

  const mime = normalizeOptionalString(attachment.MimeType) ?? '';
  const suffix = mimeSuffix(mime);
  const attachmentId = requireText(attachment.Id, 'attachmentId');
  return `attachment-${attachmentId}${suffix}`;
}

export function buildPayloadReadTicket(attachmentId: string, storedContentId: string): string {
  return JSON.stringify({
    attachmentId,
    storedContentId,
  });
}

export function buildDescriptor(attachment: Attachment): import('../contracts').AttachmentDescriptor {
  const attachmentId = requireText(attachment.Id, 'attachmentId');
  const semantics = resolveDownloadSemantics(attachment);
  return {
    Id: attachmentId,
    FileName: semantics.fileName,
    MimeType: semantics.mimeType,
    SizeBytes: semantics.sizeBytes,
    ChecksumSha256: semantics.checksumSha256 ?? '',
    DownloadUrl: `/_document/attachments/${attachmentId}/content`,
  };
}

export function assertCompanyMatch(
  actualCompanyId: string,
  expectedCompanyId: string,
  stage: 'bind' | 'unbind' | 'descriptor' | 'resolve_download_content',
  metadata: Record<string, unknown>
): void {
  if (actualCompanyId === expectedCompanyId) return;
  throwDocumentError(
    DocumentErrCode.PERMISSION_DENIED,
    _t('Attachment resource company scope mismatch', { scope: 'service/models/_attachment_codec' }),
    GrpcCode.PermissionDenied,
    {
      stage,
      ...metadata,
      expectedCompanyId,
      actualCompanyId,
    }
  );
}
