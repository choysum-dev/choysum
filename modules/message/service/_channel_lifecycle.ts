// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { getActiveCompanyId, getUserId } from '@/core/service/api/context';
import type { FieldSelection } from '@/core/service/api/selection';
import type { QueryCondition } from '@/core/service/api/query';
import { dial } from '@/core/service/orm/model/model_pool';
import { normalizeLooseOptionalText } from '@/core/service/utils/normalization';
import { GrpcCode, MessageErrCode, newMessageError } from './error';
import Channel, { assertChannelType, buildChatPairKey, type ChannelTypeLiteral } from './models/channel';
import ChannelMember, {
  normalizeChannelMemberRole,
  writeChannelMemberRole,
  type ChannelMemberRole,
} from './models/channel_member';
import Follower from './models/follower';

export const CHANNEL_HOST_MODEL = 'message.Channel';

export const DEFAULT_CHANNEL_LIFECYCLE_FIELDS = [
  'Id',
  'Name',
  'ChannelType',
  'Description',
  'Active',
  'ChatPairKey',
  'CompanyId',
  'DisplayName',
  'MemberCount',
] as const satisfies FieldSelection<Channel>;

export type GetOrCreateChatReq = {
  PeerUserId: string;
};

export type CreateChannelReq = {
  Name: string;
  ChannelType: 'channel' | 'group';
  Description?: string | null;
  MemberUserIds?: string[] | null;
};

export type ChannelLifecycleIdReq = {
  ChannelId: string;
};

export type InviteToChannelReq = {
  ChannelId: string;
  UserIds: string[];
};

export type KickFromChannelReq = {
  ChannelId: string;
  UserId: string;
};

function requireSessionUserId(verb: string): string {
  const userId = normalizeLooseOptionalText(getUserId());
  if (!userId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: `${verb} requires a user identity`,
    });
  }
  return userId;
}

function sessionCompanyId(): string | null {
  return normalizeLooseOptionalText(getActiveCompanyId()) ?? null;
}

function chatPeerCompanyCondition(companyIds: string[]): unknown {
  return ['CompanyId', 'in', companyIds];
}

type UserHomeCompany = { found: boolean; companyId: string };

async function loadUserHomeCompany(userId: string): Promise<UserHomeCompany> {
  const rows = await Channel.sudo(
    async () => {
      const svc = dial('auth.User') as {
        Search?: (condition: unknown, options?: unknown) => Promise<Array<Record<string, unknown>>>;
      };
      if (!svc || typeof svc.Search !== 'function') return [];
      return await svc.Search(['Id', '=', userId], { fields: ['Id', 'CompanyId'], limit: 1 });
    },
    { hint: 'message.Channel.SearchChatPeers.callerCompanies' }
  );
  if (!Array.isArray(rows) || rows.length === 0) return { found: false, companyId: '' };
  return {
    found: true,
    companyId: normalizeLooseOptionalText(rows[0]?.CompanyId) ?? '',
  };
}

function channelCompanyId(row: { CompanyId?: unknown }): string | null {
  return normalizeLooseOptionalText(row.CompanyId) ?? null;
}

/** Invite/CreateChannel member ids must exist and match the channel company when scoped. */
async function assertInviteeAllowed(userId: string, companyId: string | null): Promise<void> {
  let home: UserHomeCompany;
  try {
    home = await loadUserHomeCompany(userId);
  } catch {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Channel members must be existing users',
    });
  }
  if (!home.found) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Channel members must be existing users',
    });
  }
  if (companyId != null && companyId !== '' && home.companyId !== companyId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Channel members must belong to the channel company',
    });
  }
}

function isDeletedRow(row: { DeletedAt?: Date | string | number | null }): boolean {
  const deletedAt = row.DeletedAt;
  if (deletedAt == null || deletedAt === '') return false;
  if (deletedAt instanceof Date) return !Number.isNaN(deletedAt.getTime());
  return true;
}

function isUniqueConstraintError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message: unknown }).message)
        : String(err);
  return /unique constraint|unique index|duplicate key|duplicate entry|UNIQUE constraint failed/i.test(msg);
}

