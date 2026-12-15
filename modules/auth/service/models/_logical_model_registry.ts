// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Auth-side helpers for LogicalModel ACL scope.
 *
 * Short-name eligibility comes from core platform-inject bases via
 * {@link registerLogicalModelName} (not an auth constant list).
 */

// Ensure platform store bases have self-registered before write validation.
import '@/core/service/orm/model/app_setting_base_model';
import '@/core/service/orm/model/field_default_base_model';
import '@/core/service/orm/model/translation_term_base_model';
import '@/core/service/orm/model/property_definition_base_model';
import {
  isRegisteredLogicalModelName,
  listLogicalModelNames,
  listLogicalModelSelection,
} from '@/core/service/orm/model/logical_model_registry';
import { newAuthError, AuthErrCode, GrpcCode } from '../error';
import { _t } from '../i18n';

export { isRegisteredLogicalModelName, listLogicalModelNames, listLogicalModelSelection };

function validationFailed(message: string): never {
  throw newAuthError({
    code: AuthErrCode.VALIDATION_FAILED,
    message: _t(message, { scope: 'service/models' }),
  }).withGrpcCode(GrpcCode.InvalidArgument);
}

/**
 * Assert a logical model short name for write validation.
 * Empty → null. Non-empty unregistered → throws VALIDATION_FAILED.
 */
export function assertLogicalModelName(raw: unknown): string | null {
  if (raw == null) return null;
  const n = String(raw).trim();
  if (!n) return null;
  if (!isRegisteredLogicalModelName(n)) {
    validationFailed(`invalid LogicalModelName: ${n} is not a registered logical model`);
  }
  return n;
}

/**
 * Canonicalize one RPC short name: trim, drop empties, PascalCase first letter.
 * Comparison at eval time is case-insensitive (toLowerCase).
 */
export function canonicalizeLogicalMethodName(raw: unknown): string {
  const t = String(raw ?? '').trim();
  if (!t) return '';
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/**
 * Assert LogicalMethods JSON payload to string[] | null.
 * null / [] / missing → null (meaning "all methods" at eval time).
 */
export function assertLogicalMethods(raw: unknown): string[] | null {
  if (raw == null) return null;
  let arr: unknown[] | null = null;
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) return null;
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) arr = parsed;
      else validationFailed('invalid LogicalMethods: must be a JSON string array');
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err) throw err;
      validationFailed('invalid LogicalMethods: must be a JSON string array');
    }
  } else {
    validationFailed('invalid LogicalMethods: must be a string array');
  }

  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of arr!) {
    if (typeof item !== 'string') {
      validationFailed('invalid LogicalMethods: each entry must be a string');
    }
    const name = canonicalizeLogicalMethodName(item);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out.length === 0 ? null : out;
}

/**
 * Whether a LogicalMethods whitelist (null/empty = all) covers `methodName`.
 * Malformed payloads throw; callers that must not abort evaluation should catch.
 */
export function logicalMethodsAllow(methods: unknown, methodName: string): boolean {
  const want = String(methodName || '')
    .trim()
    .toLowerCase();
  if (!want) return false;
  const list = assertLogicalMethods(methods);
  if (list == null) return true;
  return list.some(m => m.toLowerCase() === want);
}
