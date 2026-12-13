// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Compute, Field, Model, type ModelCtor, type RowOf } from '@/core/service';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection, PartialOrProjected, RowOrProjected } from '@/core/service/api/selection';
import type { QueryCondition, SoftDeleteOptions } from '@/core/service/api/query';
import { normalizeLooseOptionalText, normalizeRefId } from '@/core/service/utils/normalization';
import { pickRecordDisplayLabel } from '@/core/service/orm/model';
import { MessageErrCode, newMessageError, GrpcCode } from '../error';
import { asPlainLabel, buildChannelMemberDisplayName } from '../display_label';
import { _lt } from '../i18n';
import { resolveTargetDisplayName } from '../target_record';
import Channel from './channel';
import Message from './message';
import { getUserId } from '@/core/service/api/context';
import {
  latestMessageOnRecord,
  markThreadNotificationsRead,
  messageIsSameOrAfter,
  messageOnRecord,
} from '../_thread_seen';

const CHAT_MEMBER_LIMIT = 2;

/** Request envelope for ListChannelMembers (channel roster for members panel). */
export type ListChannelMembersReq = {
  ChannelId: string;
  Limit?: number;
};

type ChannelRow = { Id?: string; ChannelType?: string; CompanyId?: string | null };

async function loadChannelForMember(channelId: string): Promise<ChannelRow> {
  const channels = await Channel.sudo(
    () => Channel.Search({ And: [['Id', '=', channelId]] }, { fields: ['Id', 'ChannelType', 'CompanyId'], limit: 1 }),
    { hint: 'message.ChannelMember.loadChannel' }
  );
  if (channels.length === 0) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ChannelMember requires an existing Channel',
    });
  }
  return channels[0] as ChannelRow;
}

async function countMembersForChannel(channelId: string): Promise<number> {
  return await ChannelMember.sudo(
    () => ChannelMember.Count({ And: [['ChannelId', '=', channelId]] }),
    { hint: 'message.ChannelMember.capacityCount' }
  );
}

async function assertChatMemberCapacity(channelId: string, channelType: string): Promise<void> {
  if (String(channelType || '').trim() !== 'chat') return;
  const count = await countMembersForChannel(channelId);
  if (count >= CHAT_MEMBER_LIMIT) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ChannelType=chat allows at most two members',
    });
  }
}

/**
 * After insert, re-check capacity under sudo and compensate if a race exceeded the limit.
 */
async function enforceChatCapacityAfterInsert(channelId: string, channelType: string, memberId: string): Promise<void> {
  if (String(channelType || '').trim() !== 'chat') return;
  const count = await countMembersForChannel(channelId);
  if (count <= CHAT_MEMBER_LIMIT) return;
  try {
    await ChannelMember.sudo(() => ChannelMember.DeleteById(memberId), {
      hint: 'message.ChannelMember.capacityCompensate',
    });
  } catch {
    // Best-effort compensate; still surface capacity error.
  }
  throw newMessageError({
    code: MessageErrCode.INVALID_ARGUMENT,
    message: 'ChannelType=chat allows at most two members',
  });
}

export type ChannelMemberRole = 'owner' | 'member';

/** Normalize Role to owner|member; blank/missing → member. */
export function normalizeChannelMemberRole(value: unknown): ChannelMemberRole {
  const role = String(value ?? '').trim();
  if (role === 'owner' || role === 'member') return role;
  if (!role) return 'member';
  throw newMessageError({
    code: MessageErrCode.INVALID_ARGUMENT,
    message: 'ChannelMember.Role must be owner|member',
  });
}

function prepareMemberCreatePayload(payload: Record<string, unknown>): void {
  const channelId = normalizeRefId(payload.ChannelId) || String(payload.ChannelId || '').trim();
  const userId = normalizeRefId(payload.UserId) || String(payload.UserId || '').trim();
  if (!channelId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ChannelMember.ChannelId is required',
    });
  }
  if (!userId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ChannelMember.UserId is required',
    });
  }
  payload.ChannelId = channelId;
  payload.UserId = userId;
  if (payload.Folded == null) payload.Folded = false;
  payload.Role = normalizeChannelMemberRole(payload.Role);
}

