// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { isInstallModeContext } from '@/core/service/api/authz';
import { isServerTrustedPasswordWrite, readTrustedPasswordHashForCreate } from './_password_write_trust_context';
import { newAuthError, AuthErrCode, GrpcCode } from '../../error';
import { _t } from '../../i18n';
import { resolveChoysum } from '@/core/service/runtime/choysum_runtime';
import { hashInstallPassword, hashPassword } from './_authz_shared';
import { DEFAULT_PASSWORD_MIN_LENGTH } from './_auth_app_settings';

const CLIENT_HASH_RE = /^\$CH\$[0-9a-f]{64}$/;

/**
 * Whether inbound PasswordHash may be kept.
 * Only install/seed context trusts a client-supplied hash; field-rule bypass and
 * fieldRuleMode=skip never imply trust. Interactive Create must use Password or
 * an explicit trustedPasswordHash option.
 */
export function shouldTrustInboundPasswordHash(): boolean {
  return isInstallModeContext();
}

/**
 * Build a bcrypt PasswordHash that no client Login transport can match.
 * Uses crypto.generateToken (32 random bytes as hex); never log or return the secret.
 */
export function buildUnusablePasswordHash(): string {
  const crypto = resolveChoysum()?.crypto as { generateToken?: () => string } | undefined;
  if (typeof crypto?.generateToken !== 'function') {
    throw new Error('Choysum crypto.generateToken is not initialized');
  }
  return hashPassword(String(crypto.generateToken()));
}

/**
 * Validate a wire Password ($CH$ client hash or plaintext) for admin set / Create.
 */
export function normalizeWirePassword(
  password: unknown,
  minLength: number = DEFAULT_PASSWORD_MIN_LENGTH
): string {
  const raw = typeof password === 'string' ? password : '';
  if (!raw) {
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('Password is required', { scope: 'service/models/user' }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }
  if (raw.startsWith('$CH$')) {
    if (!CLIENT_HASH_RE.test(raw)) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Password is not a valid client hash', { scope: 'service/models/user' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    return raw;
  }
  const min = Number.isInteger(minLength) && minLength > 0 ? minLength : DEFAULT_PASSWORD_MIN_LENGTH;
  if (raw.length < min) {
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('Password must be at least %s characters', { scope: 'service/models/user' }, min),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }
  return raw;
}

/**
 * Hash a validated wire Password for storage (Login-compatible).
 * Plaintext uses the web $CH$ contract when username is known.
 */
export function hashWirePassword(
  password: string,
  username?: string,
  minLength: number = DEFAULT_PASSWORD_MIN_LENGTH
): string {
  const wire = normalizeWirePassword(password, minLength);
  if (wire.startsWith('$CH$')) {
    return hashPassword(wire);
  }
  const user = String(username || '').trim();
  if (user) {
    return hashInstallPassword(wire, user);
  }
  return hashPassword(wire);
}

export type PreparedUserWriteValues = {
  /** Values safe to pass to ORM Create/Update (Password removed; PasswordHash only when set). */
  values: Record<string, unknown>;
  /** When set, caller must write PasswordHash under field-rule bypass. */
  passwordHashToWrite?: string;
};

/**
 * Prepare User Create values: install normalize, or Password → hash / unusable placeholder.
 */
export type PrepareUserCreateOptions = {
  passwordMinLength?: number;
};

export function prepareUserCreateWriteValues(
  value: Record<string, unknown> | null | undefined,
  options?: PrepareUserCreateOptions,
): PreparedUserWriteValues {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { values: {}, passwordHashToWrite: buildUnusablePasswordHash() };
  }

  if (isInstallModeContext()) {
    // Caller runs normalizeInstallUserCreateValues on these values.
    return { values: { ...value } };
  }

  const next: Record<string, unknown> = { ...value };
  const password = next.Password;
  delete next.Password;
  const inboundHash = typeof next.PasswordHash === 'string' ? next.PasswordHash : '';
  delete next.PasswordHash;

  if (typeof password === 'string' && password.length > 0) {
    const username = String(next.Username || '').trim();
    return {
      values: { ...next, HasUsablePassword: true },
      passwordHashToWrite: hashWirePassword(password, username, options?.passwordMinLength),
    };
  }

  const trustedHash = readTrustedPasswordHashForCreate();
  if (trustedHash.length > 0) {
    return {
      values: { ...next, HasUsablePassword: true },
      passwordHashToWrite: trustedHash,
    };
  }

  if (inboundHash.length > 0 && shouldTrustInboundPasswordHash()) {
    return {
      values: { ...next, HasUsablePassword: true },
      passwordHashToWrite: inboundHash,
    };
  }

  return {
    values: { ...next, HasUsablePassword: false },
    passwordHashToWrite: buildUnusablePasswordHash(),
  };
}

export type PrepareUserUpdateOptions = {
  passwordMinLength?: number;
};

/**
 * Interactive Update must not carry Password or PasswordHash.
 * Install and an explicit internal trust flag may still use those keys.
 */
export function assertUpdatePasswordSideChannelAllowed(
  value: Record<string, unknown> | null | undefined,
  options?: PrepareUserUpdateOptions,
): void {
  const trust = isServerTrustedPasswordWrite() || isInstallModeContext();
  if (trust || !value || typeof value !== 'object' || Array.isArray(value)) return;
  const password = value.Password;
  const hash = value.PasswordHash;
  const hasPassword = typeof password === 'string' && password.length > 0;
  const hasHash = typeof hash === 'string' && hash.length > 0;
  if (!hasPassword && !hasHash) return;
  throw newAuthError({
    code: AuthErrCode.VALIDATION_FAILED,
    message: _t('Use ChangePassword or SetPassword to change a password', { scope: 'service/models/user' }),
  }).withGrpcCode(GrpcCode.InvalidArgument);
}

/**
 * Split Update values into non-password patch + optional PasswordHash write.
 * Outside install/internal, a Password or PasswordHash key is rejected.
 */
export function prepareUserUpdateWriteValues(
  value: Record<string, unknown> | null | undefined,
  usernameHint?: string,
  options?: PrepareUserUpdateOptions,
): PreparedUserWriteValues {
  assertUpdatePasswordSideChannelAllowed(value, options);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { values: {} };
  }

  const trust = isServerTrustedPasswordWrite() || shouldTrustInboundPasswordHash();
  const next: Record<string, unknown> = { ...value };
  const password = next.Password;
  delete next.Password;

  if (!trust) {
    delete next.PasswordHash;
  }

  if (typeof password === 'string' && password.length > 0) {
    const username = String(usernameHint ?? next.Username ?? '').trim();
    return {
      values: { ...next, HasUsablePassword: true },
      passwordHashToWrite: hashWirePassword(password, username || undefined, options?.passwordMinLength),
    };
  }

  // Inbound HasUsablePassword alone must not flip the flag (hide or show the Set-password CTA).
  // Only a password write may set it: Password side-channel above, or a trusted PasswordHash below.
  delete next.HasUsablePassword;
  const trustedHash = typeof next.PasswordHash === 'string' ? next.PasswordHash : '';
  if (trustedHash.length > 0) {
    next.HasUsablePassword = true;
  }

  return { values: next };
}
