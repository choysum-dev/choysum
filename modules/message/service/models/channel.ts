// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Compute, Field, Model, type ModelCtor, type RowOf } from '@/core/service';
import { getCurrentReq, getOrInitReqServiceState, getUserId } from '@/core/service/api/context';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection, PartialOrProjected, RowOrProjected } from '@/core/service/api/selection';
import type { QueryCondition, SoftDeleteOptions } from '@/core/service/api/query';
import { normalizeLooseOptionalText, normalizeRefId } from '@/core/service/utils/normalization';
import { pickRecordDisplayLabel } from '@/core/service/orm/model';
import { ChoysumError, GrpcCode, MessageErrCode, newMessageError } from '../error';
import { asPlainLabel, buildChannelDisplayName, peerIdFromChatPairKey } from '../display_label';
import { _lt } from '../i18n';
import { resolveAuthUserLabels } from '../target_record';
import {
  createChannel as lifecycleCreateChannel,
  getOrCreateChat as lifecycleGetOrCreateChat,
  inviteToChannel as lifecycleInvite,
  joinChannel as lifecycleJoin,
  kickFromChannel as lifecycleKick,
  leaveChannel as lifecycleLeave,
  searchChatPeers as lifecycleSearchChatPeers,
  type ChannelLifecycleIdReq,
  type ChatPeerDirectoryRow,
  type CreateChannelReq,
  type GetOrCreateChatReq,
  type InviteToChannelReq,
  type KickFromChannelReq,
  type SearchChatPeersReq,
} from '../_channel_lifecycle';
import ChannelMember from './channel_member';

export type {
  ChannelLifecycleIdReq,
  ChatPeerDirectoryRow,
  CreateChannelReq,
  GetOrCreateChatReq,
  InviteToChannelReq,
  KickFromChannelReq,
  SearchChatPeersReq,
} from '../_channel_lifecycle';

/** V1 Channel.ChannelType values (aligned with Odoo discuss.channel.channel_type). */
export const CHANNEL_TYPES = ['chat', 'channel', 'group'] as const;
export type ChannelTypeLiteral = (typeof CHANNEL_TYPES)[number];

/**
 * Builds the stable unordered pair key for a private chat.
 * DB uniqueness is on (CompanyId, ChatPairKey); lifecycle RPCs stamp this field.
 * Null CompanyId uniqueness is also enforced in application layer (SQL NULL ≠ NULL).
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
 * Validates and canonicalizes a ChatPairKey (`uidA:uidB`, unordered).
 */
export function assertChatPairKeyFormat(raw: unknown): string {
  const text = String(raw ?? '').trim();
  if (!text) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ChatPairKey must be a non-empty uidA:uidB pair',
    });
  }
  const parts = text.split(':');
  if (parts.length !== 2) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ChatPairKey must be exactly two user ids separated by :',
    });
  }
  return buildChatPairKey(parts[0], parts[1]);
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
  const pairKeyRaw = normalizeLooseOptionalText(payload.ChatPairKey) ?? null;
  if (channelType === 'chat') {
    payload.ChatPairKey = pairKeyRaw ? assertChatPairKeyFormat(pairKeyRaw) : null;
  } else {
    if (pairKeyRaw) {
      throw newMessageError({
        code: MessageErrCode.INVALID_ARGUMENT,
        message: 'ChatPairKey is only allowed when ChannelType=chat',
      });
    }
    payload.ChatPairKey = null;
  }
}

function rejectImmutableChannelFields(values: Record<string, unknown>): void {
  if (Object.prototype.hasOwnProperty.call(values, 'ChannelType')) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Channel.ChannelType cannot be changed after create',
    });
  }
  if (Object.prototype.hasOwnProperty.call(values, 'ChatPairKey')) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Channel.ChatPairKey cannot be changed after create',
    });
  }
}