function chatPairCondition(pairKey: string, companyId: string | null): QueryCondition<Channel> {
  if (companyId == null || companyId === '') {
    return { And: [['ChatPairKey', '=', pairKey], ['CompanyId', 'is', null]] } as QueryCondition<Channel>;
  }
  return { And: [['ChatPairKey', '=', pairKey], ['CompanyId', '=', companyId]] } as QueryCondition<Channel>;
}

async function loadChannelRow(channelId: string): Promise<Channel> {
  const rows = await Channel.sudo(
    () =>
      Channel.Search({ And: [['Id', '=', channelId]] }, {
        fields: ['Id', 'Name', 'ChannelType', 'CompanyId', 'ChatPairKey', 'Active', 'DeletedAt'],
        limit: 1,
        withDeleted: true,
      }),
    { hint: 'message.Channel.lifecycle.load' }
  );
  if (rows.length === 0 || isDeletedRow(rows[0] as Channel & { DeletedAt?: unknown })) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Channel not found',
    });
  }
  return rows[0] as Channel;
}

/**
 * Company-scoped channels are only joinable when the session active company matches.
 * Null-company channels stay globally joinable (membership still gates browse).
 */
function assertJoinCompanyAllowed(channel: Channel): void {
  const required = channelCompanyId(channel);
  if (required == null) return;
  const active = sessionCompanyId();
  if (active !== required) {
    throw newMessageError({
      code: MessageErrCode.PERMISSION_DENIED,
      message: 'Join requires the channel company as the active company',
    }).withGrpcCode(GrpcCode.PermissionDenied);
  }
}

async function assertCallerIsMember(channelId: string, userId: string): Promise<void> {
  const rows = await withPermissionGraphBypass(async () =>
    ChannelMember.sudo(
      () =>
        ChannelMember.Search(
          { And: [['ChannelId', '=', channelId], ['UserId', '=', userId]] },
          { fields: ['Id'], limit: 1 }
        ),
      { hint: 'message.Channel.lifecycle.assertMember' }
    )
  );
  if (rows.length === 0) {
    throw newMessageError({
      code: MessageErrCode.PERMISSION_DENIED,
      message: 'Caller is not a member of this Channel',
    }).withGrpcCode(GrpcCode.PermissionDenied);
  }
}

async function loadCallerMembership(
  channelId: string,
  userId: string
): Promise<{ Id: string; Role: ChannelMemberRole } | null> {
  const rows = await withPermissionGraphBypass(async () =>
    ChannelMember.sudo(
      () =>
        ChannelMember.Search(
          { And: [['ChannelId', '=', channelId], ['UserId', '=', userId]] },
          { fields: ['Id', 'Role'], limit: 1 }
        ),
      { hint: 'message.Channel.lifecycle.loadCallerMembership' }
    )
  );
  const row = rows[0] as ChannelMember | undefined;
  const id = String(row?.Id || '').trim();
  if (!row || !id) return null;
  return { Id: id, Role: normalizeChannelMemberRole(row.Role) };
}

async function assertCallerIsOwner(channelId: string, userId: string): Promise<void> {
  const membership = await loadCallerMembership(channelId, userId);
  if (!membership) {
    throw newMessageError({
      code: MessageErrCode.PERMISSION_DENIED,
      message: 'Caller is not a member of this Channel',
    }).withGrpcCode(GrpcCode.PermissionDenied);
  }
  if (membership.Role !== 'owner') {
    throw newMessageError({
      code: MessageErrCode.PERMISSION_DENIED,
      message: 'Kick requires ChannelMember.Role=owner',
    }).withGrpcCode(GrpcCode.PermissionDenied);
  }
}

function memberScopeCondition(channelId: string, excludeUserId?: string): { And: unknown[] } {
  const and: unknown[] = [['ChannelId', '=', channelId]];
  if (excludeUserId) and.push(['UserId', '!=', excludeUserId]);
  return { And: and };
}

async function sudoChannelMemberSearch<T>(
  hint: string,
  search: () => Promise<T>
): Promise<T> {
  return await withPermissionGraphBypass(async () => ChannelMember.sudo(search, { hint }));
}

async function channelHasActiveOwner(channelId: string, excludeUserId?: string): Promise<boolean> {
  const and = memberScopeCondition(channelId, excludeUserId).And.concat([['Role', '=', 'owner']]);
  const rows = (await sudoChannelMemberSearch('message.Channel.lifecycle.hasOwner', () =>
    ChannelMember.Search({ And: and } as never, { fields: ['Id'], limit: 1 })
  )) as ChannelMember[];
  return rows.length > 0;
}

