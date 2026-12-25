// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext, getContextClientTimezone } from '@/core/service/api/context';
import { createServiceByModel } from '@/core/service/rpc';
import { isIanaTimezone } from '@/core/service/utils/datetime';
import { resolveChoysum } from '@/core/service/runtime/choysum_runtime';
import { newAuthError, AuthErrCode, GrpcCode } from '../../error';
import { _t } from '../../i18n';
import type Company from '@/base/service/models/company';
import Role from '../role';
import Session, { withTrustedSessionIpWrite } from '../session';
import Token from '../token';
import UserRole from '../user_role';
import { hashInstallPassword, hashPassword, verifyPassword, withPermissionGraphBypass } from './_authz_shared';
import { isInstallModeContext } from '@/core/service/api/authz';
import type User from './user';
import {
  DEFAULT_PASSWORD_MIN_LENGTH,
  DEFAULT_USERNAME_MIN_LENGTH,
  isPersistBrowserTimezoneEnabled,
} from './_auth_app_settings';
import { lookupTechnicalUser, SYSTEM_USER_USERNAME } from './_system_user';

const CompanyService = createServiceByModel<typeof Company>('base.Company');

/**
 * When User.Timezone is empty, return a valid baggage client IANA to persist.
 * Never returns a value when the user already has a timezone or clientTz is missing/invalid.
 */
export function resolveTimezoneToPersist(
  userTimezone: string | null | undefined,
  clientTimezone: string | null | undefined
): string | undefined {
  if (String(userTimezone || '').trim()) {
    return undefined;
  }
  const candidate = String(clientTimezone || '').trim();
  if (!candidate || !isIanaTimezone(candidate)) {
    return undefined;
  }
  return candidate;
}

/**
 * Persist browser/client IANA onto User when Timezone is empty (Login/Register).
 * Honors auth.AppSetting persist_browser_timezone; empty user timezone + valid clientTz → write once.
 * Returns the user (possibly reloaded) so token metadata sees the new value.
 */
export async function persistBrowserTimezoneIfEmpty<T extends { Id: string; Timezone?: string | null }>(
  user: T,
  deps: {
    updateTimezone: (userId: string, timezone: string) => Promise<void>;
    reloadUser?: (userId: string) => Promise<T>;
    clientTimezone?: string | null;
  }
): Promise<T> {
  if (!(await isPersistBrowserTimezoneEnabled())) {
    return user;
  }
  const clientTz = deps.clientTimezone !== undefined ? deps.clientTimezone : getContextClientTimezone();
  const next = resolveTimezoneToPersist(user.Timezone, clientTz);
  if (!next) {
    return user;
  }
  const userId = String(user.Id || '').trim();
  if (!userId) {
    return user;
  }

  await withPermissionGraphBypass(async () => {
    await deps.updateTimezone(userId, next);
  });
  if (deps.reloadUser) {
    return await deps.reloadUser(userId);
  }
  user.Timezone = next;
  return user;
}

/**
 * Validate registration input and return a hashed password ready for persistence.
 */
