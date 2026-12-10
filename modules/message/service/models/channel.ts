// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Compute, Field, Model, type ModelCtor, type RowOf } from '@/core/service';
import { getUserId } from '@/core/service/api/context';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection, PartialOrProjected, RowOrProjected } from '@/core/service/api/selection';
import type { QueryCondition, SoftDeleteOptions } from '@/core/service/api/query';
import { normalizeLooseOptionalText, normalizeRefId } from '@/core/service/utils/normalization';
import { pickRecordDisplayLabel } from '@/core/service/orm/model';
import { MessageErrCode, newMessageError } from '../error';
import { asPlainLabel, buildChannelDisplayName } from '../display_label';
import { _lt } from '../i18n';
import { resolveTargetDisplayName } from '../target_record';
import ChannelMember from './channel_member';

/** V1 Channel.ChannelType values (aligned with Odoo discuss.channel.channel_type). */
export const CHANNEL_TYPES = ['chat', 'channel', 'group'] as const;
export type ChannelTypeLiteral = (typeof CHANNEL_TYPES)[number];

/**
 * Builds the stable unordered pair key for a private chat.
 * DB uniqueness is on (CompanyId, ChatPairKey); lifecycle RPCs stamp this field.
 */
export function buildChatPairKey(userIdA: string, userIdB: string): string {
  const a = String(userIdA || '').trim();
  const b = String(userIdB || '').trim();
  if (!a || !b) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ChatPairKey requires two non-empty user ids',
    });
  }
  if (a === b) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ChatPairKey requires two distinct user ids',
    });
  }
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/**
 * Asserts ChannelType is a known V1 value. Returns the trimmed canonical type.
 */
export function assertChannelType(type: unknown): ChannelTypeLiteral {
  const normalized = String(type ?? '').trim();
  if (!normalized) {
    throw newMessageError({
      code: MessageErrCode.INVALID_CHANNEL_TYPE,
      message: 'Channel.ChannelType is required',
    });
  }
  if ((CHANNEL_TYPES as readonly string[]).includes(normalized)) {
    return normalized as ChannelTypeLiteral;
  }
  throw newMessageError({
    code: MessageErrCode.INVALID_CHANNEL_TYPE,
    message: `Channel.ChannelType must be chat|channel|group, got ${normalized}`,
  });
}

function prepareChannelCreatePayload(payload: Record<string, unknown>): void {
  payload.ChannelType = assertChannelType(payload.ChannelType);
  const name = String(payload.Name ?? '').trim();
  if (!name) {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Channel.Name is required' });
  }
  payload.Name = name;

  if (payload.Active == null) payload.Active = true;

  const channelType = payload.ChannelType as ChannelTypeLiteral;
  const pairKey = normalizeLooseOptionalText(payload.ChatPairKey) ?? null;
  if (channelType === 'chat') {
    // ChatPairKey may be stamped by GetOrCreateChat; leave null until then.
    payload.ChatPairKey = pairKey;
  } else {
    if (pairKey) {
      throw newMessageError({
        code: MessageErrCode.INVALID_ARGUMENT,
        message: 'ChatPairKey is only allowed when ChannelType=chat',
      });
    }
    payload.ChatPairKey = null;
  }
}

function rejectChannelTypeMutation(values: Record<string, unknown>): void {
  if (!Object.prototype.hasOwnProperty.call(values, 'ChannelType')) return;
  throw newMessageError({
    code: MessageErrCode.INVALID_ARGUMENT,
    message: 'Channel.ChannelType cannot be changed after create',
  });
}

/**
 * Chat / channel / group thread host.
 * Messages use polymorphic (Model='message.Channel', ResId=Channel.Id).
 * Table: message_channel.
 */
@Model('Channel', {
  application: 'message',
  softDelete: true,
  companyField: 'CompanyId',
  orderBy: { field: 'CreatedAt', order: 'desc' },
})
export default class Channel extends BaseModel {
  @Field({
    type: 'varchar',
    size: 255,
    notNull: true,
    index: true,
    // channel-type name uniqueness is enforced in application layer (CompanyId may be null).
    string: _lt('Name', { scope: 'message.model.Channel.fields' }),
  })
  Name: string;

  @Field({
    type: 'selection',
    selection: [
      { value: 'chat', label: 'chat' },
      { value: 'channel', label: 'channel' },
      { value: 'group', label: 'group' },
    ],
    size: 16,
    notNull: true,
    index: true,
    string: _lt('Channel Type', { scope: 'message.model.Channel.fields' }),
  })
  ChannelType: string;