async function channelActiveMemberCount(channelId: string, excludeUserId?: string): Promise<number> {
  return Number(
    await sudoChannelMemberSearch('message.Channel.lifecycle.memberCount', () =>
      ChannelMember.Count(memberScopeCondition(channelId, excludeUserId) as never)
    )
  );
}

async function lowestActiveMemberId(channelId: string, excludeUserId?: string): Promise<string> {
  const rows = (await sudoChannelMemberSearch('message.Channel.lifecycle.lowestMember', () =>
    ChannelMember.Search(memberScopeCondition(channelId, excludeUserId) as never, {
      fields: ['Id'],
      limit: 1,
      orderBy: { field: 'Id', order: 'asc' },
    })
  )) as ChannelMember[];
  return String(rows[0]?.Id || '').trim();
}

/**
 * If the channel has members but no owner, promote the lowest-Id active member.
 * Used for Leave succession, Kick backfill of pre-Role rows, and post-Leave repair.
 */
async function ensureChannelHasOwner(channelId: string, excludeUserId?: string): Promise<void> {
  for (let attempt = 0; attempt < 8; attempt++) {
    if (await channelHasActiveOwner(channelId, excludeUserId)) return;
    if ((await channelActiveMemberCount(channelId, excludeUserId)) === 0) return;
    const nextId = await lowestActiveMemberId(channelId, excludeUserId);
    if (!nextId) return;
    await writeChannelMemberRole(nextId, 'owner');
    if (await channelHasActiveOwner(channelId, excludeUserId)) return;
  }
}

/**
 * When the sole owner leaves, promote another remaining member (lowest Id).
 */
async function promoteNextOwnerIfNeeded(channelId: string, leavingUserId: string): Promise<void> {
  const membership = await loadCallerMembership(channelId, leavingUserId);
  if (!membership || membership.Role !== 'owner') return;
  await ensureChannelHasOwner(channelId, leavingUserId);
}

/**
 * Upserts a Channel follower whose CompanyId matches the channel (not the actor session).
 * Uses companyMode=skip so invite/kick work across the remover's enabled companies.
 */
async function followAsUser(userId: string, channelId: string, companyId: string | null): Promise<void> {
  await withPermissionGraphBypass(async () => {
    await Follower.sudo(
      async () => {
        const existing = await Follower.Search(
          {
            And: [
              ['Model', '=', CHANNEL_HOST_MODEL],
              ['ResId', '=', channelId],
              ['UserId', '=', userId],
            ],
          },
          { fields: ['Id', 'CompanyId', 'DeletedAt'], limit: 20, withDeleted: true }
        );
        if (existing.length > 0) {
          for (const row of existing) {
            const id = String((row as Follower).Id || '').trim();
            if (!id) continue;
            const deleted = isDeletedRow(row as Follower & { DeletedAt?: unknown });
            const currentCompany = channelCompanyId(row as Follower);
            if (!deleted && currentCompany === companyId) continue;
            const values: Record<string, unknown> = { CompanyId: companyId };
            if (deleted) values.DeletedAt = null;
            await Follower.UpdateById(
              id,
              values as never,
              ['Id'] as never,
              deleted ? { withDeleted: true } : undefined
            );
          }
          return;
        }

        try {
          await Follower.Create(
            {
              Model: CHANNEL_HOST_MODEL,
              ResId: channelId,
              UserId: userId,
              SubtypeId: null,
              CompanyId: companyId,
            } as never,
            ['Id'] as never
          );
        } catch (err) {
          if (!isUniqueConstraintError(err)) throw err;
          const raced = await Follower.Search(
            {
              And: [
                ['Model', '=', CHANNEL_HOST_MODEL],
                ['ResId', '=', channelId],
                ['UserId', '=', userId],
              ],
            },
            { fields: ['Id', 'CompanyId', 'DeletedAt'], limit: 20, withDeleted: true }
          );
          if (raced.length === 0) throw err;
          for (const row of raced) {
            const id = String((row as Follower).Id || '').trim();
            if (!id) continue;
            const deleted = isDeletedRow(row as Follower & { DeletedAt?: unknown });
            const values: Record<string, unknown> = { CompanyId: companyId };
            if (deleted) values.DeletedAt = null;
            await Follower.UpdateById(
              id,
              values as never,
              ['Id'] as never,
              deleted ? { withDeleted: true } : undefined
            );
          }
        }
      },
      { hint: 'message.Channel.lifecycle.follow' }
    );
  });
}

