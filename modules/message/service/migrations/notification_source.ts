// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext } from '@/core/service/api';
import { Migration } from '@/core/service/api/model';
import Notification, { NOTIFICATION_CHANNEL_MODEL, normalizeNotificationSource } from '../models/notification';

/** Must match modules/message/package.json version for upgrade selection. */
export const NOTIFICATION_SOURCE_MIGRATION_VERSION = '0.0.0-20261212230000';

const NOTIFICATION_TABLE = 'message_notification';
const SOURCE_COLUMN = 'source';

declare const $choysum: { schema?: { setNotNull?: (table: string, column: string) => void } };

type NotificationSourceRow = { Id: string; Model: string; Source?: string | null };

/**
 * Migration Search/Update must see every company: the upgrade JS context only
 * activates the bootstrap admin company, and Model.sudo keeps company scope.
 * install_mode skips the company layer for this backfill only.
 */
async function withMigrationAllCompanies<T>(fn: () => Promise<T>): Promise<T> {
  return await withContext({ install_mode: true } as never, fn);
}

async function backfillNotificationSourcesPage(afterId: string): Promise<{ afterId: string; done: boolean }> {
  const limit = 200;
  const page = (await Notification.sudo(
    () =>
      Notification.Search(afterId ? { And: [['Id', '>', afterId]] } : ([] as const), {
        fields: ['Id', 'Model', 'Source'],
        limit,
        orderBy: { field: 'Id', order: 'asc' },
      }),
    { hint: 'message.migration.notificationSource.list' }
  )) as NotificationSourceRow[];

  for (const row of page) {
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

  if (page.length < limit) {
    return { afterId: '', done: true };
  }
  const nextId = String(page[page.length - 1]?.Id || '').trim();
  if (!nextId || nextId === afterId) {
    return { afterId: '', done: true };
  }
  return { afterId: nextId, done: false };
}

export class MessageNotificationSourceMigration {
  @Migration({
    version: NOTIFICATION_SOURCE_MIGRATION_VERSION,
    phase: 'post',
    order: 0,
    name: 'notification_source_backfill',
  })
  static async backfillSourceAndTightenNotNull(): Promise<void> {
    await withMigrationAllCompanies(async () => {
      let afterId = '';
      for (;;) {
        const page = await backfillNotificationSourcesPage(afterId);
        if (page.done) break;
        afterId = page.afterId;
      }

      const remainingNull = (await Notification.sudo(
        () =>
          Notification.Search(
            {
              Or: [
                ['Source', '=', null],
                ['Source', '=', ''],
              ],
            },
            { fields: ['Id'], limit: 1 }
          ),
        { hint: 'message.migration.notificationSource.verify' }
      )) as Array<{ Id?: string }>;
      if (remainingNull.length > 0) {
        throw new Error(
          'notification_source_backfill: Source still null/blank after backfill; refusing setNotNull'
        );
      }
    });

    const setNotNull = $choysum?.schema?.setNotNull;
    if (typeof setNotNull !== 'function') {
      throw new Error('notification_source_backfill requires $choysum.schema.setNotNull during upgrade');
    }
    setNotNull(NOTIFICATION_TABLE, SOURCE_COLUMN);
  }
}