export function validateAndHashRegistrationInput(
  userData: { Username?: string },
  password: string,
  opts?: { usernameMinLength?: number; passwordMinLength?: number }
): string {
  if (!userData?.Username || !password) {
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('Username and password are required', { scope: 'service/models/user/_lifecycle_auth' }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }
  const usernameMin =
    Number.isInteger(opts?.usernameMinLength) && (opts?.usernameMinLength as number) > 0
      ? (opts?.usernameMinLength as number)
      : DEFAULT_USERNAME_MIN_LENGTH;
  if (String(userData.Username).trim().length < usernameMin) {
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('Username must be at least %s characters', { scope: 'service/models/user/_lifecycle_auth' }, usernameMin),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }
  if (!password.startsWith('$CH$')) {
    const passwordMin =
      Number.isInteger(opts?.passwordMinLength) && (opts?.passwordMinLength as number) > 0
        ? (opts?.passwordMinLength as number)
        : DEFAULT_PASSWORD_MIN_LENGTH;
    if (password.length < passwordMin) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Password must be at least %s characters', { scope: 'service/models/user/_lifecycle_auth' }, passwordMin),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
  }
  return hashPassword(password);
}

/**
 * Normalize install/initdata User Create values: plain Password → PasswordHash (web $CH$ contract).
 * Outside install_mode, Password is left alone so unknown-field rejection can surface if enabled.
 */
export function normalizeInstallUserCreateValues<T extends Record<string, unknown>>(value: T | null | undefined): T {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return value as T;
  }
  if (!isInstallModeContext()) {
    return value;
  }
  const password = value.Password;
  if (typeof password !== 'string' || password.length === 0) {
    return value;
  }
  if (typeof value.PasswordHash === 'string' && value.PasswordHash.length > 0) {
    const next = { ...value };
    delete next.Password;
    return next;
  }
  const username = String(value.Username || '').trim();
  if (!username) {
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('Username and password are required', { scope: 'service/models/user/_lifecycle_auth' }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }
  const next = { ...value, PasswordHash: hashInstallPassword(password, username) };
  delete next.Password;
  return next;
}

/**
 * Enforce registration uniqueness for Username and optional Email.
 */
export async function ensureRegistrationIdentityUnique(
  userData: { Username?: string; Email?: string } | null | undefined,
  deps: {
    searchByUsername: (username: string) => Promise<unknown[]>;
    searchByEmail: (email: string) => Promise<unknown[]>;
  }
): Promise<void> {
  const username = String(userData?.Username || '').trim();
  if (!username) {
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('Username is required', { scope: 'service/models/user/_lifecycle_auth' }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }
  const existing = await deps.searchByUsername(username);
  if (existing.length > 0) {
    throw newAuthError({
      code: AuthErrCode.USERNAME_TAKEN,
      message: _t('Username is already in use', { scope: 'service/models/user/_lifecycle_auth' }),
    })
      .withGrpcCode(GrpcCode.AlreadyExists)
      .withMetadata({ username: String(userData?.Username || '') });
  }

  const email = String(userData?.Email ?? '').trim();
  if (email) {
    const emailExists = await deps.searchByEmail(email);
    if (emailExists.length > 0) {
      throw newAuthError({
        code: AuthErrCode.EMAIL_TAKEN,
        message: _t('Email is already registered', { scope: 'service/models/user/_lifecycle_auth' }),
      })
        .withGrpcCode(GrpcCode.AlreadyExists)
        .withMetadata({ email });
    }
  }
}

/**
 * Validate a created user id and raise an internal registration error when missing.
 */
export function ensureCreatedUserIdOrThrow(createdUserId: unknown): string {
  const userId = String(createdUserId || '').trim();
  if (!userId) {
    throw newAuthError({
      code: AuthErrCode.USER_CREATION_FAILED,
      message: _t('User registration failed: missing user id', { scope: 'service/models/user/_lifecycle_auth' }),
    }).withGrpcCode(GrpcCode.Internal);
  }
  return userId;
}

/**
 * Provision the baseline company/role graph for a newly registered user.
 */
export async function provisionRegisteredUserBaseline(
  userId: string,
  deps: {
    updateUserCompanyContext: (values: {
      CompanyId: string;
      ActiveCompanyId: string;
      EnabledCompanyIds: string[];
    }) => Promise<void>;
  }
): Promise<void> {
  await withPermissionGraphBypass(async () => {
    const main = await CompanyService.Search(['Code', '=', 'MAIN'], { fields: ['Id'], limit: 1 });
    const mainCompanyId = String(main?.[0]?.Id || '').trim();
    if (!mainCompanyId) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Registration failed: Main Company (Code=MAIN) was not found', { scope: 'service/models/user/_lifecycle_auth' }),
      }).withGrpcCode(GrpcCode.FailedPrecondition);
    }

    await withContext({ activeCompanyId: mainCompanyId, enabledCompanyIds: [mainCompanyId] }, async () => {
      await deps.updateUserCompanyContext({
        CompanyId: mainCompanyId,
        ActiveCompanyId: mainCompanyId,
        EnabledCompanyIds: [mainCompanyId],
      });

      const baseRole = await Role.Search(['Code', '=', 'auth.user'], {
        fields: ['Id'],
        limit: 1,
      });
      const baseUserRoleId = String(baseRole?.[0]?.Id || '').trim();
      if (!baseUserRoleId) {
        throw newAuthError({
          code: AuthErrCode.ROLE_NOT_FOUND,
          message: _t('Registration failed: auth.user role is not initialized; load auth bootstrap data first', {
            scope: 'service/models/user/_lifecycle_auth',
          }),
        })
          .withGrpcCode(GrpcCode.FailedPrecondition)
          .withMetadata({ roleCode: 'auth.user', externalId: 'auth.role_user' });
      }

      const existingUserRole = await UserRole.Search(
        {
          And: [
            ['UserId', '=', userId],
            ['RoleId', '=', baseUserRoleId],
            ['GrantCompanyId', '=', mainCompanyId],
          ],
        },
        { fields: ['Id'], limit: 1 }
      );

      if (!existingUserRole || existingUserRole.length === 0) {
        await UserRole.Create(
          {
            UserId: { Id: userId },
            RoleId: { Id: baseUserRoleId },
            GrantCompanyId: mainCompanyId,
            GrantAllCompanies: false,
          },
          ['Id']
        );
      }
    });
  });
}

