// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { HookPostUpgrade } from '@/core/service/api/model';
import { purgeObsoleteTerminologyEditorRole } from './terminology_grant_cleanup';

export class AuthTerminologyEditorCleanupHooks {
  @HookPostUpgrade()
  static async cleanupObsoleteTerminologyEditorRole(): Promise<void> {
    await purgeObsoleteTerminologyEditorRole();
  }
}
