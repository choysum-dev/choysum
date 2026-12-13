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

export type ChatSearchByRecordOptions = SearchByRecordOptions;

type CreateModelStore = typeof defaultCreateModelStore;

export type ChatStoreDeps = {
  createModelStore?: CreateModelStore;
};

export type ChatChannelRow = {
  Id?: string | null;
  Name?: string | null;
  DisplayName?: string | null;
  ChannelType?: string | null;
  ChatPairKey?: string | null;
  CompanyId?: string | null;
  MemberCount?: number | null;
};

export type ChatMemberRow = {
  Id?: string | null;
  ChannelId?: string | null;
  UserId?: string | null;
  Role?: string | null;
  LastSeenMessageId?: string | null;
  LastInterestAt?: string | Date | number | null;
  Folded?: boolean | null;
  DisplayName?: string | null;
};

export type ChatMessageRow = {
  Id?: string | null;
  Body?: string | null;
  AuthorUid?: string | null;
  CreatedAt?: string | Date | number | null;
  Type?: string | null;
  Model?: string | null;
  ResId?: string | null;
};

export type ChatUserRow = {
  Id?: string | null;
  Username?: string | null;
  FullName?: string | null;
  FirstName?: string | null;
  LastName?: string | null;
  /** Computed chrome label when present; not used as a Search filter field. */
  DisplayName?: string | null;
};

type ChannelStoreLike = {
  BrowseMany: (ids: string[], fields: readonly string[]) => Promise<ChatChannelRow[]>;
  GetOrCreateChat: (req: GetOrCreateChatReq, fields?: readonly string[]) => Promise<ChatChannelRow>;
  CreateChannel: (req: CreateChannelReq, fields?: readonly string[]) => Promise<ChatChannelRow>;
  Join: (req: ChannelLifecycleIdReq, fields?: readonly string[]) => Promise<ChatChannelRow>;
  Leave: (req: ChannelLifecycleIdReq) => Promise<number>;
  Invite: (req: InviteToChannelReq, fields?: readonly string[]) => Promise<ChatChannelRow>;
  Kick: (req: KickFromChannelReq) => Promise<number>;
  SearchChatPeers: (req?: SearchChatPeersReq) => Promise<ChatUserRow[]>;
};

type ChannelMemberStoreLike = {
  Search: (
    condition: unknown,
    options?: { fields?: readonly string[]; limit?: number; orderBy?: unknown }
  ) => Promise<ChatMemberRow[]>;
  UpdateById: (
    id: string,
    values: {
      LastSeenMessageId?: string | null;
      LastInterestAt?: string | Date | null;
      Folded?: boolean;
    },
    fields?: readonly string[]
  ) => Promise<ChatMemberRow>;
  MarkAllSeen?: () => Promise<number>;
};

export type ChannelMemberRosterStore = ChannelMemberStoreLike & {
  ListChannelMembers?: (
    req: { ChannelId: string; Limit?: number },
    fields?: readonly string[]
  ) => Promise<ChatMemberRow[]>;
};

/** Narrows the channel member store for optional ListChannelMembers RPC. */
export function asChannelMemberRosterStore(store: ChannelMemberStoreLike): ChannelMemberRosterStore {
  return store as ChannelMemberRosterStore;
}

type MessageStoreLike = {
  Post: (req: PostMessageReq, fields?: readonly string[]) => Promise<ChatMessageRow>;
  SearchByRecord: (
    model: string,
    resId: string,
    fields: readonly string[],
    options?: ChatSearchByRecordOptions
  ) => Promise<ChatMessageRow[]>;
};

type UserStoreLike = {
  BrowseMany: (ids: string[], fields: readonly string[]) => Promise<ChatUserRow[]>;
  Search: (
    condition: unknown,
    options?: { fields?: readonly string[]; limit?: number; orderBy?: unknown }
  ) => Promise<ChatUserRow[]>;
};

function createStore(modelName: string, deps?: ChatStoreDeps) {
  const create = deps?.createModelStore ?? defaultCreateModelStore;
  return create(modelName);
}

export function getChatChannelStore(deps?: ChatStoreDeps): ChannelStoreLike {
  return createStore('message.Channel', deps) as unknown as ChannelStoreLike;
}

export function getChatChannelMemberStore(deps?: ChatStoreDeps): ChannelMemberStoreLike {
  return createStore('message.ChannelMember', deps) as unknown as ChannelMemberStoreLike;
}

export function getChatMessageStore(deps?: ChatStoreDeps): MessageStoreLike {
  return createStore('message.Message', deps) as unknown as MessageStoreLike;
}

export function getChatUserStore(deps?: ChatStoreDeps): UserStoreLike {
  return createStore('auth.User', deps) as unknown as UserStoreLike;
}

export const GetChatChannelStoreKey: InjectionKey<typeof getChatChannelStore> = Symbol('GetChatChannelStore');
export const GetChatChannelMemberStoreKey: InjectionKey<typeof getChatChannelMemberStore> = Symbol(
  'GetChatChannelMemberStore'
);
export const GetChatMessageStoreKey: InjectionKey<typeof getChatMessageStore> = Symbol('GetChatMessageStore');
export const GetChatUserStoreKey: InjectionKey<typeof getChatUserStore> = Symbol('GetChatUserStore');

export function resolveChatChannelStore(deps?: ChatStoreDeps): ChannelStoreLike {
  return (inject(GetChatChannelStoreKey, null) ?? getChatChannelStore)(deps);
}

export function resolveChatChannelMemberStore(deps?: ChatStoreDeps): ChannelMemberStoreLike {
  return (inject(GetChatChannelMemberStoreKey, null) ?? getChatChannelMemberStore)(deps);
}

export function resolveChatMessageStore(deps?: ChatStoreDeps): MessageStoreLike {
  return (inject(GetChatMessageStoreKey, null) ?? getChatMessageStore)(deps);
}

export function resolveChatUserStore(deps?: ChatStoreDeps): UserStoreLike {
  return (inject(GetChatUserStoreKey, null) ?? getChatUserStore)(deps);
}
