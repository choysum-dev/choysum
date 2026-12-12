// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Migration } from '@/core/service/api/model';
import Notification, { NOTIFICATION_CHANNEL_MODEL, normalizeNotificationSource } from '../models/notification';

/** Must match modules/message/package.json version for upgrade selection. */
export const NOTIFICATION_SOURCE_MIGRATION_VERSION = '0.0.0-20261212230000';

const NOTIFICATION_TABLE = 'message_notification';
const SOURCE_COLUMN = 'source';

declare const $choysum: { schema?: { setNotNull?: (table: string, column: string) => void } };

async function listNotificationSources(): Promise<Array<{ Id: string; Model: string; Source?: string | null }>> {
  const rows: Array<{ Id: string; Model: string; Source?: string | null }> = [];
  const limit = 200;
  let afterId = '';
  for (;;) {
    const page = (await Notification.sudo(
      () =>
        Notification.Search(afterId ? { And: [['Id', '>', afterId]] } : ([] as const), {
          fields: ['Id', 'Model', 'Source'],
          limit,
          orderBy: { field: 'Id', order: 'asc' },
        }),
      { hint: 'message.migration.notificationSource.list' }
    )) as Array<{ Id: string; Model: string; Source?: string | null }>;
    rows.push(...page);
    if (page.length < limit) break;
    const nextId = String(page[page.length - 1]?.Id || '').trim();
    if (!nextId || nextId === afterId) break;
    afterId = nextId;
  }
  return rows;
}

export class MessageNotificationSourceMigration {
  @Migration({
    version: NOTIFICATION_SOURCE_MIGRATION_VERSION,
    phase: 'post',
    order: 0,
    name: 'notification_source_backfill',
  })
  static async backfillSourceAndTightenNotNull(): Promise<void> {
    const rows = await listNotificationSources();
    for (const row of rows) {
      const id = String(row.Id || '').trim();
      if (!id) continue;
      const model = String(row.Model || '').trim();
      const expected =
        model === NOTIFICATION_CHANNEL_MODEL ? 'chat' : normalizeNotificationSource(row.Source);
      const stored = String(row.Source ?? '').trim();
      if (stored === expected) continue;
      await Notification.sudo(
        () =>
          Notification.UpdateById(id, { Source: expected } as never, ['Id', 'Source'] as never),
        { hint: 'message.migration.notificationSource.write' }
      );
    }

    const setNotNull = $choysum?.schema?.setNotNull;
    if (typeof setNotNull !== 'function') {
      throw new Error('notification_source_backfill requires $choysum.schema.setNotNull during upgrade');
    }
    setNotNull(NOTIFICATION_TABLE, SOURCE_COLUMN);
  }
}