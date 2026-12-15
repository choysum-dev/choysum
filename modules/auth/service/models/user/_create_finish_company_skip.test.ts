// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { beginUserCreateFinishCompanySkip, requireCreatedUserId } from './_create_finish_company_skip';
import { AuthErrCode } from '../../error';

test('beginUserCreateFinishCompanySkip: undefined request is a no-op', () => {
  const release = beginUserCreateFinishCompanySkip(undefined);
  expect(typeof release).toBe('function');
  release();
});

test('beginUserCreateFinishCompanySkip: restores empty req after outer release', () => {
  const req: Record<string, unknown> = {};
  const release = beginUserCreateFinishCompanySkip(req);
  expect(req.companyMode).toBe('skip');
  release();
  expect(Object.prototype.hasOwnProperty.call(req, 'companyMode')).toBe(false);
  expect(Object.prototype.hasOwnProperty.call(req, '__userCreateFinishCompanySkipDepth')).toBe(false);
});

test('beginUserCreateFinishCompanySkip: nested depth decrements before restoring companyMode', () => {
  const req: Record<string, unknown> = { companyMode: 'default' };
  const releaseOuter = beginUserCreateFinishCompanySkip(req);
  const releaseInner = beginUserCreateFinishCompanySkip(req);
  expect(req.companyMode).toBe('skip');
  releaseInner();
  expect(req.companyMode).toBe('skip');
  releaseOuter();
  expect(req.companyMode).toBe('default');
});

test('requireCreatedUserId: rejects empty Id', () => {
  let err: unknown;
  try {
    requireCreatedUserId({});
  } catch (e) {
    err = e;
  }
  expect(err).toBeTruthy();
  expect((err as { code?: string }).code).toBe(AuthErrCode.USER_CREATION_FAILED);
});

test('requireCreatedUserId: returns trimmed Id', () => {
  expect(requireCreatedUserId({ Id: '  u1  ' })).toBe('u1');
});