  @Field({
    type: 'text',
    string: _lt('Description', { scope: 'message.model.Channel.fields' }),
  })
  Description: string | null;

  @Field({
    type: 'boolean',
    notNull: true,
    default: () => true,
    index: true,
    string: _lt('Active', { scope: 'message.model.Channel.fields' }),
  })
  Active: boolean;

  /**
   * Unordered user-pair key for ChannelType=chat (`uidA:uidB` sorted).
   * Null for channel/group. Unique with CompanyId when set (GetOrCreateChat).
   */
  @Field({
    type: 'varchar',
    size: 64,
    index: true,
    uniqueIndex: 'uidx_message_channel_company_chat_pair',
    string: _lt('Chat Pair Key', { scope: 'message.model.Channel.fields' }),
  })
  ChatPairKey: string | null;

  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    size: 20,
    index: true,
    uniqueIndex: 'uidx_message_channel_company_chat_pair',
    string: _lt('Company', { scope: 'message.model.Channel.fields' }),
  })
  CompanyId: string | null;

  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => ChannelMember, inverseField: 'ChannelId' },
    string: _lt('Members', { scope: 'message.model.Channel.fields' }),
  })
  Members?: ChannelMember[];

  /**
   * Chrome label: chat → peer user (best-effort); otherwise Name.
   */
  @Field({
    type: 'varchar',
    size: 255,
    copy: false,
    string: _lt('Display Name', { scope: 'message.model.Channel.fields' }),
  })
  override DisplayName!: string;

  @Compute<Channel>('DisplayName', { deps: ['Name', 'ChannelType'], store: false })
  async computeDisplayName() {
    const channelType = asPlainLabel(this.ChannelType);
    const name = asPlainLabel(this.Name);
    if (channelType !== 'chat') {
      return buildChannelDisplayName(channelType, name, null);
    }

    const selfId = normalizeRefId((this as { Id?: unknown }).Id) || '';
    const sessionUser = normalizeLooseOptionalText(getUserId());

    let peerLabel = '';
    if (selfId) {
      try {
        const members = await ChannelMember.Search(
          { And: [['ChannelId', '=', selfId]] },
          { fields: ['Id', 'UserId'], limit: 8 }
        );
        for (const row of members) {
          const userId = normalizeRefId((row as ChannelMember).UserId) || '';
          if (!userId) continue;
          if (sessionUser && userId === sessionUser) continue;
          if ((row as ChannelMember).UserId && typeof (row as ChannelMember).UserId === 'object') {
            peerLabel =
              pickRecordDisplayLabel((row as ChannelMember).UserId as unknown as Record<string, unknown>, userId) ||
              '';
          }
          if (!peerLabel) {
            peerLabel = (await resolveTargetDisplayName('auth.User', userId)) || userId;
          }
          if (peerLabel) break;
        }
      } catch {
        // Best-effort; fall back to Name.
      }
    }
    return buildChannelDisplayName(channelType, name, peerLabel);
  }

  /**
   * Create stamps ChannelType / Name and rejects ChatPairKey on non-chat rows.
   */
  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F
  ): Promise<RowOrProjected<RowOf<C>, F>> {
    const payload = { ...value };
    prepareChannelCreatePayload(payload as Record<string, unknown>);
    return await super.Create<C, F>(payload, returnFields);
  }

  /**
   * CreateMany stamps ChannelType / Name on every row.
   */
  static override async CreateMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    values: Partial<Insertable<RowOf<C>>>[],
    returnFields?: F
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    const rows = (values || []).map(row => {
      const payload = { ...row };
      prepareChannelCreatePayload(payload as Record<string, unknown>);
      return payload;
    });
    return await super.CreateMany<C, F>(rows, returnFields);
  }

  /** Blocks ChannelType mutation after create. */
  static override async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<Array<PartialOrProjected<RowOf<C>, F>>> {
    rejectChannelTypeMutation(values as Record<string, unknown>);
    return await super.Update<C, F>(condition, values, returnFields, options);
  }

  /** Blocks ChannelType mutation after create. */
  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<PartialOrProjected<RowOf<C>, F>> {
    rejectChannelTypeMutation(values as Record<string, unknown>);
    return await super.UpdateById<C, F>(id, values, returnFields, options);
  }
}
