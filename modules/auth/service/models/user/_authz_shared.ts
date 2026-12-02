// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getIdentity, getReadonlyCtx } from '@/core/service/api/context';
import { resolveChoysum } from '@/core/service/runtime/choysum_runtime';
import {
  uniqStrings,
  normalizeRpcRequireKey,
  rpcServiceWildcard,
  sortStrings,
  maybeRefId as maybeId,
  normalizeScopeRefId,
  normalizeUiResourceId,
  parseJsonStringArray,
} from '@/core/service/utils/normalization';

// Re-export core utilities for backward compat — other auth helpers import these from this module.
export { sortStrings, maybeId, normalizeScopeRefId, normalizeUiResourceId, parseJsonStringArray };

export { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';

type CompanyScopeMeta = {
  activeCompanyId?: unknown;
  enabledCompanyIds?: unknown;
};

/**
 * Read active and enabled company scope from request overrides or identity metadata.
 */
export function getCompanyScopeFromRequestContext(): { activeCompanyId: string; enabledCompanyIds: string[] } {
  const ctx = getReadonlyCtx();
  const identity = getIdentity() as Readonly<{ metadata?: CompanyScopeMeta }>;
  const meta = identity.metadata ?? {};

  const activeCompanyId = String(ctx.activeCompanyId ?? meta.activeCompanyId ?? '').trim();
  const enabledCompanyIds = uniqStrings(ctx.enabledCompanyIds ?? meta.enabledCompanyIds ?? []);

  if (activeCompanyId && !enabledCompanyIds.includes(activeCompanyId)) {
    return { activeCompanyId, enabledCompanyIds: [activeCompanyId, ...enabledCompanyIds] };
  }
  return { activeCompanyId, enabledCompanyIds };
}

/**
 * Evaluate a single RPC require key against allow and deny sets.
 */
export function hasRpcPermission(req: string, allowSet: Set<string>, denySet: Set<string>): boolean {
  const k = normalizeRpcRequireKey(req);
  if (!k) return false;
  const wildcard = rpcServiceWildcard(k);

  if (denySet.has(k)) return false;
  if (wildcard && denySet.has(wildcard)) return false;

  if (allowSet.has(k)) return true;
  if (wildcard && allowSet.has(wildcard)) return true;
  return false;
}

/**
 * Check whether all UI resource requires are satisfied by RPC permissions.
 */
export function isUiResourceAllowed(requires: string[], allowSet: Set<string>, denySet: Set<string>): boolean {
  const reqs = uniqStrings(requires);
  if (reqs.length === 0) return true;

  for (const req of reqs) {
    if (!hasRpcPermission(req, allowSet, denySet)) return false;
  }
  return true;
}

/**
 * Check whether a require key targets the specified model and method.
 */
export function requireMatchesMethod(req: string, modelKey: string, methodLower: string): boolean {
  const k = normalizeRpcRequireKey(req);
  if (!k || !k.startsWith('rpc:/')) return false;
  const body = k.slice('rpc:/'.length);
  const parts = body.split('/');
  if (parts.length !== 2) return false;
  const mk = String(parts[0] || '').trim();
  const mm = String(parts[1] || '')
    .trim()
    .toLowerCase();
  if (!mk || !mm) return false;
  if (
    mk.toLowerCase() !==
    String(modelKey || '')
      .trim()
      .toLowerCase()
  )
    return false;
  return mm === '*' || mm === methodLower;
}

/**
 * Hash a password using the Choysum crypto subsystem.
 */
export function hashPassword(password: string): string {
  if (typeof password !== 'string') {
    throw new TypeError('Password must be a string');
  }
  const prefixMarker = '$CH$';
  const crypto = resolveChoysum()?.crypto;
  if (!crypto) {
    throw new Error('Choysum crypto subsystem is not initialized');
  }
  if (password.startsWith(prefixMarker)) {
    const clientHashed = password.substring(prefixMarker.length);
    return crypto.hashPassword(clientHashed);
  }
  return crypto.hashPassword(password);
}

/**
 * Build the web Login transport prehash: "$CH$" + sha256Hex("<password>:<username>").
 * Must stay aligned with hashPasswordClient / initialsetup.ClientHash.
 */
export function clientTransportPasswordHash(password: string, username: string): string {
  if (typeof password !== 'string' || typeof username !== 'string') {
    throw new TypeError('Password and username must be strings');
  }
  const crypto = resolveChoysum()?.crypto;
  if (!crypto?.sha256Hex) {
    throw new Error('Choysum crypto.sha256Hex is not initialized');
  }
  return `$CH$${crypto.sha256Hex(`${password}:${username}`)}`;
}

/**
 * Hash a plaintext install/seed password the same way Web Login will verify it.
 */
export function hashInstallPassword(password: string, username: string): string {
  return hashPassword(clientTransportPasswordHash(password, username));
}

/**
 * Verify a plaintext or client-hashed password against the stored hash.
 */
export function verifyPassword(password: string, hashedPassword: string): boolean {
  if (typeof password !== 'string' || typeof hashedPassword !== 'string') {
    return false;
  }
  const prefixMarker = '$CH$';
  const crypto = resolveChoysum()?.crypto;
  if (!crypto) {
    throw new Error('Choysum crypto subsystem is not initialized');
  }
  if (password.startsWith(prefixMarker)) {
    password = password.substring(prefixMarker.length);
  }
  return crypto.verifyPassword(password, hashedPassword);
}