async function unfollowAsUser(userId: string, channelId: string): Promise<void> {
  await withPermissionGraphBypass(async () => {
    await Follower.sudo(
      async () => {
        const rows = await Follower.Search(
          {
            And: [
              ['Model', '=', CHANNEL_HOST_MODEL],
              ['ResId', '=', channelId],
              ['UserId', '=', userId],
            ],
          },
          { fields: ['Id'], limit: 100 }
        );
        for (const row of rows) {
          const id = String((row as Follower).Id || '').trim();
          if (!id) continue;
          await Follower.DeleteById(id);
        }
      },
      { hint: 'message.Channel.lifecycle.unfollow' }
    );
  });
}

/**
 * Ensures a ChannelMember row exists for (channel, user), restoring soft-deleted rows.
 * Then Follows as that user with the channel's CompanyId.
 * `role` applies on create and on soft-delete restore (rejoin becomes that role).
 */
export async function ensureMemberAndFollow(
  channelId: string,
  userId: string,
  companyId?: string | null,
  role: ChannelMemberRole = 'member'
): Promise<void> {
  const resolvedCompanyId =
    companyId !== undefined ? companyId : channelCompanyId(await loadChannelRow(channelId));
  const resolvedRole = normalizeChannelMemberRole(role);

  await withPermissionGraphBypass(async () => {
    const existing = await ChannelMember.sudo(
      () =>
        ChannelMember.Search(
          { And: [['ChannelId', '=', channelId], ['UserId', '=', userId]] },
          { fields: ['Id', 'DeletedAt', 'Role'], limit: 1, withDeleted: true }
        ),
      { hint: 'message.Channel.lifecycle.findMember' }
    );
    if (existing.length > 0) {
      const row = existing[0] as ChannelMember & { DeletedAt?: unknown };
      const id = String(row.Id || '').trim();
      if (id && isDeletedRow(row)) {
        await writeChannelMemberRole(id, resolvedRole, { withDeleted: true });
        await ChannelMember.sudo(
          () =>
            ChannelMember.UpdateById(
              id,
              { DeletedAt: null } as never,
              ['Id'] as never,
              { withDeleted: true }
            ),
          { hint: 'message.Channel.lifecycle.restoreMember' }
        );
      }
    } else {
      try {
        await ChannelMember.sudo(
          () =>
            ChannelMember.Create(
              { ChannelId: channelId, UserId: userId, Role: resolvedRole } as never,
              ['Id'] as never
            ),
          { hint: 'message.Channel.lifecycle.createMember' }
        );
      } catch (err) {
        if (!isUniqueConstraintError(err)) throw err;
        const raced = await ChannelMember.sudo(
          () =>
            ChannelMember.Search(
              { And: [['ChannelId', '=', channelId], ['UserId', '=', userId]] },
              { fields: ['Id', 'DeletedAt'], limit: 1, withDeleted: true }
            ),
          { hint: 'message.Channel.lifecycle.createMemberRace' }
        );
        if (raced.length === 0) throw err;
        const row = raced[0] as ChannelMember & { DeletedAt?: unknown };
        const id = String(row.Id || '').trim();
        if (id && isDeletedRow(row)) {
          await writeChannelMemberRole(id, resolvedRole, { withDeleted: true });
          await ChannelMember.sudo(
            () =>
              ChannelMember.UpdateById(
                id,
                { DeletedAt: null } as never,
                ['Id'] as never,
                { withDeleted: true }
              ),
            { hint: 'message.Channel.lifecycle.createMemberRaceRestore' }
          );
        }
      }
    }
  });

  await followAsUser(userId, channelId, resolvedCompanyId);
}

