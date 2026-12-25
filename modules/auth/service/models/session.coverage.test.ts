// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getCurrentReq } from '@/core/service/api/context';
import Session, { isServerTrustedSessionIpWrite, withTrustedSessionIpWrite } from './session';
import Token from './token';

test('withTrustedSessionIpWrite tracks unbound and nested request depth', async () => {
  const prevReq = (globalThis as any).$choysum?.request;
  if ((globalThis as any).$choysum) {
    (globalThis as any).$choysum.request = undefined;
  }
  expect(await withTrustedSessionIpWrite(async () => isServerTrustedSessionIpWrite())).toBe(true);
  expect(isServerTrustedSessionIpWrite()).toBe(false);

  if (prevReq !== undefined && (globalThis as any).$choysum) {
    (globalThis as any).$choysum.request = prevReq;
  }
  const req = getCurrentReq();
  expect(req != null).toBe(true);
  await withTrustedSessionIpWrite(async () => {
    expect(isServerTrustedSessionIpWrite()).toBe(true);
    await withTrustedSessionIpWrite(async () => {
      expect(isServerTrustedSessionIpWrite()).toBe(true);
    });
    expect(isServerTrustedSessionIpWrite()).toBe(true);
  });
  expect(isServerTrustedSessionIpWrite()).toBe(false);
});

test('Session.computeAccessTokenRecordId returns null without a jti or when lookup fails', async () => {
  const row = Object.create(Session.prototype) as Session;
  (row as any).AccessTokenId = '';
  expect(await row.computeAccessTokenRecordId()).toBe(null);

  const orig = Token.Search;
  (Token as any).Search = async () => {
    throw new Error('token lookup failed');
  };
  try {
    (row as any).AccessTokenId = 'jti-missing';
    expect(await row.computeAccessTokenRecordId()).toBe(null);
  } finally {
    (Token as any).Search = orig;
  }

  (Token as any).Search = async () => [];
  try {
    (row as any).AccessTokenId = 'jti-empty';
    expect(await row.computeAccessTokenRecordId()).toBe(null);
  } finally {
    (Token as any).Search = orig;
  }
});
