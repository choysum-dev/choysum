// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { HookPostUpgrade } from '@/core/service/api/model';
import { purgeObsoleteTerminologyEditorRole } from './terminology_grant_cleanup';
import { purgeSeedAdminMainCompanyGrant } from './admin_grant_cleanup';
import { dropLeftoverUserIsSystemColumn } from './user_is_system_cleanup';

export class AuthTerminologyEditorCleanupHooks {
  @HookPostUpgrade()
  static async cleanupObsoleteTerminologyEditorRole(): Promise<void> {
    await purgeObsoleteTerminologyEditorRole();
  }
}

export class AuthSeedAdminGrantCleanupHooks {
  @HookPostUpgrade()
  static async cleanupSeedAdminMainCompanyGrant(): Promise<void> {
    await purgeSeedAdminMainCompanyGrant();
  }
}

export class AuthUserIsSystemCleanupHooks {
  @HookPostUpgrade()
  static async cleanupLeftoverUserIsSystemColumn(): Promise<void> {
    await dropLeftoverUserIsSystemColumn();
  }
}