async function removeMemberAndUnfollow(channelId: string, userId: string): Promise<boolean> {
  const removed = await withPermissionGraphBypass(async () => {
    const rows = await ChannelMember.sudo(
      () =>
        ChannelMember.Search(
          { And: [['ChannelId', '=', channelId], ['UserId', '=', userId]] },
          { fields: ['Id'], limit: 10 }
        ),
      { hint: 'message.Channel.lifecycle.findMemberForRemove' }
    );
    let count = 0;
    for (const row of rows) {
      const id = String((row as ChannelMember).Id || '').trim();
      if (!id) continue;
      await ChannelMember.sudo(() => ChannelMember.DeleteById(id), {
        hint: 'message.Channel.lifecycle.deleteMember',
      });
      count += 1;
    }
    return count;
  });
  if (removed === 0) return false;
  await unfollowAsUser(userId, channelId);
  return true;
}

async function returnChannel<F extends FieldSelection<Channel>>(
  channelId: string,
  fields?: F
): Promise<Channel> {
  const selection = (fields ?? [...DEFAULT_CHANNEL_LIFECYCLE_FIELDS]) as FieldSelection<Channel>;
  const rows = await Channel.sudo(
    () => Channel.Search({ And: [['Id', '=', channelId]] }, { fields: selection, limit: 1 }),
    { hint: 'message.Channel.lifecycle.return' }
  );
  if (rows.length === 0) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Channel not found after lifecycle write',
    });
  }
  return rows[0] as Channel;
}

function normalizeUserIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const id = normalizeLooseOptionalText(item) ?? '';
    if (id) out.push(id);
  }
  return [...new Set(out)];
}

type AuthUserLookup = {
  Search?: (condition: unknown, options?: unknown) => Promise<Array<{ Id?: unknown }>>;
};

/**
 * Resolve PeerUserId to a real auth.User Id (accepts Id or Username).
 * Lookup errors and empty results both reject the token.
 */
async function resolveAuthUserId(raw: string, selfCompanyId: string): Promise<string> {
  const token = normalizeLooseOptionalText(raw) ?? '';
  if (!token) return '';
  const lookup = async (condition: unknown, limit: number): Promise<Array<{ Id?: unknown }>> => {
    try {
      const rows = await Channel.sudo(
        async () => {
          const svc = dial('auth.User') as AuthUserLookup;
          if (!svc || typeof svc.Search !== 'function') return [];
          return await svc.Search(condition, { fields: ['Id'], limit });
        },
        { hint: 'message.Channel.GetOrCreateChat.resolvePeer' }
      );
      return Array.isArray(rows) ? rows : [];
    } catch {
      return [];
    }
  };
  const byId = await lookup(['Id', '=', token], 1);
  const idHit = normalizeLooseOptionalText(byId[0]?.Id) ?? '';
  if (idHit) return idHit;
  const byUsername = await lookup(['Username', '=', token], 2);
  if (byUsername.length !== 1) return '';
  const usernameHit = normalizeLooseOptionalText(byUsername[0]?.Id) ?? '';
  if (!usernameHit) return '';
  try {
    const peerHome = await loadUserHomeCompany(usernameHit);
    if (!peerHome.found || peerHome.companyId !== selfCompanyId) return '';
  } catch {
    return '';
  }
  return usernameHit;
}

export type SearchChatPeersReq = {
  Query?: string;
  Ids?: string[];
  Limit?: number;
};

export type ChatPeerDirectoryRow = {
  Id: string;
  Username: string;
  FullName: string;
  FirstName: string;
  LastName: string;
  DisplayName: string;
};

const CHAT_PEER_DIRECTORY_FIELDS = ['Id', 'Username', 'FullName', 'FirstName', 'LastName', 'DisplayName'] as const;

function normalizePeerSearchQuery(raw: string): string {
  // Queries that are only '%' (after trim) must not match every peer in the company.
  return raw.replace(/%/g, '');
}

function peerDirectoryRowMatchesQuery(row: ChatPeerDirectoryRow, query: string): boolean {
  const needle = query.toLowerCase();
  if (!needle) return false;
  for (const value of [row.Username, row.FullName, row.FirstName, row.LastName, row.DisplayName]) {
    if (value.toLowerCase().includes(needle)) return true;
  }
  return false;
}

function asDirectoryText(value: unknown): string {
  return value == null ? '' : String(value).trim();
}

/**
 * Directory lookup for chat peers. Returns public identity fields only.
 * Query/suggestion searches exclude the caller; Id lookups keep requested rows for labels.
 */
