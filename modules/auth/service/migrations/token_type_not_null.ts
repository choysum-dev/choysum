// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Migration } from '@/core/service/api/model';

/** Must match modules/auth/package.json version for upgrade selection. */
export const TOKEN_TYPE_NOT_NULL_MIGRATION_VERSION = '0.0.0-20261225111000';

declare const $choysum: {
  schema?: {
    setNotNull?: (table: string, column: string) => void;
  };
};

/**
 * Tighten auth_token.token_type to NOT NULL before schema planning.
 */
export class AuthTokenTypeNotNullMigration {
  @Migration({
    version: TOKEN_TYPE_NOT_NULL_MIGRATION_VERSION,
    phase: 'pre',
    order: 0,
    name: 'token_type_not_null',
  })
  static async tightenTokenTypeNotNull(): Promise<void> {
    const setNotNull = $choysum?.schema?.setNotNull;
    if (typeof setNotNull !== 'function') {
      throw new Error('token_type_not_null requires $choysum.schema.setNotNull during upgrade');
    }
    setNotNull('auth_token', 'token_type');
  }
}