/** RecordRule bypass depth from request service state (Model.sudo / elevate). */
function recordRuleBypassDepth(): number {
  const state = getOrInitReqServiceState(getCurrentReq()) as { recordRuleBypassDepth?: unknown } | null | undefined;
  const value = state?.recordRuleBypassDepth;
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** True when reads should be limited to channels the session user belongs to. */
function shouldScopeChannelReadsToMembership(): boolean {
  if (recordRuleBypassDepth() > 0) return false;
  const req = getCurrentReq() as { recordRuleMode?: unknown } | null | undefined;
  const mode = String(req?.recordRuleMode ?? '').trim().toLowerCase();
  // Unit tests use allowlist/skip; production applies membership scope.
  if (mode === 'allowlist' || mode === 'skip' || mode === 'bypass') return false;
  return true;
}

/** Same NotFound shape as BaseModel.Browse when the row is missing. */
function channelNotFound(): ChoysumError {
  return new ChoysumError({
    domain: 'message',
    code: 'NotFound',
    message: 'Channel not found',
  }).withGrpcCode(GrpcCode.NotFound);
}

function withMembershipScope(condition: QueryCondition<Channel> | undefined, channelIds: string[]): QueryCondition<Channel> {
  const membership: QueryCondition<Channel> = ['Id', 'in', channelIds] as QueryCondition<Channel>;
  if (condition == null) return membership;
  return { And: [condition, membership] } as QueryCondition<Channel>;
}

async function loadMemberChannelIds(userId: string): Promise<string[]> {
  const rows = await ChannelMember.sudo(
    () =>
      ChannelMember.Search({ And: [['UserId', '=', userId]] }, { fields: ['ChannelId'], limit: 10_000 }),
    { hint: 'message.Channel.membershipScope' }
  );
  const ids: string[] = [];
  for (const row of rows) {
    const id = normalizeRefId((row as ChannelMember).ChannelId) || String((row as ChannelMember).ChannelId || '').trim();
    if (id) ids.push(id);
  }
  return [...new Set(ids)];
}

async function assertChatPairKeyAvailable(pairKey: string, companyId: string | null): Promise<void> {
  const condition =
    companyId == null || companyId === ''
      ? ({ And: [['ChatPairKey', '=', pairKey], ['CompanyId', 'is', null]] } as QueryCondition<Channel>)
      : ({ And: [['ChatPairKey', '=', pairKey], ['CompanyId', '=', companyId]] } as QueryCondition<Channel>);
  const existing = await Channel.sudo(
    () => Channel.Search(condition, { fields: ['Id'], limit: 1, withDeleted: true }),
    { hint: 'message.Channel.chatPairKeyUnique' }
  );
  if (existing.length > 0) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'ChatPairKey already exists for this company scope',
    });
  }
}