/**
 * Validate login candidate and enforce password/account checks.
 */
export async function validateLoginCandidateOrThrow(user: User | undefined, usernameOrEmail: string, password: string): Promise<User> {
  if (!user) {
    throw newAuthError({
      code: AuthErrCode.USER_NOT_FOUND,
      message: _t('User not found or password is incorrect', { scope: 'service/models/user/_lifecycle_auth' }),
    }).withGrpcCode(GrpcCode.NotFound);
  }

  if (!verifyPassword(password, user.PasswordHash)) {
    throw newAuthError({
      code: AuthErrCode.INVALID_PASSWORD,
      message: _t('User not found or password is incorrect', { scope: 'service/models/user/_lifecycle_auth' }),
    })
      .withGrpcCode(GrpcCode.Unauthenticated)
      .withMetadata({ username: usernameOrEmail });
  }

  const technical = await lookupTechnicalUser();
  const userId = String(user.Id || '').trim();
  const username = String(user.Username || '').trim();
  const isTechnical = technical.resolved
    ? !!userId && technical.id === userId
    : username === SYSTEM_USER_USERNAME;
  if (!user.IsActive || isTechnical) {
    throw newAuthError({
      code: AuthErrCode.ACCOUNT_DISABLED,
      message: _t('Account is disabled', { scope: 'service/models/user/_lifecycle_auth' }),
    })
      .withGrpcCode(GrpcCode.PermissionDenied)
      .withMetadata({ userId: user.Id, username: user.Username });
  }

  return user;
}

/**
 * Issue a login token pair using the freshest metadata and persist session when needed.
 */
export async function issueLoginTokensAndSession(
  user: User,
  deps: {
    extractUserMetadata: (user: User) => Promise<TokenMetadata>;
    updateLastLogin: (userId: string, timestamp: Date) => Promise<void>;
  },
  opts: {
    ipAddress?: string;
    deviceInfo?: Record<string, unknown>;
    rememberMe?: boolean;
  } = {}
): Promise<TokenPair> {
  const metadata = await deps.extractUserMetadata(user);
  const tokens = await Token.createTokenPair(user.Id, metadata);
  if (!tokens || !tokens.accessToken) {
    throw new Error('Token creation failed: missing access token');
  }

  await deps.updateLastLogin(user.Id, new Date());

  if (opts.ipAddress || opts.deviceInfo) {
    const auth = resolveChoysum()?.auth;
    if (!auth) {
      throw new Error('Choysum auth subsystem is not initialized');
    }
    const accessIdentity = auth.validateToken(tokens.accessToken, 'access', false);
    const tokenId = String(accessIdentity?.tokenId || '').trim();
    if (!tokenId) {
      throw new Error('Failed to validate issued access token');
    }
    await withTrustedSessionIpWrite(async () => {
      await Session.Create({
        UserId: { Id: user.Id },
        AccessTokenId: tokenId,
        DeviceInfo: opts.deviceInfo || {},
        IpAddress: opts.ipAddress || '',
        ExpiresAt: new Date(tokens.refreshExpiresAt),
        LastActivityAt: new Date(),
        Status: 'active',
        Metadata: {
          rememberMe: !!opts.rememberMe,
          createdAt: Date.now(),
        },
      } as any);
    });
    const sessions = await Session.Search(['AccessTokenId', '=', tokenId] as any, { fields: ['Id'], limit: 1 } as any);
    const sessionId = String((sessions?.[0] as { Id?: string } | undefined)?.Id || '').trim();
    if (sessionId) {
      await stampSessionIdOnTokenPair(tokens, sessionId);
    }
  }

  return tokens;
}

