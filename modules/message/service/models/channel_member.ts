// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Compute, Field, Model, type ModelCtor, type RowOf } from '@/core/service';
import type { Insertable } from '@/core/service/api/input';
import type { FieldSelection, RowOrProjected } from '@/core/service/api/selection';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { pickRecordDisplayLabel } from '@/core/service/orm/model';
import { MessageErrCode, newMessageError } from '../error';
import { asPlainLabel, buildChannelMemberDisplayName } from '../display_label';
import { _lt } from '../i18n';
import { resolveTargetDisplayName } from '../target_record';
import Channel from './channel';

const CHAT_MEMBER_LIMIT = 2;

async function assertChatMemberCapacity(channelId: string): Promise<void> {
  const channels = await Channel.Search(
    { And: [['Id', '=', channelId]] },
    { fields: ['Id', 'ChannelType'], limit: 1 }
  );
  if (channels.length === 0) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ChannelMember requires an existing Channel',
    });
  }
  const channelType = String((channels[0] as Channel).ChannelType || '').trim();
  if (channelType !== 'chat') return;

  const count = await ChannelMember.Count({ And: [['ChannelId', '=', channelId]] });
  if (count >= CHAT_MEMBER_LIMIT) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ChannelType=chat allows at most two members',
    });
  }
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
   * Create enforces chat member capacity (at most two) before insert.
   */
  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F
  ): Promise<RowOrProjected<RowOf<C>, F>> {
    const payload = { ...value };
    prepareMemberCreatePayload(payload as Record<string, unknown>);
    await assertChatMemberCapacity(String((payload as { ChannelId: string }).ChannelId));
    return await super.Create<C, F>(payload, returnFields);
  }

  /**
   * CreateMany enforces chat member capacity per row (sequential Creates).
   */
  static override async CreateMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    values: Partial<Insertable<RowOf<C>>>[],
    returnFields?: F
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    const created: Array<RowOrProjected<RowOf<C>, F>> = [];
    for (const row of values || []) {
      const payload = { ...(row as Record<string, unknown>) };
      prepareMemberCreatePayload(payload);
      await assertChatMemberCapacity(String(payload.ChannelId));
      created.push(await super.Create<C, F>(payload as Partial<Insertable<RowOf<C>>>, returnFields));
    }
    return created;
  }
}
