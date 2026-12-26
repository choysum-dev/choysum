// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Code, ConnectError } from '@connectrpc/connect';
import { ChoysumError, GrpcCode } from '../../error';
import { isSessionRejectedError } from './session_rejected';

test('isSessionRejectedError: ConnectError Unauthenticated', () => {
  expect(isSessionRejectedError(new ConnectError('missing authentication token', Code.Unauthenticated))).toBe(
    true
  );
});

test('isSessionRejectedError: ChoysumError Unauthenticated and wrapped cause', () => {
  const direct = new ChoysumError({
    domain: 'api',
    code: 'UNKNOWN',
    message: 'denied',
  }).withGrpcCode(GrpcCode.Unauthenticated);
  expect(isSessionRejectedError(direct)).toBe(true);

  const wrapped = new ChoysumError({
    domain: 'auth',
    code: 'USER_LOADING_FAILED',
    message: 'Failed to load user details',
  });
  wrapped.cause = new ConnectError('token signature is invalid', Code.Unauthenticated);
  expect(isSessionRejectedError(wrapped)).toBe(true);
});

test('isSessionRejectedError: keeps ordinary Browse failures', () => {
  expect(isSessionRejectedError(new Error('browse down'))).toBe(false);
  expect(
    isSessionRejectedError(
      new ChoysumError({
        domain: 'auth',
        code: 'USER_LOADING_FAILED',
        message: 'Failed to load user details',
      })
    )
  ).toBe(false);
  expect(isSessionRejectedError(new Error('missing authentication token'))).toBe(false);
  expect(isSessionRejectedError('token signature is invalid')).toBe(false);
});

test('isSessionRejectedError: duck-typed code and unauthenticated status prefix', () => {
  expect(isSessionRejectedError({ code: Code.Unauthenticated })).toBe(false);
  const coded = new Error('denied') as Error & { code?: number };
  coded.code = Code.Unauthenticated;
  expect(isSessionRejectedError(coded)).toBe(true);
  expect(isSessionRejectedError(new Error('[unauthenticated] invalid token'))).toBe(true);
  expect(isSessionRejectedError(new Error('proxy [unauthenticated] upstream'))).toBe(false);
  expect(isSessionRejectedError('[unauthenticated] invalid token')).toBe(false);
});
