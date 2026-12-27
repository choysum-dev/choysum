// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ChoysumError } from '@/core/service/error';
import { DocumentErrCode } from '../error';
import { assertDownloadDisposition, parseBindResp, parseUnbindResp } from '../models/_attachment_binding_codec';

test('document.binding_codec: assertDownloadDisposition defaults blank and accepts whitelist', () => {
  expect(assertDownloadDisposition(undefined)).toBe('attachment');
  expect(assertDownloadDisposition('')).toBe('attachment');
  expect(assertDownloadDisposition('Inline')).toBe('inline');
  expect(assertDownloadDisposition('ATTACHMENT')).toBe('attachment');
});

test('document.binding_codec: assertDownloadDisposition maps invalid values to domain INVALID_ARGUMENT', () => {
  let caught: ChoysumError | undefined;
  try {
    assertDownloadDisposition('stream');
  } catch (err) {
    caught = err as ChoysumError;
  }
  expect(caught).toBeDefined();
  expect(caught!.domain).toBe('document');
  expect(caught!.code).toBe(DocumentErrCode.INVALID_ARGUMENT);
  expect(String(caught!.message)).toMatch(/inline or attachment/i);
  expect(caught!.metadata).toMatchObject({ downloadDisposition: 'stream' });
});

test('document.binding_codec: parseBindResp and parseUnbindResp accept PascalCase and legacy camelCase snapshots', () => {
  const pascalBind = parseBindResp({
    AttachmentBindingId: 'bnd-1',
    Status: 'active',
    Descriptor: {
      Id: 'bnd-1',
      FileName: 'a.txt',
      MimeType: 'text/plain',
      SizeBytes: 3,
      ChecksumSha256: 'abc',
      DownloadUrl: '/_document/bindings/bnd-1/content',
    },
  });
  expect(pascalBind?.AttachmentBindingId).toBe('bnd-1');
  expect(pascalBind?.Descriptor.FileName).toBe('a.txt');

  const camelBind = parseBindResp({
    attachmentBindingId: 'bnd-2',
    status: 'active',
    descriptor: {
      id: 'bnd-2',
      fileName: 'b.txt',
      mimeType: 'text/plain',
      sizeBytes: 4,
      checksumSha256: 'def',
      downloadUrl: '/_document/bindings/bnd-2/content',
    },
  });
  expect(camelBind?.AttachmentBindingId).toBe('bnd-2');
  expect(camelBind?.Descriptor.MimeType).toBe('text/plain');

  expect(parseUnbindResp({ AttachmentBindingId: 'bnd-1', Status: 'unbound', GcEligibleAfter: '2026-01-01T00:00:00.000Z' })?.Status).toBe(
    'unbound'
  );
  expect(parseUnbindResp({ attachmentBindingId: 'bnd-2', status: 'unbound', gcEligibleAfter: '2026-01-02T00:00:00.000Z' })?.GcEligibleAfter).toBe(
    '2026-01-02T00:00:00.000Z'
  );
  expect(
    parseBindResp({
      AttachmentBindingId: 'bnd-1',
      Status: 'broken',
      Descriptor: {
        Id: 'bnd-1',
        FileName: 'a.txt',
        MimeType: 'text/plain',
        SizeBytes: 3,
        ChecksumSha256: 'abc',
        DownloadUrl: '/_document/bindings/bnd-1/content',
      },
    })
  ).toBeNull();
  expect(
    parseBindResp({
      attachmentBindingId: 'bnd-2',
      status: 'broken',
      descriptor: {
        id: 'bnd-2',
        fileName: 'b.txt',
        mimeType: 'text/plain',
        sizeBytes: 4,
        checksumSha256: 'def',
        downloadUrl: '/_document/bindings/bnd-2/content',
      },
    })
  ).toBeNull();
  expect(parseUnbindResp({ AttachmentBindingId: 'bnd-1', Status: 'broken', GcEligibleAfter: '2026-01-01T00:00:00.000Z' })).toBeNull();
  expect(parseUnbindResp({ attachmentBindingId: 'bnd-2', status: 'broken', gcEligibleAfter: '2026-01-02T00:00:00.000Z' })).toBeNull();
});
