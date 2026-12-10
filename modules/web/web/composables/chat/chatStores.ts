// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { inject, type InjectionKey } from 'vue';
import { createModelStore as defaultCreateModelStore } from '@/web/web/stores/registry';
import type { PostMessageReq } from '@/message/service/models/message';
import type { GetOrCreateChatReq, CreateChannelReq } from '@/message/service/models/channel';

type CreateModelStore = typeof defaultCreateModelStore;

export type ChatStoreDeps = {
  createModelStore?: CreateModelStore;
};

export type ChatChannelRow = {
  Id?: string | null;
  Name?: string | null;
  DisplayName?: string | null;
  ChannelType?: string | null;
  CompanyId?: string | null;
};

export type ChatMemberRow = {
  Id?: string | null;
  ChannelId?: string | null;
  UserId?: string | null;
  LastSeenMessageId?: string | null;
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

type ChannelStoreLike = {
  BrowseMany: (ids: string[], fields: readonly string[]) => Promise<ChatChannelRow[]>;
  GetOrCreateChat: (req: GetOrCreateChatReq, fields?: readonly string[]) => Promise<ChatChannelRow>;
  CreateChannel: (req: CreateChannelReq, fields?: readonly string[]) => Promise<ChatChannelRow>;
};

type ChannelMemberStoreLike = {
  Search: (
    condition: unknown,
    options?: { fields?: readonly string[]; limit?: number; orderBy?: unknown }
  ) => Promise<ChatMemberRow[]>;
  UpdateById: (
    id: string,
    values: { LastSeenMessageId?: string | null },
    fields?: readonly string[]
  ) => Promise<ChatMemberRow>;
};

type MessageStoreLike = {
  Post: (req: PostMessageReq, fields?: readonly string[]) => Promise<ChatMessageRow>;
  SearchByRecord: (
    model: string,
    resId: string,
    fields: readonly string[],
    options?: { limit?: number }
  ) => Promise<ChatMessageRow[]>;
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

export const GetChatChannelStoreKey: InjectionKey<typeof getChatChannelStore> = Symbol('GetChatChannelStore');
export const GetChatChannelMemberStoreKey: InjectionKey<typeof getChatChannelMemberStore> = Symbol(
  'GetChatChannelMemberStore'
);
export const GetChatMessageStoreKey: InjectionKey<typeof getChatMessageStore> = Symbol('GetChatMessageStore');

export function resolveChatChannelStore(deps?: ChatStoreDeps): ChannelStoreLike {
  return (inject(GetChatChannelStoreKey, null) ?? getChatChannelStore)(deps);
}

export function resolveChatChannelMemberStore(deps?: ChatStoreDeps): ChannelMemberStoreLike {
  return (inject(GetChatChannelMemberStoreKey, null) ?? getChatChannelMemberStore)(deps);
}

export function resolveChatMessageStore(deps?: ChatStoreDeps): MessageStoreLike {
  return (inject(GetChatMessageStoreKey, null) ?? getChatMessageStore)(deps);
}