export async function searchChatPeers(req?: SearchChatPeersReq): Promise<ChatPeerDirectoryRow[]> {
  const selfId = requireSessionUserId('SearchChatPeers');
  const payload = req && typeof req === 'object' ? req : {};
  const ids = Array.isArray(payload.Ids)
    ? [...new Set(payload.Ids.map(item => normalizeLooseOptionalText(item) ?? '').filter(Boolean))].slice(0, 80)
    : [];
  const query = String(payload.Query ?? '').trim();
  const literalQuery = query ? normalizePeerSearchQuery(query) : '';
  if (query && !literalQuery) return [];
  const rawLimit = Number(payload.Limit);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 40) : 12;

  let selfHome: UserHomeCompany;
  try {
    selfHome = await loadUserHomeCompany(selfId);
  } catch {
    return [];
  }
  if (!selfHome.found || !selfHome.companyId) return [];
  const companyFilter = chatPeerCompanyCondition([selfHome.companyId]);
  let condition: unknown;
  let searchLimit = limit;
  if (ids.length > 0) {
    condition = { And: [['Id', 'in', ids], companyFilter] };
    searchLimit = ids.length;
  } else if (query) {
    const pattern = `%${literalQuery}%`;
    searchLimit = 40;
    condition = {
      And: [
        ['Id', '!=', selfId],
        {
          Or: [
            ['Username', 'ilike', pattern],
            ['FullName', 'ilike', pattern],
            ['FirstName', 'ilike', pattern],
            ['LastName', 'ilike', pattern],
          ],
        },
        companyFilter,
      ],
    };
  } else {
    condition = { And: [['Id', '!=', selfId], companyFilter] };
  }

  const rows = await Channel.sudo(
    async () => {
      const svc = dial('auth.User') as {
        Search?: (condition: unknown, options?: unknown) => Promise<Array<Record<string, unknown>>>;
      };
      if (!svc || typeof svc.Search !== 'function') return [];
      return await svc.Search(condition, {
        fields: [...CHAT_PEER_DIRECTORY_FIELDS],
        limit: searchLimit,
        orderBy: { field: 'Username', order: 'asc' },
      });
    },
    { hint: 'message.Channel.SearchChatPeers' }
  );

  const out: ChatPeerDirectoryRow[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = asDirectoryText(row?.Id);
    if (!id) continue;
    if (ids.length === 0 && id === selfId) continue;
    const item: ChatPeerDirectoryRow = {
      Id: id,
      Username: asDirectoryText(row?.Username),
      FullName: asDirectoryText(row?.FullName),
      FirstName: asDirectoryText(row?.FirstName),
      LastName: asDirectoryText(row?.LastName),
      DisplayName: asDirectoryText(row?.DisplayName),
    };
    if (literalQuery && !peerDirectoryRowMatchesQuery(item, literalQuery)) continue;
    out.push(item);
  }
  if (ids.length > 0) {
    return payload.Limit == null ? out : out.slice(0, limit);
  }
  return literalQuery ? out.slice(0, limit) : out;
}

/**
 * Get or create a private chat for the session user and PeerUserId.
 */
