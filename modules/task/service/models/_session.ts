// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getActiveCompanyId, getUserId } from '@/core/service/api/context';
import { GrpcCode, TaskErrCode, throwTaskError } from '../error';
import { _t } from '../i18n';

/** Session user id required for interactive task writes and enqueue verbs. */
export function requireSessionUserId(action: string): string {
  const userId = String(getUserId() || '').trim();
  if (!userId) {
    throwTaskError(
      TaskErrCode.UNAUTHENTICATED,
      _t('authenticated user is required to %s', { scope: 'service/models/_session' }, action),
      GrpcCode.Unauthenticated,
    );
  }
  return userId;
}

/** Active company id when the session has one; empty means no company context. */
export function optionalSessionCompanyId(): string | undefined {
  const companyId = String(getActiveCompanyId() || '').trim();
  return companyId || undefined;
}
