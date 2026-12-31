// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { raiseDomainError } from '@/core/service/error';
import { createTranslate } from '@/core/service/i18n';
import type { SequenceCleanExpiredIdempotencyResult } from './sequence';

const { _t } = createTranslate('base');

/** Delete issued-number ledger rows whose ExpiresAt is before nowISO (or now). */
export async function cleanupSequenceIdempotency(nowISO?: string): Promise<SequenceCleanExpiredIdempotencyResult> {
  const { default: SequenceIdempotency } = await import('./sequence_idempotency');
  const raw = String(nowISO ?? '').trim();
  let cutoff: Date;
  if (!raw) {
    cutoff = new Date();
  } else {
    cutoff = new Date(raw);
    if (Number.isNaN(cutoff.getTime())) {
      raiseDomainError('base', 'InvalidArgument', _t('nowISO is invalid', { scope: 'service/models/_sequence_cleanup' }));
    }
  }
  const deleted = await SequenceIdempotency.Delete(['ExpiresAt', '<', cutoff]);
  return { Deleted: Number(deleted) || 0 };
}
