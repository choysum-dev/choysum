// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Model, Field, Compute, SqlCompute } from '@/core/service';
import type { QueryCondition } from '@/core/service/api/query';
import { newAuthError, wrapAuthError, AuthErrCode, GrpcCode } from '../error';
import { _t, _lt } from '../i18n';
import User from './user/user';
import Token from './token';

const SESSION_STATUSES = new Set(['active', 'expired', 'revoked']);

/** Reject Status values outside the selection allowlist when the key is present. */
function assertSessionStatus(values: Record<string, unknown> | null | undefined): void {
  if (!values || !Object.prototype.hasOwnProperty.call(values, 'Status')) return;
  const raw = String(values.Status ?? '').trim();
  if (!SESSION_STATUSES.has(raw)) {
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('Session status must be active, expired, or revoked', { scope: 'service/models/session' }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }
  values.Status = raw;
}

/**
 * Session tracks one authenticated browser or device session for a user.
 */
@Model('Session')
export default class Session extends BaseModel {
  /**
   * Chrome title: translated Session prefix · record id. Username, status, and IP stay on the form.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'auth.model.Session.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<Session>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!(
      ' · ',
      _t('Session', { scope: 'service/models/session' }),
      this.$sql.field('Id'),
    );
  }

  /**
   * User that owns the session.
   */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => User, onDelete: 'CASCADE' },
    string: _lt('User', { scope: 'auth.model.Session.fields' }),
  })
  UserId: User;

  /**
   * Access token identifier bound to the session. This is the token JTI, not a bearer secret.
   */
  @Field({
    type: 'varchar',
    size: 36,
    index: true,
    copy: false,
    string: _lt('Access Token ID', { scope: 'auth.model.Session.fields' }),
    help: _lt('Token JTI identifier, not the bearer secret.', {
      scope: 'auth.model.Session.fields',
    }),
  })
  AccessTokenId: string;

  /**
   * Access token row whose Token ID equals AccessTokenId.
   * Resolved on read; AccessTokenId stays the stored JTI.
   */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Token },
    copy: false,
    readonly: true,
    string: _lt('Access Token', { scope: 'auth.model.Session.fields' }),
    help: _lt('Token row whose Token ID equals the session access-token JTI.', {
      scope: 'auth.model.Session.fields',
    }),
  })
  readonly AccessTokenRecordId?: Token;

  @Compute<Session>('AccessTokenRecordId', { deps: ['AccessTokenId'], store: false })
  async computeAccessTokenRecordId() {
    const jti = String(this.AccessTokenId ?? '').trim();
    if (!jti) return null;
    try {
      const rows = await Token.Search(['TokenId', '=', jti] as any, {
        fields: ['Id', 'DisplayName', 'TokenId', 'TokenType', 'Revoked', 'UserId'],
        limit: 1,
      } as any);
      return rows[0] ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Client device fingerprint captured at login (user agent, screen, timezone, …).
   */
  @Field({
    type: 'jsonobject',
    string: _lt('Device Info', { scope: 'auth.model.Session.fields' }),
    help: _lt('Client device fingerprint captured at login.', {
      scope: 'auth.model.Session.fields',
    }),
  })
  DeviceInfo: Record<string, unknown>;

  /**
   * Client IP address recorded for the session.
   */
  @Field({
    type: 'varchar',
    size: 45,
    string: _lt('IP Address', { scope: 'auth.model.Session.fields' }),
  })
  IpAddress: string;

  /**
   * Session expiration timestamp.
   */
  @Field({
    type: 'datetime',
    notNull: true,
    index: true,
    copy: false,
    string: _lt('Expires At', { scope: 'auth.model.Session.fields' }),
  })
  ExpiresAt: Date;

  /**
   * Last observed activity time for the session.
   */
  @Field({
    type: 'datetime',
    index: true,
    copy: false,
    string: _lt('Last Activity', { scope: 'auth.model.Session.fields' }),
  })
  LastActivityAt: Date;

  /**
   * Session lifecycle state: active, expired, or revoked.
   */
  @Field({
    type: 'selection',
    selection: [
      { value: 'active', label: _lt('Active', { scope: 'auth.model.Session.fields' }) },
      { value: 'expired', label: _lt('Expired', { scope: 'auth.model.Session.fields' }) },
      { value: 'revoked', label: _lt('Revoked', { scope: 'auth.model.Session.fields' }) },
    ],
    size: 20,
    default: () => 'active',
    index: true,
    copy: false,
    string: _lt('Status', { scope: 'auth.model.Session.fields' }),
    help: _lt('Active, expired, or revoked. Other values are rejected.', {
      scope: 'auth.model.Session.fields',
    }),
  })
  Status: 'active' | 'expired' | 'revoked';

  /**
   * Arbitrary session metadata captured by the auth flow.
   */
  @Field({
    type: 'jsonobject',
    copy: false,
    string: _lt('Metadata', { scope: 'auth.model.Session.fields' }),
  })
  Metadata: Record<string, unknown>;

  static async Create(value: any, returnFields?: any): Promise<any> {
    assertSessionStatus(value);
    return await super.Create(value, returnFields);
  }

  static async CreateMany(values: any[], returnFields?: any): Promise<any> {
    for (const row of values || []) assertSessionStatus(row);
    return await super.CreateMany(values, returnFields);
  }

  static async Update(condition: any, values: any, returnFields?: any, options?: any): Promise<any> {
    assertSessionStatus(values);
    return await super.Update(condition, values, returnFields, options);
  }

  static async UpdateById(id: string, values: any, returnFields?: any, options?: any): Promise<any> {
    assertSessionStatus(values);
    return await super.UpdateById(id, values, returnFields, options);
  }

  /**
   * Revoke one session by Id (internal; not a discovered RPC verb).
   */
  static async revokeSession(sessionId: string): Promise<boolean> {
    try {
      await this.UpdateById(sessionId, {
        Status: 'revoked',
        LastActivityAt: new Date(),
      });
      return true;
    } catch (error) {
      throw wrapAuthError(error, {
        code: AuthErrCode.SESSION_REVOCATION_FAILED,
        message: _t('Failed to revoke session', { scope: 'service/models/session' }),
      }).withMetadata({ sessionId });
    }
  }

  /**
   * Revoke all active sessions for a user, optionally keeping one session alive (internal).
   */
  static async revokeAllForUser(userId: string, exceptSessionId?: string): Promise<number> {
    try {
      const andParts: QueryCondition<Session>[] = [
        ['UserId', '=', userId],
        ['Status', '=', 'active'],
      ];

      if (exceptSessionId) {
        andParts.push(['Id', '!=', exceptSessionId]);
      }

      const condition: QueryCondition<Session> = { And: andParts };

      const result = await this.Update(condition, {
        Status: 'revoked',
        LastActivityAt: new Date(),
      });
      return result.length;
    } catch (error) {
      throw wrapAuthError(error, {
        code: AuthErrCode.SESSION_REVOCATION_FAILED,
        message: _t('Failed to revoke user sessions', { scope: 'service/models/session' }),
      }).withMetadata({
        userId,
        exceptSessionId: exceptSessionId || '',
      });
    }
  }
}