export async function getOrCreateChat(
  req: GetOrCreateChatReq,
  fields?: FieldSelection<Channel>
): Promise<Channel> {
  if (!req || typeof req !== 'object') {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'GetOrCreateChat requires a payload' });
  }
  const selfId = requireSessionUserId('GetOrCreateChat');
  const peerRaw = normalizeLooseOptionalText(req.PeerUserId) ?? '';
  if (!peerRaw) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'GetOrCreateChat requires PeerUserId',
    });
  }
  let selfHome: UserHomeCompany;
  try {
    selfHome = await loadUserHomeCompany(selfId);
  } catch {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'GetOrCreateChat caller company could not be resolved',
    });
  }
  if (!selfHome.found) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'GetOrCreateChat caller company could not be resolved',
    });
  }
  const peerId = await resolveAuthUserId(peerRaw, selfHome.companyId);
  if (!peerId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'GetOrCreateChat PeerUserId must be an existing user',
    });
  }
  if (peerId === selfId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'GetOrCreateChat PeerUserId must be a different user',
    });
  }
  let peerHome: UserHomeCompany;
  try {
    peerHome = await loadUserHomeCompany(peerId);
  } catch {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'GetOrCreateChat PeerUserId must belong to the same company',
    });
  }
  if (!peerHome.found || peerHome.companyId !== selfHome.companyId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'GetOrCreateChat PeerUserId must belong to the same company',
    });
  }

  const pairKey = buildChatPairKey(selfId, peerId);
  const companyId = sessionCompanyId();
  const existing = await Channel.sudo(
    () =>
      Channel.Search(chatPairCondition(pairKey, companyId), {
        fields: ['Id', 'ChannelType', 'DeletedAt', 'Active', 'CompanyId'],
        limit: 1,
        withDeleted: true,
      }),
    { hint: 'message.Channel.GetOrCreateChat.find' }
  );

  let channelId = '';
  if (existing.length > 0) {
    const row = existing[0] as Channel & { DeletedAt?: unknown };
    channelId = String(row.Id || '').trim();
    if (channelId && isDeletedRow(row)) {
      await Channel.sudo(
        () =>
          Channel.UpdateById(
            channelId,
            { DeletedAt: null, Active: true } as never,
            ['Id'] as never,
            { withDeleted: true }
          ),
        { hint: 'message.Channel.GetOrCreateChat.restore' }
      );
    }
  } else {
    try {
      const created = await Channel.sudo(
        () =>
          Channel.withSavepoint(
            () =>
              Channel.Create(
                {
                  Name: `chat:${pairKey}`,
                  ChannelType: 'chat',
                  ChatPairKey: pairKey,
                  CompanyId: companyId,
                  Active: true,
                } as never,
                ['Id'] as never
              ),
            'message_channel_get_or_create_chat'
          ),
        { hint: 'message.Channel.GetOrCreateChat.create' }
      );
      channelId = String((created as Channel).Id || '').trim();
    } catch (err) {
      // Unique race: another request created the same pair; re-load after savepoint rollback.
      const raced = await Channel.sudo(
        () =>
          Channel.Search(chatPairCondition(pairKey, companyId), {
            fields: ['Id', 'DeletedAt', 'CompanyId'],
            limit: 1,
            withDeleted: true,
          }),
        { hint: 'message.Channel.GetOrCreateChat.race' }
      );
      if (raced.length === 0) throw err;
      const row = raced[0] as Channel & { DeletedAt?: unknown };
      channelId = String(row.Id || '').trim();
      if (channelId && isDeletedRow(row)) {
        await Channel.sudo(
          () =>
            Channel.UpdateById(
              channelId,
              { DeletedAt: null, Active: true } as never,
              ['Id'] as never,
              { withDeleted: true }
            ),
          { hint: 'message.Channel.GetOrCreateChat.raceRestore' }
        );
      }
    }
  }
  if (!channelId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'GetOrCreateChat failed to resolve Channel id',
    });
  }

  await ensureMemberAndFollow(channelId, selfId, companyId);
  await ensureMemberAndFollow(channelId, peerId, companyId);
  return await returnChannel(channelId, fields);
}

/**
 * Create a channel or group with the caller as first member.
 */
export async function createChannel(
  req: CreateChannelReq,
  fields?: FieldSelection<Channel>
): Promise<Channel> {
  if (!req || typeof req !== 'object') {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'CreateChannel requires a payload' });
  }
  const selfId = requireSessionUserId('CreateChannel');
  const channelType = assertChannelType(req.ChannelType);
  if (channelType === 'chat') {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'CreateChannel ChannelType must be channel|group; use GetOrCreateChat for chat',
    });
  }
  const name = String(req.Name ?? '').trim();
  if (!name) {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'CreateChannel requires Name' });
  }

  const companyId = sessionCompanyId();
  const created = await Channel.sudo(
    () =>
      Channel.Create(
        {
          Name: name,
          ChannelType: channelType,
          Description: req.Description == null || req.Description === '' ? null : String(req.Description),
          CompanyId: companyId,
          Active: true,
        } as never,
        ['Id'] as never
      ),
    { hint: 'message.Channel.CreateChannel.create' }
  );
  const channelId = String((created as Channel).Id || '').trim();
  if (!channelId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'CreateChannel failed to create Channel',
    });
  }

  await ensureMemberAndFollow(channelId, selfId, companyId, 'owner');
  for (const uid of normalizeUserIds(req.MemberUserIds)) {
    if (uid === selfId) continue;
    await assertInviteeAllowed(uid, companyId);
    await ensureMemberAndFollow(channelId, uid, companyId, 'member');
  }
  return await returnChannel(channelId, fields);
}

