// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { inject, type InjectionKey } from 'vue';
import type { SearchByRecordOptions } from '@/core/service';
import { createModelStore as defaultCreateModelStore } from '@/web/web/stores/registry';
import type { PostMessageReq } from '@/message/service/models/message';
import type {
  GetOrCreateChatReq,
  CreateChannelReq,
  SearchChatPeersReq,
  ChannelLifecycleIdReq,
  InviteToChannelReq,
  KickFromChannelReq,
} from '@/message/service/models/channel';

export type MessagePanelSearchByRecordOptions = SearchByRecordOptions;

type CreateModelStore = typeof defaultCreateModelStore;

export type MessagePanelStoreDeps = {
  createModelStore?: CreateModelStore;
};

export type MessagePanelChannelRow = {
  Id?: string | null;
  Name?: string | null;
  DisplayName?: string | null;
  ChannelType?: string | null;
  ChatPairKey?: string | null;
  CompanyId?: string | null;
  MemberCount?: number | null;
};

export type MessagePanelMemberRow = {
  Id?: string | null;
  ChannelId?: string | null;
  UserId?: string | null;
  Role?: string | null;
  LastSeenMessageId?: string | null;
  LastInterestAt?: string | Date | number | null;
  Folded?: boolean | null;
  DisplayName?: string | null;
};

export type MessagePanelMessageRow = {
  Id?: string | null;
  Body?: string | null;
  AuthorUid?: string | null;
  CreatedAt?: string | Date | number | null;
  Type?: string | null;
  Model?: string | null;
  ResId?: string | null;
};

export type MessagePanelUserRow = {
  Id?: string | null;
  Username?: string | null;
  FullName?: string | null;
  FirstName?: string | null;
  LastName?: string | null;
  /** Computed chrome label when present; not used as a Search filter field. */
  DisplayName?: string | null;
};

type ChannelStoreLike = {
  BrowseMany: (ids: string[], fields: readonly string[]) => Promise<MessagePanelChannelRow[]>;
  GetOrCreateChat: (req: GetOrCreateChatReq, fields?: readonly string[]) => Promise<MessagePanelChannelRow>;
  CreateChannel: (req: CreateChannelReq, fields?: readonly string[]) => Promise<MessagePanelChannelRow>;
  Join: (req: ChannelLifecycleIdReq, fields?: readonly string[]) => Promise<MessagePanelChannelRow>;
  Leave: (req: ChannelLifecycleIdReq) => Promise<number>;
  Invite: (req: InviteToChannelReq, fields?: readonly string[]) => Promise<MessagePanelChannelRow>;
  Kick: (req: KickFromChannelReq) => Promise<number>;
  SearchChatPeers: (req?: SearchChatPeersReq) => Promise<MessagePanelUserRow[]>;
};

type ChannelMemberStoreLike = {
  Search: (
    condition: unknown,
    options?: { fields?: readonly string[]; limit?: number; orderBy?: unknown }
  ) => Promise<MessagePanelMemberRow[]>;
  UpdateById: (
    id: string,
    values: {
      LastSeenMessageId?: string | null;
      LastInterestAt?: string | Date | null;
      Folded?: boolean;
    },
    fields?: readonly string[]
  ) => Promise<MessagePanelMemberRow>;
  MarkAllSeen?: () => Promise<number>;
};

/** Narrows the channel member store for optional ListChannelMembers RPC. */
export function asChannelMemberRosterStore(store: ChannelMemberStoreLike) {
  return store as ChannelMemberStoreLike & {
    ListChannelMembers?: (req: { ChannelId: string; Limit?: number }, fields?: readonly string[]) => Promise<MessagePanelMemberRow[]>;
  };
}

type MessageStoreLike = {
  Post: (req: PostMessageReq, fields?: readonly string[]) => Promise<MessagePanelMessageRow>;
  SearchByRecord: (
    model: string,
    resId: string,
    fields: readonly string[],
    options?: MessagePanelSearchByRecordOptions
  ) => Promise<MessagePanelMessageRow[]>;
};

type UserStoreLike = {
  BrowseMany: (ids: string[], fields: readonly string[]) => Promise<MessagePanelUserRow[]>;
  Search: (
    condition: unknown,
    options?: { fields?: readonly string[]; limit?: number; orderBy?: unknown }
  ) => Promise<MessagePanelUserRow[]>;
};

function createStore(modelName: string, deps?: MessagePanelStoreDeps) {
  const create = deps?.createModelStore ?? defaultCreateModelStore;
  return create(modelName);
}

export function getMessagePanelChannelStore(deps?: MessagePanelStoreDeps): ChannelStoreLike {
  return createStore('message.Channel', deps) as unknown as ChannelStoreLike;
}

export function getMessagePanelChannelMemberStore(deps?: MessagePanelStoreDeps): ChannelMemberStoreLike {
  return createStore('message.ChannelMember', deps) as unknown as ChannelMemberStoreLike;
}

export function getMessagePanelMessageStore(deps?: MessagePanelStoreDeps): MessageStoreLike {
  return createStore('message.Message', deps) as unknown as MessageStoreLike;
}

export function getMessagePanelUserStore(deps?: MessagePanelStoreDeps): UserStoreLike {
  return createStore('auth.User', deps) as unknown as UserStoreLike;
}

export const GetMessagePanelChannelStoreKey: InjectionKey<typeof getMessagePanelChannelStore> =
  Symbol('GetMessagePanelChannelStore');
export const GetMessagePanelChannelMemberStoreKey: InjectionKey<typeof getMessagePanelChannelMemberStore> = Symbol(
  'GetMessagePanelChannelMemberStore'
);
export const GetMessagePanelMessageStoreKey: InjectionKey<typeof getMessagePanelMessageStore> =
  Symbol('GetMessagePanelMessageStore');
export const GetMessagePanelUserStoreKey: InjectionKey<typeof getMessagePanelUserStore> =
  Symbol('GetMessagePanelUserStore');

export function resolveMessagePanelChannelStore(deps?: MessagePanelStoreDeps): ChannelStoreLike {
  return (inject(GetMessagePanelChannelStoreKey, null) ?? getMessagePanelChannelStore)(deps);
}

export function resolveMessagePanelChannelMemberStore(deps?: MessagePanelStoreDeps): ChannelMemberStoreLike {
  return (inject(GetMessagePanelChannelMemberStoreKey, null) ?? getMessagePanelChannelMemberStore)(deps);
}

export function resolveMessagePanelMessageStore(deps?: MessagePanelStoreDeps): MessageStoreLike {
  return (inject(GetMessagePanelMessageStoreKey, null) ?? getMessagePanelMessageStore)(deps);
}

export function resolveMessagePanelUserStore(deps?: MessagePanelStoreDeps): UserStoreLike {
  return (inject(GetMessagePanelUserStoreKey, null) ?? getMessagePanelUserStore)(deps);
}
