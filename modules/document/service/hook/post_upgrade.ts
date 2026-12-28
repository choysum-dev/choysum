// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { HookPostUpgrade } from '@/core/service/api/model';
import { backfillFolderParentPaths } from '../models/folder';

export class DocumentFolderParentPathHooks {
  @HookPostUpgrade()
  static async backfillFolderParentPath(): Promise<void> {
    await backfillFolderParentPaths();
  }
}
