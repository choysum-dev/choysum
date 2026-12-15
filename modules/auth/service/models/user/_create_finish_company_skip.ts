// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { newAuthError, AuthErrCode, GrpcCode } from '../../error';
import { _t } from '../../i18n';

/** Fail when a password-path seed insert did not return an Id. */
export function requireCreatedUserId(seeded: { Id?: string } | null | undefined): string {
  const id = String(seeded?.Id || '').trim();
  if (!id) {
    throw newAuthError({
      code: AuthErrCode.USER_CREATION_FAILED,
      message: _t('User creation failed: missing user id', { scope: 'service/models/user' }),
    }).withGrpcCode(GrpcCode.Internal);
  }
  return id;
}

/** Depth-tracked companyMode=skip for User create finish (record rules + company scope). */
export function beginUserCreateFinishCompanySkip(req: Record<string, unknown> | undefined): () => void {
  if (!req) return () => {};
  const depthKey = '__userCreateFinishCompanySkipDepth';
  const nextDepth = (typeof req[depthKey] === 'number' ? req[depthKey] : 0) + 1;
  req[depthKey] = nextDepth;
  const hadOwnCompanyMode = nextDepth === 1 && Object.prototype.hasOwnProperty.call(req, 'companyMode');
  const prevCompanyMode = nextDepth === 1 ? req.companyMode : undefined;
  if (nextDepth === 1) req.companyMode = 'skip';
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const depth = typeof req[depthKey] === 'number' ? req[depthKey] : 1;
    const remaining = depth - 1;
    if (remaining <= 0) {
      delete req[depthKey];
      if (hadOwnCompanyMode) req.companyMode = prevCompanyMode;
      else delete req.companyMode;
    } else {
      req[depthKey] = remaining;
    }
  };
}