function rejectIdentityMutation(values: Record<string, unknown>): void {
  if (Object.prototype.hasOwnProperty.call(values, 'ChannelId')) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ChannelMember.ChannelId cannot be changed after create',
    });
  }
  if (Object.prototype.hasOwnProperty.call(values, 'UserId')) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ChannelMember.UserId cannot be changed after create',
    });
  }
  if (Object.prototype.hasOwnProperty.call(values, 'Role')) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ChannelMember.Role cannot be changed via UpdateById',
    });
  }
}

/**
 * Lifecycle-only Role write. Bypasses UpdateById's Role rejection via BaseModel.
 */
export async function writeChannelMemberRole(
  memberId: string,
  role: ChannelMemberRole,
  options?: SoftDeleteOptions
): Promise<void> {
  const id = String(memberId || '').trim();
  if (!id) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ChannelMember Role write requires an id',
    });
  }
  const normalized = normalizeChannelMemberRole(role);
  await ChannelMember.sudo(
    async () => {
      const parent = Object.getPrototypeOf(ChannelMember) as {
        UpdateById: (
          this: typeof ChannelMember,
          id: string,
          values: Record<string, unknown>,
          fields?: string[],
          options?: SoftDeleteOptions
        ) => Promise<unknown>;
      };
      await parent.UpdateById.call(ChannelMember, id, { Role: normalized }, ['Id'], options);
    },
    { hint: 'message.ChannelMember.writeRole' }
  );
}

async function assertLastSeenBelongsToChannel(channelId: string, messageId: string): Promise<void> {
  const rows = await Message.sudo(
    () =>
      Message.Search(
        {
          And: [
            ['Id', '=', messageId],
            ['Model', '=', 'message.Channel'],
            ['ResId', '=', channelId],
          ],
        },
        { fields: ['Id'], limit: 1 }
      ),
    { hint: 'message.ChannelMember.lastSeenBelongs' }
  );
  if (rows.length === 0) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'LastSeenMessageId must reference a Message on this Channel',
    });
  }
}

async function prepareMemberUpdatePayload(channelId: string, values: Record<string, unknown>): Promise<void> {
  rejectIdentityMutation(values);
  if (!Object.prototype.hasOwnProperty.call(values, 'LastSeenMessageId')) return;
  const messageId = normalizeRefId(values.LastSeenMessageId) || String(values.LastSeenMessageId ?? '').trim();
  if (!messageId) {
    values.LastSeenMessageId = null;
    return;
  }
  values.LastSeenMessageId = messageId;
  await assertLastSeenBelongsToChannel(channelId, messageId);
}

/**
 * Membership row for a Channel (hub list + read cursor).
 * Distinct from Follower (notification subscription); join lifecycle auto-Follows.
 * Table: message_channel_member.
 */
