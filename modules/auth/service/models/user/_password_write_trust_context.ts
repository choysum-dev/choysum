// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getCurrentReq } from '@/core/service/runtime/context/request';

const TRUST_PASSWORD_WRITE_DEPTH_KEY = '__userTrustPasswordWriteDepth';
const TRUSTED_CREATE_HASH_KEY = '__userTrustedPasswordHashForCreate';

function requestBag(): Record<string, unknown> | undefined {
  return getCurrentReq() as Record<string, unknown> | undefined;
}

/** Server-only: allow Password/PasswordHash on Update for nested lifecycle/setup paths. */
export function isServerTrustedPasswordWrite(): boolean {
  const depth = requestBag()?.[TRUST_PASSWORD_WRITE_DEPTH_KEY];
  return typeof depth === 'number' && depth > 0;
}

export async function withTrustPasswordWrite<R>(fn: () => Promise<R>): Promise<R> {
  const req = requestBag();
  if (!req) return await fn();
  const depthKey = TRUST_PASSWORD_WRITE_DEPTH_KEY;
  req[depthKey] = (typeof req[depthKey] === 'number' ? req[depthKey] : 0) + 1;
  try {
    return await fn();
  } finally {
    const depth = typeof req[depthKey] === 'number' ? req[depthKey] : 1;
    const remaining = depth - 1;
    if (remaining <= 0) delete req[depthKey];
    else req[depthKey] = remaining;
  }
}

/** Server-only: supply Register/lifecycle PasswordHash without an RPC argument. */
export function readTrustedPasswordHashForCreate(): string {
  const raw = requestBag()?.[TRUSTED_CREATE_HASH_KEY];
  return typeof raw === 'string' ? raw.trim() : '';
}

export async function withTrustedPasswordHashForCreate<R>(
  passwordHash: string,
  fn: () => Promise<R>,
): Promise<R> {
  const req = requestBag();
  if (!req) return await fn();
  const prev = Object.prototype.hasOwnProperty.call(req, TRUSTED_CREATE_HASH_KEY)
    ? req[TRUSTED_CREATE_HASH_KEY]
    : undefined;
  const hadOwn = Object.prototype.hasOwnProperty.call(req, TRUSTED_CREATE_HASH_KEY);
  req[TRUSTED_CREATE_HASH_KEY] = passwordHash;
  try {
    return await fn();
  } finally {
    if (hadOwn) req[TRUSTED_CREATE_HASH_KEY] = prev;
    else delete req[TRUSTED_CREATE_HASH_KEY];
  }
}