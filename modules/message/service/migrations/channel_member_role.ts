// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Migration } from '@/core/service/api/model';
import ChannelMember, {
  normalizeChannelMemberRole,
  writeChannelMemberRole,
} from '../models/channel_member';

/** Must match modules/message/package.json version for upgrade selection. */
export const CHANNEL_MEMBER_ROLE_MIGRATION_VERSION = '0.0.0-20261212220000';

const MEMBER_TABLE = 'message_channel_member';
const ROLE_COLUMN = 'role';

declare const $choysum: { schema?: { setNotNull?: (table: string, column: string) => void } };

async function listAllMembers(fields: string[]): Promise<ChannelMember[]> {
  const rows: ChannelMember[] = [];
  const limit = 200;
  let afterId = '';
  for (;;) {
    const page = await ChannelMember.sudo(
      () =>
        ChannelMember.Search(
          afterId ? { And: [['Id', '>', afterId]] } : ([] as const),
          { fields, limit, orderBy: { field: 'Id', order: 'asc' }, withDeleted: true }
        ),
      { hint: 'message.migration.channelMemberRole.list' }
    );
    rows.push(...(page as ChannelMember[]));
    if (page.length < limit) break;
    const nextId = String((page[page.length - 1] as ChannelMember).Id || '').trim();
    if (!nextId || nextId === afterId) break;
    afterId = nextId;
  }
  return rows;
}

function memberRowIsSoftDeleted(row: ChannelMember): boolean {
  const deletedAt = (row as unknown as { DeletedAt?: string | null }).DeletedAt;
  return deletedAt != null && String(deletedAt).trim() !== '';
}

async function ensureOwnerPerChannel(members: ChannelMember[]): Promise<void> {
  const byChannel = new Map<string, ChannelMember[]>();
  for (const row of members) {
    if (memberRowIsSoftDeleted(row)) continue;
    const channelId = String(row.ChannelId || '').trim();
    const id = String(row.Id || '').trim();
    if (!channelId || !id) continue;
    const list = byChannel.get(channelId) ?? [];
    list.push(row);
    byChannel.set(channelId, list);
  }
  for (const [, list] of byChannel) {
    list.sort((a, b) => String(a.Id || '').localeCompare(String(b.Id || '')));
    const hasOwner = list.some(row => normalizeChannelMemberRole(row.Role) === 'owner');
    if (hasOwner || list.length === 0) continue;
    const nextId = String(list[0].Id || '').trim();
    if (nextId) await writeChannelMemberRole(nextId, 'owner');
  }
}

export class MessageChannelMemberRoleMigration {
  @Migration({
    version: CHANNEL_MEMBER_ROLE_MIGRATION_VERSION,
    phase: 'post',
    order: 0,
    name: 'channel_member_role_backfill',
  })
  static async backfillRoleAndTightenNotNull(): Promise<void> {
    const migrateRoleOpts = { withDeleted: true } as const;
    const members = await listAllMembers(['Id', 'ChannelId', 'Role', 'DeletedAt']);
    for (const row of members) {
      const id = String(row.Id || '').trim();
      if (!id) continue;
      const role = normalizeChannelMemberRole(row.Role);
      const stored = String(row.Role ?? '').trim();
      if (stored === role) continue;
      await writeChannelMemberRole(id, role, migrateRoleOpts);
    }

    const afterNormalize = await listAllMembers(['Id', 'ChannelId', 'Role', 'DeletedAt']);
    await ensureOwnerPerChannel(afterNormalize);

    const setNotNull = $choysum?.schema?.setNotNull;
    if (typeof setNotNull !== 'function') {
      throw new Error('channel_member_role_backfill requires $choysum.schema.setNotNull during upgrade');
    }
    setNotNull(MEMBER_TABLE, ROLE_COLUMN);
  }
}