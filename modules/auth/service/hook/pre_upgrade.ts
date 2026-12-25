// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { HookPreUpgrade } from '@/core/service/api/model';
import { remapLegacyAuthRoleIdentity } from './role_identity_remap';

export class AuthRoleIdentityRemapHooks {
  @HookPreUpgrade()
  static async remapLegacyAuthRoleIdentity(): Promise<void> {
    await remapLegacyAuthRoleIdentity();
  }
}
