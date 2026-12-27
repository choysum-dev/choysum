// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  isTrustedJobLifecycleWrite,
  isTrustedTransferWrite,
  withTrustedJobLifecycleWrite,
  withTrustedTransferWrite,
} from '@/task/service/models/_lifecycle_write';

function ensureRequestContext(): any {
  const root: any = (globalThis as any).$choysum;
  if (!root) throw new Error('missing global $choysum');
  if (!root.request) root.request = {};
  if (!root.request.context) root.request.context = {};
  const jsCtx = root.request.context;
  if (!jsCtx.ctx) jsCtx.ctx = {};
  if (!jsCtx.req) jsCtx.req = {};
  if (!jsCtx.identity) jsCtx.identity = {};
  return jsCtx;
}

test('trusted job and transfer writes nest on the request bag', async () => {
  const jsCtx = ensureRequestContext();
  jsCtx.req = { depth: 0 };
  expect(isTrustedJobLifecycleWrite()).toBe(false);
  expect(isTrustedTransferWrite()).toBe(false);
  await withTrustedJobLifecycleWrite(async () => {
    expect(isTrustedJobLifecycleWrite()).toBe(true);
    await withTrustedJobLifecycleWrite(async () => {
      expect(isTrustedJobLifecycleWrite()).toBe(true);
    });
    expect(isTrustedJobLifecycleWrite()).toBe(true);
  });
  expect(isTrustedJobLifecycleWrite()).toBe(false);

  await withTrustedTransferWrite(async () => {
    expect(isTrustedTransferWrite()).toBe(true);
    await withTrustedTransferWrite(async () => {
      expect(isTrustedTransferWrite()).toBe(true);
    });
    expect(isTrustedTransferWrite()).toBe(true);
  });
  expect(isTrustedTransferWrite()).toBe(false);
});

test('trusted writes fall back to unbound depth when the request bag is missing', async () => {
  const jsCtx = ensureRequestContext();
  const previousReq = jsCtx.req;
  jsCtx.req = undefined;
  try {
    expect(isTrustedJobLifecycleWrite()).toBe(false);
    await withTrustedJobLifecycleWrite(async () => {
      expect(isTrustedJobLifecycleWrite()).toBe(true);
    });
    expect(isTrustedJobLifecycleWrite()).toBe(false);

    expect(isTrustedTransferWrite()).toBe(false);
    await withTrustedTransferWrite(async () => {
      expect(isTrustedTransferWrite()).toBe(true);
    });
    expect(isTrustedTransferWrite()).toBe(false);
  } finally {
    jsCtx.req = previousReq;
  }
});
