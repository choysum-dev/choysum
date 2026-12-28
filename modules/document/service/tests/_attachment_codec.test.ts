// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ChoysumError } from '@/core/service/error';
import { DocumentErrCode } from '../error';
import { assertBatchDescribeReq, assertCompanyMatch, assertDownloadDisposition } from '../models/_attachment_codec';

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

test('document.binding_codec: assertBatchDescribeReq treats missing ids as empty and rejects non-arrays', () => {
  expect(assertBatchDescribeReq(undefined)).toEqual({ attachmentIds: [] });
  expect(assertBatchDescribeReq({} as any)).toEqual({ attachmentIds: [] });

  let caught: ChoysumError | undefined;
  try {
    assertBatchDescribeReq({ AttachmentIds: 'nope' } as any);
  } catch (err) {
    caught = err as ChoysumError;
  }
  expect(caught).toBeDefined();
  expect(caught!.code).toBe(DocumentErrCode.INVALID_ARGUMENT);
});

test('document.binding_codec: assertCompanyMatch accepts same company and rejects mismatch', () => {
  expect(() => assertCompanyMatch('cmp-a', 'cmp-a', 'bind', { attachmentId: 'att-1' })).not.toThrow();
  let caught: ChoysumError | undefined;
  try {
    assertCompanyMatch('cmp-a', 'cmp-b', 'resolve_download_content', { attachmentId: 'att-1' });
  } catch (err) {
    caught = err as ChoysumError;
  }
  expect(caught).toBeDefined();
  expect(caught!.code).toBe(DocumentErrCode.PERMISSION_DENIED);
});