/**
 * Self-join a public channel (ChannelType=channel only).
 */
export async function joinChannel(req: ChannelLifecycleIdReq, fields?: FieldSelection<Channel>): Promise<Channel> {
  if (!req || typeof req !== 'object') {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Join requires a payload' });
  }
  const selfId = requireSessionUserId('Join');
  const channelId = normalizeLooseOptionalText(req.ChannelId) ?? '';
  if (!channelId) {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Join requires ChannelId' });
  }
  const channel = await loadChannelRow(channelId);
  const channelType = String(channel.ChannelType || '').trim() as ChannelTypeLiteral;
  if (channelType !== 'channel') {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Join is only allowed for ChannelType=channel',
    });
  }
  assertJoinCompanyAllowed(channel);
  await ensureMemberAndFollow(channelId, selfId, channelCompanyId(channel));
  return await returnChannel(channelId, fields);
}

/**
 * Leave a channel (all types that allow leave; chat included).
 */
export async function leaveChannel(req: ChannelLifecycleIdReq): Promise<number> {
  if (!req || typeof req !== 'object') {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Leave requires a payload' });
  }
  const selfId = requireSessionUserId('Leave');
  const channelId = normalizeLooseOptionalText(req.ChannelId) ?? '';
  if (!channelId) {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Leave requires ChannelId' });
  }
  await loadChannelRow(channelId);
  await promoteNextOwnerIfNeeded(channelId, selfId);
  const removed = await removeMemberAndUnfollow(channelId, selfId);
  // Repair races where the promoted member left concurrently (or legacy rows had no owner).
  await ensureChannelHasOwner(channelId);
  return removed ? 1 : 0;
}

/**
 * Invite users into a channel or group (caller must already be a member).
 */
export async function inviteToChannel(req: InviteToChannelReq, fields?: FieldSelection<Channel>): Promise<Channel> {
  if (!req || typeof req !== 'object') {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Invite requires a payload' });
  }
  const selfId = requireSessionUserId('Invite');
  const channelId = normalizeLooseOptionalText(req.ChannelId) ?? '';
  if (!channelId) {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Invite requires ChannelId' });
  }
  const userIds = normalizeUserIds(req.UserIds);
  if (userIds.length === 0) {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Invite requires UserIds' });
  }
  const channel = await loadChannelRow(channelId);
  const channelType = String(channel.ChannelType || '').trim();
  if (channelType === 'chat') {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Invite is not allowed for ChannelType=chat',
    });
  }
  await assertCallerIsMember(channelId, selfId);
  const companyId = channelCompanyId(channel);
  for (const uid of userIds) {
    if (uid === selfId) continue;
    await assertInviteeAllowed(uid, companyId);
    await ensureMemberAndFollow(channelId, uid, companyId);
  }
  return await returnChannel(channelId, fields);
}

/**
 * Kick a user from a channel or group (caller must already be a member).
 */
export async function kickFromChannel(req: KickFromChannelReq): Promise<number> {
  if (!req || typeof req !== 'object') {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Kick requires a payload' });
  }
  const selfId = requireSessionUserId('Kick');
  const channelId = normalizeLooseOptionalText(req.ChannelId) ?? '';
  const targetId = normalizeLooseOptionalText(req.UserId) ?? '';
  if (!channelId || !targetId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Kick requires ChannelId and UserId',
    });
  }
  if (targetId === selfId) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Kick cannot target the caller; use Leave',
    });
  }
  const channel = await loadChannelRow(channelId);
  const channelType = String(channel.ChannelType || '').trim();
  if (channelType === 'chat') {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: 'Kick is not allowed for ChannelType=chat',
    });
  }
  // Pre-Role memberships default to member; promote lowest-Id member before the owner gate.
  await ensureChannelHasOwner(channelId);
  await assertCallerIsOwner(channelId, selfId);
  const removed = await removeMemberAndUnfollow(channelId, targetId);
  await ensureChannelHasOwner(channelId);
  return removed ? 1 : 0;
}