async function stampSessionIdOnTokenPair(tokens: TokenPair, sessionId: string): Promise<void> {
  const auth = resolveChoysum()?.auth;
  if (!auth || !sessionId) return;
  const ids: string[] = [];
  try {
    const access = auth.validateToken(tokens.accessToken, 'access', false);
    const accessId = String(access?.tokenId || '').trim();
    if (accessId) ids.push(accessId);
  } catch {
    // Token rows may still be stamped from the refresh JTI.
  }
  try {
    const refresh = auth.validateToken(tokens.refreshToken, 'refresh', false);
    const refreshId = String(refresh?.tokenId || '').trim();
    if (refreshId) ids.push(refreshId);
  } catch {
    // Access-token stamp is enough for logout lookup.
  }
  for (const tokenId of ids) {
    const rows = await Token.Search(['TokenId', '=', tokenId] as any, {
      fields: ['Id', 'Metadata'],
      limit: 1,
    } as any);
    const row = rows?.[0] as { Id?: string; Metadata?: Record<string, unknown> } | undefined;
    const id = String(row?.Id || '').trim();
    if (!id) continue;
    const metadata = row?.Metadata && typeof row.Metadata === 'object' ? { ...row.Metadata } : {};
    metadata.sessionId = sessionId;
    await Token.UpdateById(id, { Metadata: metadata } as any);
  }
}

async function sessionIdFromTokenIdentity(identity: { tokenId?: string; metadata?: { sessionId?: string } } | null | undefined): Promise<string> {
  const fromMeta = String(identity?.metadata?.sessionId || '').trim();
  if (fromMeta) return fromMeta;
  const tokenId = String(identity?.tokenId || '').trim();
  if (!tokenId) return '';
  const rows = await Token.Search(['TokenId', '=', tokenId] as any, {
    fields: ['Id', 'Metadata'],
    limit: 1,
  } as any);
  const metadata = (rows?.[0] as { Metadata?: Record<string, unknown> } | undefined)?.Metadata;
  return String(metadata?.sessionId || '').trim();
}

/**
 * Refresh token pair using latest user metadata from storage.
 */
export async function refreshTokensWithLatestMetadata(
  refreshToken: string,
  deps: {
    browseUser: (userId: string) => Promise<User | null | undefined>;
    extractUserMetadata: (user: User) => Promise<TokenMetadata>;
  }
): Promise<TokenPair> {
  const identity = await Token.validateToken(refreshToken, 'refresh');
  const userId = String(identity?.userId || '').trim();
  if (!userId) {
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('Invalid token payload: missing user id', { scope: 'service/models/user/_lifecycle_auth' }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }

  const user = await deps.browseUser(userId);
  if (!user) {
    throw newAuthError({
      code: AuthErrCode.USER_NOT_FOUND,
      message: _t('User not found', { scope: 'service/models/user/_lifecycle_auth' }),
    }).withGrpcCode(GrpcCode.NotFound);
  }
  if (!user.IsActive) {
    throw newAuthError({
      code: AuthErrCode.ACCOUNT_DISABLED,
      message: _t('Account is disabled', { scope: 'service/models/user/_lifecycle_auth' }),
    })
      .withGrpcCode(GrpcCode.PermissionDenied)
      .withMetadata({ userId: user.Id, username: user.Username });
  }
  const metadata = await deps.extractUserMetadata(user);
  const sessionId = await sessionIdFromTokenIdentity(identity);
  if (sessionId) {
    (metadata as TokenMetadata & { sessionId?: string }).sessionId = sessionId;
  }

  const tokens = await Token.refreshTokens(refreshToken, metadata);
  if (sessionId) {
    await Session.UpdateById(sessionId, {
      LastActivityAt: new Date(),
      ExpiresAt: new Date(tokens.refreshExpiresAt),
    } as any);
    await stampSessionIdOnTokenPair(tokens, sessionId);
  }
  return tokens;
}

/**
 * Revoke token/session artifacts for one-device or all-device logout.
 */
export async function revokeLogoutArtifacts(token: string, allDevices: boolean): Promise<void> {
  const identity = await Token.validateToken(token, 'access');
  const userId = String(identity?.userId || '').trim();
  if (!userId) {
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('Invalid token payload: missing user id', { scope: 'service/models/user/_lifecycle_auth' }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }

  if (allDevices) {
    await Token.revokeAllUserTokens(userId, undefined, 'User initiated logout on all devices');
    await Session.revokeAllForUser(userId);
    return;
  }

  await Token.revokeToken(token, 'User initiated logout');

  try {
    const sessionId = await sessionIdFromTokenIdentity(identity);
    if (sessionId) {
      await Session.revokeSession(sessionId);
      return;
    }
    const tokenId = String(identity?.tokenId || '').trim();
    const sessions = tokenId ? await Session.Search(['AccessTokenId', '=', tokenId]) : [];
    if (sessions.length > 0) {
      await Session.revokeSession(sessions[0].Id);
    }
  } catch {
    // Ignore lookup failures because a session record may not exist.
  }
}