@Model('ChannelMember', {
  application: 'message',
  softDelete: true,
  companyField: 'CompanyId',
  orderBy: { field: 'CreatedAt', order: 'asc' },
})
export default class ChannelMember extends BaseModel {
  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'message.Channel' },
    size: 20,
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_message_channel_member_channel_user',
    string: _lt('Channel', { scope: 'message.model.ChannelMember.fields' }),
  })
  ChannelId: string;

  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'auth.User' },
    size: 20,
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_message_channel_member_channel_user',
    string: _lt('User', { scope: 'message.model.ChannelMember.fields' }),
  })
  UserId: string;

  @Field({
    type: 'selection',
    selection: [
      { value: 'owner', label: 'owner' },
      { value: 'member', label: 'member' },
    ],
    size: 16,
    // Nullable in IMD so non-empty DB upgrades can auto-add the column; upgrade script tightens NOT NULL.
    notNull: false,
    default: () => 'member',
    index: true,
    string: _lt('Role', { scope: 'message.model.ChannelMember.fields' }),
  })
  Role: string;

  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'message.Message' },
    size: 20,
    index: true,
    string: _lt('Last Seen Message', { scope: 'message.model.ChannelMember.fields' }),
  })
  LastSeenMessageId: string | null;

  @Field({
    type: 'datetime',
    index: true,
    string: _lt('Last Interest At', { scope: 'message.model.ChannelMember.fields' }),
  })
  LastInterestAt: Date | null;

  @Field({
    type: 'boolean',
    notNull: true,
    default: () => false,
    string: _lt('Folded', { scope: 'message.model.ChannelMember.fields' }),
  })
  Folded: boolean;

  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    size: 20,
    index: true,
    string: _lt('Company', { scope: 'message.model.ChannelMember.fields' }),
  })
  CompanyId: string | null;

  /**
   * Chrome label: user · channel (best-effort dial).
   */
  @Field({
    type: 'varchar',
    size: 255,
    copy: false,
    string: _lt('Display Name', { scope: 'message.model.ChannelMember.fields' }),
  })
  override DisplayName!: string;

  @Compute<ChannelMember>('DisplayName', { deps: ['UserId', 'ChannelId'], store: false })
  async computeDisplayName() {
    const userId = normalizeRefId(this.UserId) || '';
    const channelId = normalizeRefId(this.ChannelId) || '';

    let userLabel = '';
    if (this.UserId && typeof this.UserId === 'object' && !Array.isArray(this.UserId)) {
      userLabel = pickRecordDisplayLabel(this.UserId as Record<string, unknown>, userId) || '';
    }
    if (!userLabel && userId) {
      userLabel = (await resolveTargetDisplayName('auth.User', userId)) || '';
    }
    userLabel = userLabel || userId;

    let channelLabel = '';
    if (this.ChannelId && typeof this.ChannelId === 'object' && !Array.isArray(this.ChannelId)) {
      channelLabel = pickRecordDisplayLabel(this.ChannelId as Record<string, unknown>, channelId) || '';
      if (!channelLabel) channelLabel = asPlainLabel((this.ChannelId as { Name?: unknown }).Name);
    }
    if (!channelLabel && channelId) {
      channelLabel = (await resolveTargetDisplayName('message.Channel', channelId)) || '';
    }
    channelLabel = channelLabel || channelId;

    return buildChannelMemberDisplayName(userLabel, channelLabel);
  }

  /**
   * Lists all ChannelMember rows for a channel the caller belongs to.
   * Self-only read RR cannot express co-member roster; this RPC enforces membership under sudo.
   */
  public static async ListChannelMembers(
    req: ListChannelMembersReq,
    fields?: FieldSelection<ChannelMember>
  ): Promise<Partial<ChannelMember>[]> {
    const userId = normalizeLooseOptionalText(getUserId());
    if (!userId) {
      throw newMessageError({
        code: MessageErrCode.INVALID_ARGUMENT,
        message: 'ListChannelMembers requires a user identity',
      });
    }
    const channelId = normalizeLooseOptionalText(req?.ChannelId) ?? '';
    if (!channelId) {
      throw newMessageError({
        code: MessageErrCode.INVALID_ARGUMENT,
        message: 'ListChannelMembers requires ChannelId',
      });
    }
    const selfRows = await ChannelMember.sudo(
      () =>
        ChannelMember.Search(
          { And: [['ChannelId', '=', channelId], ['UserId', '=', userId]] },
          { fields: ['Id'], limit: 1 }
        ),
      { hint: 'message.ChannelMember.ListChannelMembers.assertMember' }
    );
    if (selfRows.length === 0) {
      throw newMessageError({
        code: MessageErrCode.PERMISSION_DENIED,
        message: 'Caller is not a member of this Channel',
      }).withGrpcCode(GrpcCode.PermissionDenied);
    }
    const limitRaw = typeof req.Limit === 'number' && Number.isFinite(req.Limit) ? Math.floor(req.Limit) : 200;
    const limit = Math.min(Math.max(limitRaw, 1), 200);
    const returnFields =
      fields ??
      (['Id', 'ChannelId', 'UserId', 'Role', 'LastSeenMessageId', 'DisplayName'] as FieldSelection<ChannelMember>);
    return (await ChannelMember.sudo(
      () =>
        ChannelMember.Search(
          { And: [['ChannelId', '=', channelId]] },
          { fields: returnFields, limit, orderBy: { field: 'Id', order: 'asc' } }
        ),
      { hint: 'message.ChannelMember.ListChannelMembers.search' }
    )) as Partial<ChannelMember>[];
  }

  /**
   * Create enforces chat capacity (sudo count + post-insert compensate) and stamps CompanyId from Channel.
   */
  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F
  ): Promise<RowOrProjected<RowOf<C>, F>> {
    const payload = { ...value } as Record<string, unknown>;
    prepareMemberCreatePayload(payload);
    const channelId = String(payload.ChannelId);
    const channel = await loadChannelForMember(channelId);
    await assertChatMemberCapacity(channelId, String(channel.ChannelType || ''));
    if (payload.LastSeenMessageId != null) {
      const lastSeenId = normalizeRefId(payload.LastSeenMessageId) || String(payload.LastSeenMessageId).trim();
      if (lastSeenId) await assertLastSeenBelongsToChannel(channelId, lastSeenId);
      payload.LastSeenMessageId = lastSeenId || null;
    }
    // Keep membership company aligned with the channel (ignore forged payload CompanyId).
    payload.CompanyId = channel.CompanyId == null || channel.CompanyId === '' ? null : String(channel.CompanyId);

    const created = await super.Create<C, F>(payload as Partial<Insertable<RowOf<C>>>, returnFields);
    const memberId = String((created as { Id?: unknown }).Id || '').trim();
    if (memberId) {
      await enforceChatCapacityAfterInsert(channelId, String(channel.ChannelType || ''), memberId);
    }
    return created;
  }

  /**
   * CreateMany applies the same Create path per row (capacity + company stamp).
   * Client CreateMany is RMA-denied; lifecycle should prefer explicit Create calls.
   */
  static override async CreateMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    values: Partial<Insertable<RowOf<C>>>[],
    returnFields?: F
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    const created: Array<RowOrProjected<RowOf<C>, F>> = [];
    for (const row of values || []) {
      // Route through Create so capacity + company stamp + post-insert checks apply.
      const one = await (ChannelMember as unknown as {
        Create: (
          value: Partial<Insertable<RowOf<C>>>,
          fields?: F
        ) => Promise<RowOrProjected<RowOf<C>, F>>;
      }).Create(row, returnFields);
      created.push(one);
    }
    return created;
  }

  /**
   * Rejects ChannelId/UserId mutation; validates LastSeenMessageId belongs to this channel.
   * LastSeenMessageId is forward-only: a target earlier than the stored cursor is ignored
   * (aligned with Follower.MarkSeen). Thread notifications clear only when the written
   * cursor equals the channel's latest message.
   */
  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<PartialOrProjected<RowOf<C>, F>> {
    const payload = { ...(values as Record<string, unknown>) };
    const existing = await ChannelMember.sudo(
      () =>
        ChannelMember.Search(
          { And: [['Id', '=', id]] },
          {
            fields: ['Id', 'ChannelId', 'LastSeenMessageId', 'UserId'],
            limit: 1,
            ...(options?.withDeleted ? { withDeleted: true } : {}),
          }
        ),
      { hint: 'message.ChannelMember.updateLoad' }
    );
    if (existing.length === 0) {
      throw newMessageError({
        code: MessageErrCode.INVALID_ARGUMENT,
        message: 'ChannelMember not found',
      });
    }
    const existingRow = existing[0] as ChannelMember;
    const channelId =
      normalizeRefId(existingRow.ChannelId) || String(existingRow.ChannelId || '').trim();
    await prepareMemberUpdatePayload(channelId, payload);

    // Forward-only LastSeen: drop an older cursor so stale clients cannot rewind read state.
    if (Object.prototype.hasOwnProperty.call(payload, 'LastSeenMessageId') && channelId) {
      const nextId =
        normalizeRefId(payload.LastSeenMessageId) || String(payload.LastSeenMessageId ?? '').trim();
      if (nextId) {
        const next = await messageOnRecord('message.Channel', channelId, nextId);
        const currentId =
          normalizeRefId(existingRow.LastSeenMessageId) ||
          String(existingRow.LastSeenMessageId || '').trim();
        if (next && currentId) {
          const current = await messageOnRecord('message.Channel', channelId, currentId);
          if (current && !messageIsSameOrAfter(next, current)) {
            delete payload.LastSeenMessageId;
          }
        }
      }
    }

    const updated = await super.UpdateById<C, F>(id, payload as Partial<Updateable<RowOf<C>>>, returnFields, options);
    if (Object.prototype.hasOwnProperty.call(payload, 'LastSeenMessageId') && channelId) {
      const ownerId =
        normalizeRefId(existingRow.UserId) || String(existingRow.UserId || '').trim();
      const seenId =
        normalizeRefId(payload.LastSeenMessageId) || String(payload.LastSeenMessageId || '').trim();
      const latest = await latestMessageOnRecord('message.Channel', channelId);
      if (ownerId && latest && seenId && seenId === latest.Id) {
        await markThreadNotificationsRead(ownerId, 'message.Channel', channelId);
      }
    }
    return updated;
  }

  /** Advances the session user's channel read cursors to the latest message on each channel. */
  public static async MarkAllSeen(): Promise<number> {
    const userId = String(getUserId() || '').trim();
    if (!userId) {
      throw newMessageError({
        code: MessageErrCode.INVALID_ARGUMENT,
        message: 'MarkAllSeen requires a user identity',
      });
    }
    const rows: ChannelMember[] = [];
    const limit = 200;
    let afterId = '';
    for (;;) {
      const page = await ChannelMember.Search(
        afterId
          ? { And: [['UserId', '=', userId], ['Id', '>', afterId]] }
          : { And: [['UserId', '=', userId]] },
        { fields: ['Id', 'ChannelId'], limit, orderBy: { field: 'Id', order: 'asc' } }
      );
      rows.push(...(page as ChannelMember[]));
      if (page.length < limit) break;
      const nextId = String((page[page.length - 1] as ChannelMember).Id || '').trim();
      if (!nextId || nextId === afterId) break;
      afterId = nextId;
    }
    let updated = 0;
    for (const row of rows) {
      const id = String((row as ChannelMember).Id || '').trim();
      const channelId =
        normalizeRefId((row as ChannelMember).ChannelId) || String((row as ChannelMember).ChannelId || '').trim();
      if (!id || !channelId) continue;
      const latest = await latestMessageOnRecord('message.Channel', channelId);
      if (!latest) {
        await markThreadNotificationsRead(userId, 'message.Channel', channelId);
        continue;
      }
      await ChannelMember.UpdateById(id, { LastSeenMessageId: latest.Id }, ['Id', 'LastSeenMessageId']);
      updated += 1;
    }
    return updated;
  }

  /** Rejects ChannelId/UserId mutation on bulk Update; LastSeen validation requires UpdateById. */
  static override async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<Array<PartialOrProjected<RowOf<C>, F>>> {
    const payload = { ...(values as Record<string, unknown>) };
    rejectIdentityMutation(payload);
    if (Object.prototype.hasOwnProperty.call(payload, 'LastSeenMessageId')) {
      throw newMessageError({
        code: MessageErrCode.INVALID_ARGUMENT,
        message: 'LastSeenMessageId must be updated via UpdateById',
      });
    }
    return await super.Update<C, F>(condition, payload as Partial<Updateable<RowOf<C>>>, returnFields, options);
  }
}
