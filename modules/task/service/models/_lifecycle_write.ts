// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getCurrentReq } from '@/core/service/api/context';

const TRUST_JOB_LIFECYCLE_WRITE_KEY = '__taskTrustJobLifecycleWriteDepth';
const TRUST_TRANSFER_WRITE_KEY = '__taskTrustTransferWriteDepth';
let unboundJobDepth = 0;
let unboundTransferDepth = 0;

function requestBag(): Record<string, unknown> | undefined {
  return getCurrentReq() as Record<string, unknown> | undefined;
}

/** True while CancelJob or another lifecycle verb is writing worker-owned job columns. */
export function isTrustedJobLifecycleWrite(): boolean {
  const req = requestBag();
  if (!req) return unboundJobDepth > 0;
  const depth = req[TRUST_JOB_LIFECYCLE_WRITE_KEY];
  return typeof depth === 'number' && depth > 0;
}

/** Allows job lifecycle columns for the duration of `fn`. */
export async function withTrustedJobLifecycleWrite<R>(fn: () => Promise<R>): Promise<R> {
  const req = requestBag();
  if (!req) {
    unboundJobDepth += 1;
    try {
      return await fn();
    } finally {
      unboundJobDepth -= 1;
    }
  }
  req[TRUST_JOB_LIFECYCLE_WRITE_KEY] =
    (typeof req[TRUST_JOB_LIFECYCLE_WRITE_KEY] === 'number' ? req[TRUST_JOB_LIFECYCLE_WRITE_KEY] : 0) + 1;
  try {
    return await fn();
  } finally {
    const depth = typeof req[TRUST_JOB_LIFECYCLE_WRITE_KEY] === 'number' ? req[TRUST_JOB_LIFECYCLE_WRITE_KEY] : 1;
    const remaining = depth - 1;
    if (remaining <= 0) delete req[TRUST_JOB_LIFECYCLE_WRITE_KEY];
    else req[TRUST_JOB_LIFECYCLE_WRITE_KEY] = remaining;
  }
}

/** True while EnqueueRecord* / FinalizeReport is writing transfer ledger columns. */
export function isTrustedTransferWrite(): boolean {
  const req = requestBag();
  if (!req) return unboundTransferDepth > 0;
  const depth = req[TRUST_TRANSFER_WRITE_KEY];
  return typeof depth === 'number' && depth > 0;
}

/** Allows transfer ledger columns for the duration of `fn`. */
export async function withTrustedTransferWrite<R>(fn: () => Promise<R>): Promise<R> {
  const req = requestBag();
  if (!req) {
    unboundTransferDepth += 1;
    try {
      return await fn();
    } finally {
      unboundTransferDepth -= 1;
    }
  }
  req[TRUST_TRANSFER_WRITE_KEY] =
    (typeof req[TRUST_TRANSFER_WRITE_KEY] === 'number' ? req[TRUST_TRANSFER_WRITE_KEY] : 0) + 1;
  try {
    return await fn();
  } finally {
    const depth = typeof req[TRUST_TRANSFER_WRITE_KEY] === 'number' ? req[TRUST_TRANSFER_WRITE_KEY] : 1;
    const remaining = depth - 1;
    if (remaining <= 0) delete req[TRUST_TRANSFER_WRITE_KEY];
    else req[TRUST_TRANSFER_WRITE_KEY] = remaining;
  }
}
