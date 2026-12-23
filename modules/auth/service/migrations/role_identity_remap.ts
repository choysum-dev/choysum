// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Migration } from '@/core/service/api/model';
import { remapLegacyAuthRoleIdentity } from '../hook/role_identity_remap';

/** Must match modules/auth/package.json version for upgrade selection. */
export const ROLE_IDENTITY_REMAP_MIGRATION_VERSION = '0.0.0-20261223191000';

export class AuthRoleIdentityRemapMigration {
  @Migration({
    version: ROLE_IDENTITY_REMAP_MIGRATION_VERSION,
    phase: 'pre',
    order: 0,
    name: 'role_identity_remap',
  })
  static async remapLegacyAuthRoleIdentity(): Promise<void> {
    await remapLegacyAuthRoleIdentity();
  }
}