/**
 * Chat / channel / group thread host.
 * Messages use polymorphic (Model='message.Channel', ResId=Channel.Id).
 * Table: message_channel.
 *
 * Membership list is owned by ChannelMember.Search (no O2M Members projection),
 * so nested relation reads cannot bypass ChannelMember record rules.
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

  /**
   * Active membership count (hub / thread header). Not stored.
   */
  @Field({
    type: 'int',
    readonly: true,
    copy: false,
    string: _lt('Member Count', { scope: 'message.model.Channel.fields' }),
  })
  readonly MemberCount?: number;

  @Compute<Channel>('MemberCount', { deps: ['Id'], store: false })
  async computeMemberCount() {
    const channelId = normalizeRefId((this as { Id?: unknown }).Id) || '';
    if (!channelId) return 0;
    try {
      return await ChannelMember.sudo(
        () => ChannelMember.Count({ And: [['ChannelId', '=', channelId]] }),
        { hint: 'message.Channel.computeMemberCount' }
      );
    } catch {
      return 0;
    }
  }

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

  @Compute<Channel>('DisplayName', { deps: ['Name', 'ChannelType', 'ChatPairKey'], store: false })
  async computeDisplayName() {
    const channelType = asPlainLabel(this.ChannelType);
    const name = asPlainLabel(this.Name);
    if (channelType !== 'chat') {
      return buildChannelDisplayName(channelType, name, null);
    }

    const channelId = normalizeRefId((this as { Id?: unknown }).Id) || '';
    const sessionUser = normalizeLooseOptionalText(getUserId());
    // Without a session user, do not guess a peer (avoids labeling the channel as "self").
    if (!channelId || !sessionUser) {
      return buildChannelDisplayName(channelType, name, null);
    }

    let peerLabel = '';
    try {
      const peerTokens: string[] = [];
      const fromPair = peerIdFromChatPairKey(this.ChatPairKey, sessionUser);
      if (fromPair && fromPair !== sessionUser) peerTokens.push(fromPair);

      if (peerTokens.length === 0) {
        const members = await ChannelMember.sudo(
          () =>
            ChannelMember.Search({ And: [['ChannelId', '=', channelId]] }, { fields: ['Id', 'UserId'], limit: 8 }),
          { hint: 'message.Channel.computeDisplayName.members' }
        );
        for (const row of members) {
          const userId = normalizeRefId((row as ChannelMember).UserId) || '';
          if (!userId || userId === sessionUser) continue;
          if (!peerTokens.includes(userId)) peerTokens.push(userId);
          if ((row as ChannelMember).UserId && typeof (row as ChannelMember).UserId === 'object') {
            peerLabel =
              pickRecordDisplayLabel((row as ChannelMember).UserId as unknown as Record<string, unknown>, userId) || '';
            if (peerLabel) break;
          }
        }
      }

      if (!peerLabel && peerTokens.length > 0) {
        const labels = await resolveAuthUserLabels(peerTokens);
        for (const token of peerTokens) {
          peerLabel = labels.get(token) || '';
          if (peerLabel) break;
        }
      }
    } catch {
      // Best-effort; fall back to a humanized Name.
    }
    return buildChannelDisplayName(channelType, name, peerLabel);
  }

  /**
   * Membership-scoped Search for interactive callers.
   */
  static override async Search<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition?: QueryCondition<RowOf<C>>,
    options?: SoftDeleteOptions & { fields?: F; limit?: number; offset?: number; orderBy?: unknown }
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    if (!shouldScopeChannelReadsToMembership()) {
      return await super.Search<C, F>(condition as never, options as never);
    }
    const userId = normalizeLooseOptionalText(getUserId());
    if (!userId) return [];
    const channelIds = await loadMemberChannelIds(userId);
    if (channelIds.length === 0) return [];
    const scoped = withMembershipScope(condition as QueryCondition<Channel> | undefined, channelIds);
    return await super.Search<C, F>(scoped as never, options as never);
  }

  /** Membership-scoped Count (aligned with Search). */
  static override async Count<C extends ModelCtor>(
    this: C,
    condition?: QueryCondition<RowOf<C>>,
    options?: SoftDeleteOptions
  ): Promise<number> {
    if (!shouldScopeChannelReadsToMembership()) {
      return await super.Count<C>(condition as never, options);
    }
    const userId = normalizeLooseOptionalText(getUserId());
    if (!userId) return 0;
    const channelIds = await loadMemberChannelIds(userId);
    if (channelIds.length === 0) return 0;
    const scoped = withMembershipScope(condition as QueryCondition<Channel> | undefined, channelIds);
    return await super.Count<C>(scoped as never, options);
  }

  /**
   * Membership-scoped Browse. Non-members and missing ids both surface as NotFound.
   */
  static override async Browse<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    fields?: F,
    options?: SoftDeleteOptions
  ): Promise<RowOrProjected<RowOf<C>, F>> {
    if (!shouldScopeChannelReadsToMembership()) {
      return await super.Browse<C, F>(id, fields, options);
    }
    const channelId = String(id || '').trim();
    const visible = channelId
      ? await this.Search({ And: [['Id', '=', channelId]] } as never, {
          fields: ['Id'] as never,
          limit: 1,
          withDeleted: options?.withDeleted,
          onlyDeleted: options?.onlyDeleted,
        } as never)
      : [];
    if (!visible.length) {
      throw channelNotFound();
    }
    return await super.Browse<C, F>(channelId, fields, options);
  }

  /**
   * Membership-scoped BrowseMany. Ids the caller cannot read are omitted.
   */
  static override async BrowseMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    ids: string[],
    fields?: F,
    options?: SoftDeleteOptions
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    if (!shouldScopeChannelReadsToMembership()) {
      return await super.BrowseMany<C, F>(ids, fields, options);
    }
    const requested = (ids || []).map(id => String(id || '').trim()).filter(Boolean);
    if (requested.length === 0) return [];
    const visible = await this.Search({ And: [['Id', 'in', requested]] } as never, {
      fields: ['Id'] as never,
      limit: requested.length,
      withDeleted: options?.withDeleted,
      onlyDeleted: options?.onlyDeleted,
    } as never);
    const allowed = new Set(
      (visible || []).map(row => String((row as { Id?: unknown }).Id || '').trim()).filter(Boolean)
    );
    const scopedIds = requested.filter(id => allowed.has(id));
    if (scopedIds.length === 0) return [];
    return await super.BrowseMany<C, F>(scopedIds, fields, options);
  }

  /**
   * Create stamps ChannelType / Name, validates ChatPairKey, and enforces pair uniqueness
   * including null-company chats (SQL UNIQUE treats NULL CompanyId as distinct).
   */
  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F
  ): Promise<RowOrProjected<RowOf<C>, F>> {
    const payload = { ...value };
    prepareChannelCreatePayload(payload as Record<string, unknown>);
    const pairKey = normalizeLooseOptionalText((payload as { ChatPairKey?: unknown }).ChatPairKey) ?? null;
    if (pairKey) {
      const companyId = normalizeLooseOptionalText((payload as { CompanyId?: unknown }).CompanyId) ?? null;
      await assertChatPairKeyAvailable(pairKey, companyId);
    }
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
    const created: Array<RowOrProjected<RowOf<C>, F>> = [];
    for (const row of values || []) {
      const payload = { ...(row as Record<string, unknown>) };
      prepareChannelCreatePayload(payload);
      const pairKey = normalizeLooseOptionalText(payload.ChatPairKey) ?? null;
      if (pairKey) {
        const companyId = normalizeLooseOptionalText(payload.CompanyId) ?? null;
        await assertChatPairKeyAvailable(pairKey, companyId);
      }
      created.push(await super.Create<C, F>(payload as Partial<Insertable<RowOf<C>>>, returnFields));
    }
    return created;
  }

  /** Blocks ChannelType / ChatPairKey mutation after create. */
  static override async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<Array<PartialOrProjected<RowOf<C>, F>>> {
    rejectImmutableChannelFields(values as Record<string, unknown>);
    return await super.Update<C, F>(condition, values, returnFields, options);
  }

  /** Blocks ChannelType / ChatPairKey mutation after create. */
  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<PartialOrProjected<RowOf<C>, F>> {
    rejectImmutableChannelFields(values as Record<string, unknown>);
    return await super.UpdateById<C, F>(id, values, returnFields, options);
  }

  /**
   * Public chat-peer directory (Id, Username, names). Never returns credential fields.
   */
  public static async SearchChatPeers(req?: SearchChatPeersReq): Promise<ChatPeerDirectoryRow[]> {
    return await lifecycleSearchChatPeers(req);
  }

  /** Pair chats cannot be copied: ChatPairKey is unique and immutable. */
  static override async Copy<C extends ModelCtor>(
    this: C,
    id: string,
    defaults?: Partial<Record<string, unknown>>,
    options?: Parameters<typeof BaseModel.Copy>[2]
  ): Promise<RowOf<C>> {
    const rows = await Channel.Search({ And: [['Id', '=', id]] } as never, {
      fields: ['Id', 'ChatPairKey', 'ChannelType'],
      limit: 1,
    });
    const row = rows[0] as { ChatPairKey?: unknown; ChannelType?: unknown } | undefined;
    if (!row) {
      throw newMessageError({
        code: MessageErrCode.INVALID_ARGUMENT,
        message: 'Channel copy source was not found',
      });
    }
    const channelType = String(row?.ChannelType ?? '').trim().toLowerCase();
    const pair = normalizeLooseOptionalText(row?.ChatPairKey) ?? '';
    if (channelType === 'chat' || pair) {
      throw newMessageError({
        code: MessageErrCode.INVALID_ARGUMENT,
        message: 'Chat channels cannot be copied',
      });
    }
    return (await super.Copy(id, defaults, options)) as RowOf<C>;
  }

  /**
   * Get or create a private chat with PeerUserId (both members + Follow).
   */
  public static async GetOrCreateChat(
    req: GetOrCreateChatReq,
    fields?: FieldSelection<Channel>
  ): Promise<Channel> {
    return await lifecycleGetOrCreateChat(req, fields);
  }

  /**
   * Create a channel or group; caller becomes first member and Follows.
   */
  public static async CreateChannel(
    req: CreateChannelReq,
    fields?: FieldSelection<Channel>
  ): Promise<Channel> {
    return await lifecycleCreateChannel(req, fields);
  }

  /**
   * Join a ChannelType=channel (self member + Follow).
   */
  public static async Join(req: ChannelLifecycleIdReq, fields?: FieldSelection<Channel>): Promise<Channel> {
    return await lifecycleJoin(req, fields);
  }

  /**
   * Leave the channel (remove own membership + Unfollow).
   */
  public static async Leave(req: ChannelLifecycleIdReq): Promise<number> {
    return await lifecycleLeave(req);
  }

  /**
   * Invite users into a channel/group (caller must be a member).
   */
  public static async Invite(req: InviteToChannelReq, fields?: FieldSelection<Channel>): Promise<Channel> {
    return await lifecycleInvite(req, fields);
  }

  /**
   * Kick a user from a channel/group (caller must be a member).
   */
  public static async Kick(req: KickFromChannelReq): Promise<number> {
    return await lifecycleKick(req);
  }
}
