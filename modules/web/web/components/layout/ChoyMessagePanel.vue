<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div
    v-if="caps.message"
    data-testid="message-panel-engine"
    data-anchor="choy.message-panel"
    :class="props.class"
  >
    <ChoySheet v-if="isAuthenticated" v-model:open="open" :modal="false">
      <ChoySheetTrigger as-child>
        <button
          type="button"
          class="relative inline-flex size-control shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-sm font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
          :class="open ? 'bg-accent text-accent-foreground' : ''"
          :aria-label="triggerAriaLabel"
          :aria-expanded="open"
          data-test="message-panel-trigger"
        >
          <MessageSquare class="size-4" aria-hidden="true" />
          <span
            v-if="unreadThreadCount > 0"
            class="absolute end-0 top-0 min-w-4 rounded-full bg-danger px-1 text-center text-[10px] leading-4 text-white"
            data-test="message-panel-unread-badge"
            aria-hidden="true"
          >
            {{ unreadThreadCount > 99 ? '99+' : unreadThreadCount }}
          </span>
        </button>
      </ChoySheetTrigger>
      <ChoySheetContent
        side="right"
        :show-overlay="false"
        class="choy-message-panel flex w-[min(30rem,100vw)] flex-col gap-0 overflow-hidden border-s border-border bg-background p-0 sm:max-w-[30rem]"
        @keydown.capture="onPanelKeydown"
      >
        <ChoySheetHeader
          v-if="!selectedChannelId && !selectedDiscussion"
          class="space-y-0 border-b border-border/70 px-3 py-2.5 text-start"
        >
          <div class="flex items-center gap-2">
            <ChoySheetTitle class="text-sm font-semibold tracking-tight">{{ _t('Messages') }}</ChoySheetTitle>
            <ChoySheetDescription class="sr-only">
              {{ _t('Open chats, channels, and discussions without leaving your page') }}
            </ChoySheetDescription>
            <div class="ms-auto flex items-center gap-1">
              <button
                v-if="unreadThreadCount > 0"
                type="button"
                class="rounded-md border-0 bg-transparent px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                data-test="message-panel-mark-all-read"
                @click="markAllRead"
              >
                {{ _t('Mark all read') }}
              </button>
              <ChoySheetClose
                class="inline-flex size-control shrink-0 items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground"
                :aria-label="_t('Close')"
                data-test="message-panel-close"
              >
                <X class="size-4" />
              </ChoySheetClose>
            </div>
          </div>
        </ChoySheetHeader>
        <template v-else>
          <ChoySheetTitle class="sr-only">
            {{ selectedSession?.label || _t('Conversation') }}
          </ChoySheetTitle>
          <ChoySheetDescription class="sr-only">
            {{ _t('Open chats, channels, and discussions without leaving your page') }}
          </ChoySheetDescription>
        </template>

        <!-- Session list / people picker (single column until a thread is open) -->
        <div
          v-if="!selectedChannelId && !selectedDiscussion"
          class="flex min-h-0 flex-1 flex-row"
          data-test="message-panel-messages-pane"
        >
          <div
            class="flex w-[4.5rem] shrink-0 flex-col gap-0.5 overflow-visible border-e border-border/70 p-1"
            data-test="message-panel-sections"
            role="tablist"
            aria-orientation="vertical"
            @keydown="onSectionKeydown"
          >
            <button
              v-if="caps.channels"
              type="button"
              role="tab"
              class="flex w-full flex-col items-center gap-0.5 whitespace-nowrap rounded-md px-1 py-1.5 text-center text-[10px] leading-tight"
              :class="panelSection === 'chats' ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted/70'"
              :aria-selected="panelSection === 'chats'"
              :tabindex="panelSection === 'chats' ? 0 : -1"
              :aria-controls="sectionBodyPanelId"
              id="message-panel-section-tab-chats"
              :aria-label="sectionAriaLabel(_t('Chats'), unreadChatsCount)"
              data-test="message-panel-section-chats"
              @click="onSelectPanelSection('chats')"
            >
              <span class="relative inline-flex">
                <MessageSquare class="size-4" aria-hidden="true" />
                <span
                  v-if="unreadChatsCount > 0"
                  class="absolute -end-1.5 -top-1 min-w-3.5 rounded-full bg-danger px-0.5 text-center text-[9px] font-medium leading-3.5 text-white"
                  data-test="message-panel-section-chats-badge"
                >
                  {{ unreadChatsCount > 99 ? '99+' : unreadChatsCount }}
                </span>
              </span>
              {{ _t('Chats') }}
            </button>
            <button
              v-if="caps.channels"
              type="button"
              role="tab"
              class="flex w-full flex-col items-center gap-0.5 whitespace-nowrap rounded-md px-1 py-1.5 text-center text-[10px] leading-tight"
              :class="panelSection === 'channels' ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted/70'"
              :aria-selected="panelSection === 'channels'"
              :tabindex="panelSection === 'channels' ? 0 : -1"
              :aria-controls="sectionBodyPanelId"
              id="message-panel-section-tab-channels"
              :aria-label="sectionAriaLabel(_t('Channels'), unreadChannelsCount)"
              data-test="message-panel-section-channels"
              @click="onSelectPanelSection('channels')"
            >
              <span class="relative inline-flex">
                <Hash class="size-4" aria-hidden="true" />
                <span
                  v-if="unreadChannelsCount > 0"
                  class="absolute -end-1.5 -top-1 min-w-3.5 rounded-full bg-danger px-0.5 text-center text-[9px] font-medium leading-3.5 text-white"
                  data-test="message-panel-section-channels-badge"
                >
                  {{ unreadChannelsCount > 99 ? '99+' : unreadChannelsCount }}
                </span>
              </span>
              {{ _t('Channels') }}
            </button>
            <button
              type="button"
              role="tab"
              class="flex w-full flex-col items-center gap-0.5 whitespace-nowrap rounded-md px-1 py-1.5 text-center text-[10px] leading-tight"
              :class="panelSection === 'comments' ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted/70'"
              :aria-selected="panelSection === 'comments'"
              :tabindex="panelSection === 'comments' ? 0 : -1"
              :aria-controls="sectionBodyPanelId"
              id="message-panel-section-tab-comments"
              :aria-label="sectionAriaLabel(_t('Comments'), unreadCommentsCount)"
              data-test="message-panel-section-comments"
              @click="showCommentsSection"
            >
              <span class="relative inline-flex">
                <MessageCircle class="size-4" aria-hidden="true" />
                <span
                  v-if="unreadCommentsCount > 0"
                  class="absolute -end-1.5 -top-1 min-w-3.5 rounded-full bg-danger px-0.5 text-center text-[9px] font-medium leading-3.5 text-white"
                  data-test="message-panel-section-comments-badge"
                >
                  {{ unreadCommentsCount > 99 ? '99+' : unreadCommentsCount }}
                </span>
              </span>
              {{ _t('Comments') }}
            </button>
          </div>
          <div class="flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            v-if="panelSection === 'chats' && caps.channels && showOpenDirectMessage"
            class="flex items-center justify-between gap-2 px-3 py-2"
          >
            <span class="text-xs font-medium text-muted-foreground">{{ _t('New chat') }}</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              class="h-7 rounded-full px-2.5 text-xs"
              data-test="message-panel-open-cancel"
              @click="closePeoplePicker"
            >
              {{ _t('Cancel') }}
            </Button>
          </div>
          <div
            v-else-if="panelSection === 'channels' && caps.channels && showCreateChannel"
            class="flex items-center justify-between gap-2 px-3 py-2"
          >
            <span class="text-xs font-medium text-muted-foreground">{{ _t('New channel') }}</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              class="h-7 rounded-full px-2.5 text-xs"
              data-test="message-panel-create-cancel"
              @click="closeCreateChannel"
            >
              {{ _t('Cancel') }}
            </Button>
          </div>

          <!-- People picker (mutually exclusive with session empty state) -->
          <div
            v-if="showOpenDirectMessage && panelSection === 'chats'"
            id="message-panel-section-body-open"
            role="tabpanel"
            aria-labelledby="message-panel-section-tab-chats"
            class="flex min-h-0 flex-1 flex-col"
            data-test="message-panel-open-form"
          >
            <div class="shrink-0 space-y-2 px-3 pb-2">
              <Input
                id="chat-peer-query"
                name="chat-peer-query"
                ref="peerQueryInput"
                v-model="peerQuery"
                class="[unicode-bidi:plaintext]"
                :placeholder="_t('Search people…')"
                data-test="message-panel-peer-query"
                :disabled="opening"
                @update:model-value="onPeerQueryInput"
              />
            </div>
            <div v-if="searchingPeers" class="flex flex-1 items-start justify-center px-3 py-4">
              <ChoySpinner :label="_t('Searching…')" />
            </div>
            <div
              v-else-if="peerCandidates.length > 0"
              class="min-h-0 flex-1 overflow-y-auto border-t border-border/70 px-2 py-2"
              data-test="message-panel-peer-results"
            >
              <p
                v-if="!peerQuery.trim()"
                class="m-0 px-2 py-1 text-[11px] font-medium text-muted-foreground"
              >
                {{ _t('Suggested people') }}
              </p>
              <button
                v-for="peer in peerCandidates"
                :key="peer.id"
                type="button"
                class="mb-0.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start hover:bg-muted/80"
                :data-test="`message-panel-peer-${peer.id}`"
                :disabled="opening"
                @click="onPickPeer(peer.id)"
              >
                <Avatar class="size-7 shrink-0">
                  <AvatarFallback class="bg-muted text-[10px] font-medium">
                    {{ initialsFromLabel(peer.label) }}
                  </AvatarFallback>
                </Avatar>
                <span class="min-w-0 flex-1">
                  <span class="flex items-center gap-2">
                    <span class="min-w-0 flex-1 truncate text-sm font-medium"><bdi>{{ peer.label }}</bdi></span>
                    <span
                      v-if="peer.existingChat"
                      class="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                      data-test="message-panel-peer-existing"
                    >
                      {{ _t('Already chatting') }}
                    </span>
                  </span>
                  <span
                    v-if="shouldShowPeerUsername(peer.label, peer.username)"
                    class="block truncate text-[11px] text-muted-foreground"
                  >
                    <bdi dir="ltr">@{{ peer.username }}</bdi>
                  </span>
                </span>
              </button>
            </div>
            <p
              v-else-if="peerQuery.trim()"
              class="m-0 px-3 py-2 text-xs text-muted-foreground"
              data-test="message-panel-peer-empty"
            >
              {{
                peerHitSelfOnly
                  ? _t('You cannot start a chat with yourself')
                  : _t('No other people found')
              }}
            </p>
            <p v-else class="m-0 px-3 py-2 text-xs text-muted-foreground">
              {{ _t('Type a name or username to find a teammate') }}
            </p>
          </div>

          <!-- Create channel / group -->
          <div
            v-else-if="showCreateChannel && panelSection === 'channels'"
            id="message-panel-section-body-create"
            role="tabpanel"
            aria-labelledby="message-panel-section-tab-channels"
            class="flex min-h-0 flex-1 flex-col"
            data-test="message-panel-create-form"
          >
            <form class="flex min-h-0 flex-1 flex-col" @submit.prevent="onSubmitCreateChannel">
              <div class="shrink-0 space-y-2 px-3 pb-2">
                <Input
                  id="chat-create-name"
                  name="chat-create-name"
                  v-model="createChannelName"
                  class="[unicode-bidi:plaintext]"
                  :placeholder="_t('Channel name')"
                  data-test="message-panel-create-name"
                  :disabled="opening"
                />
                <div
                  class="flex items-center gap-1"
                  role="group"
                  :aria-label="_t('Channel type')"
                  data-test="message-panel-create-type"
                >
                  <button
                    type="button"
                    class="rounded-full px-2.5 py-1 text-[11px]"
                    :class="
                      createChannelType === 'channel'
                        ? 'bg-primary/10 font-medium text-primary'
                        : 'text-muted-foreground hover:bg-muted/70'
                    "
                    data-test="message-panel-create-type-channel"
                    :aria-pressed="createChannelType === 'channel'"
                    @click="createChannelType = 'channel'"
                  >
                    {{ _t('Channel') }}
                  </button>
                  <button
                    type="button"
                    class="rounded-full px-2.5 py-1 text-[11px]"
                    :class="
                      createChannelType === 'group'
                        ? 'bg-primary/10 font-medium text-primary'
                        : 'text-muted-foreground hover:bg-muted/70'
                    "
                    data-test="message-panel-create-type-group"
                    :aria-pressed="createChannelType === 'group'"
                    @click="createChannelType = 'group'"
                  >
                    {{ _t('Group') }}
                  </button>
                </div>
                <Input
                  id="chat-create-member-query"
                  name="chat-create-member-query"
                  v-model="peerQuery"
                  class="[unicode-bidi:plaintext]"
                  :placeholder="_t('Add people (optional)…')"
                  data-test="message-panel-create-member-query"
                  :disabled="opening"
                  @update:model-value="onPeerQueryInput"
                />
              </div>
              <div
                v-if="createMemberIds.length > 0"
                class="flex flex-wrap gap-1 px-3 pb-2"
                data-test="message-panel-create-selected"
              >
                <button
                  v-for="id in createMemberIds"
                  :key="id"
                  type="button"
                  class="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary"
                  :data-test="`message-panel-create-selected-${id}`"
                  @click="toggleCreateMember(id)"
                >
                  <bdi>{{ selectedPeerLabel(id) }}</bdi>
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-2" data-test="message-panel-create-member-results">
                <button
                  v-for="peer in peerCandidates"
                  :key="peer.id"
                  type="button"
                  class="mb-0.5 flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-start hover:bg-muted/60"
                  :class="createMemberIds.includes(peer.id) ? 'bg-primary/5' : ''"
                  :data-test="`message-panel-create-member-${peer.id}`"
                  :aria-pressed="createMemberIds.includes(peer.id)"
                  @click="toggleCreateMember(peer.id)"
                >
                  <Avatar class="size-7 shrink-0">
                    <AvatarFallback class="bg-muted text-[10px] font-medium">
                      {{ initialsFromLabel(peer.label) }}
                    </AvatarFallback>
                  </Avatar>
                  <span class="min-w-0 flex-1 truncate text-sm"><bdi>{{ peer.label }}</bdi></span>
                  <span
                    v-if="createMemberIds.includes(peer.id)"
                    class="shrink-0 text-[10px] font-medium text-primary"
                  >
                    {{ _t('Selected') }}
                  </span>
                </button>
              </div>
              <div class="shrink-0 border-t border-border/70 p-3">
                <Button
                  type="submit"
                  class="w-full"
                  :disabled="opening || !createChannelName.trim()"
                  data-test="message-panel-create-submit"
                >
                  {{ opening ? _t('Creating…') : _t('Create') }}
                </Button>
              </div>
            </form>
          </div>

          <!-- Session list -->
          <div
            v-else-if="panelSection !== 'comments'"
            id="message-panel-section-body-sessions"
            role="tabpanel"
            :aria-labelledby="sessionListTabpanelLabelId"
            class="flex min-h-0 flex-1 flex-col"
            data-test="message-panel-session-list"
          >
            <div class="flex shrink-0 items-center gap-1.5 px-2 pt-2" data-test="message-panel-session-filter-wrap">
              <Input
                id="message-panel-session-filter"
                name="message-panel-session-filter"
                v-model="sessionFilter"
                class="h-8 min-w-0 flex-1 [unicode-bidi:plaintext]"
                :placeholder="_t('Filter conversations…')"
                data-test="message-panel-session-filter"
              />
              <Button
                v-if="panelSection === 'chats'"
                type="button"
                size="icon-sm"
                variant="ghost"
                class="size-8 shrink-0 rounded-md"
                data-test="message-panel-open-new"
                :aria-label="_t('New chat')"
                :title="_t('New chat')"
                @click="openPeoplePicker"
              >
                <Plus class="size-4" />
              </Button>
              <Button
                v-else-if="panelSection === 'channels'"
                type="button"
                size="icon-sm"
                variant="ghost"
                class="size-8 shrink-0 rounded-md"
                data-test="message-panel-create-channel"
                :aria-label="_t('New channel')"
                :title="_t('New channel')"
                @click="openCreateChannel"
              >
                <Plus class="size-4" />
              </Button>
            </div>
            <div class="flex shrink-0 items-center gap-1 px-2 py-2" role="group" :aria-label="_t('Unread only')">
              <button
                type="button"
                class="rounded-full px-2 py-0.5 text-[11px]"
                :class="!unreadOnly ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted/70'"
                data-test="message-panel-filter-all"
                :aria-pressed="!unreadOnly"
                @click="unreadOnly = false"
              >
                {{ _t('All') }}
              </button>
              <button
                type="button"
                class="rounded-full px-2 py-0.5 text-[11px]"
                :class="unreadOnly ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted/70'"
                data-test="message-panel-unread-only"
                :aria-pressed="unreadOnly"
                @click="unreadOnly = true"
              >
                {{ _t('Unread') }}
              </button>
            </div>
            <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
              <div v-if="loadingSessions && !sessionsLoaded" class="flex justify-center py-8">
                <ChoySpinner :label="_t('Loading...')" />
              </div>
              <div
                v-else-if="sectionSessions.length === 0"
                class="flex flex-col items-center gap-4 px-4 py-10"
                data-test="message-panel-session-empty"
              >
                <ChoyEmpty
                  class="w-full border-none p-0"
                  :title="panelSection === 'channels' ? _t('No channels yet') : _t('No conversations yet')"
                  :description="panelSection === 'channels' ? _t('Channels you belong to show up here.') : _t('Start a new chat to message a teammate.')"
                />
                <Button
                  v-if="panelSection === 'chats'"
                  type="button"
                  size="sm"
                  class="gap-1"
                  data-test="message-panel-empty-cta"
                  @click="openPeoplePicker"
                >
                  <Plus class="size-3.5" />
                  {{ _t('New chat') }}
                </Button>
                <Button
                  v-else-if="panelSection === 'channels'"
                  type="button"
                  size="sm"
                  class="gap-1"
                  data-test="message-panel-empty-create-channel"
                  @click="openCreateChannel"
                >
                  <Plus class="size-3.5" />
                  {{ _t('New channel') }}
                </Button>
              </div>
              <div
                v-else-if="filteredSessions.length === 0"
                class="px-3 py-8 text-center text-xs text-muted-foreground"
                data-test="message-panel-session-filter-empty"
              >
                {{ _t('No matching conversations') }}
              </div>
              <div
                v-for="item in filteredSessions"
                :key="item.memberId"
                class="group relative mb-0.5 flex w-full items-start rounded-md transition-colors hover:bg-muted/60"
                :class="item.unread ? 'bg-primary/5' : ''"
              >
              <button
                type="button"
                class="flex min-w-0 flex-1 items-center gap-2 rounded-md border-0 bg-transparent px-1.5 py-1 text-start"
                :data-test="`message-panel-session-${item.channelId}`"
                @click="selectSession(item.channelId)"
              >
                <Avatar class="size-8 shrink-0">
                  <AvatarFallback class="bg-muted text-[11px] font-semibold">
                    {{ initialsFromLabel(item.label) }}
                  </AvatarFallback>
                </Avatar>
                <span class="min-w-0 flex-1">
                  <span class="flex items-center gap-2">
                    <span
                      class="min-w-0 flex-1 truncate text-sm leading-5 text-foreground"
                      :class="item.unread ? 'font-semibold' : 'font-medium'"
                    >
                      <bdi>{{ item.label }}</bdi>
                    </span>
                    <span
                      v-if="item.lastMessageAt"
                      class="shrink-0 text-[10px] tabular-nums text-muted-foreground group-hover:invisible group-focus-within:invisible"
                    >
                      {{ sessionTimeText(item.lastMessageAt) }}
                    </span>
                  </span>
                  <span class="flex items-center gap-2">
                    <span
                      class="min-w-0 flex-1 truncate text-xs leading-4 text-muted-foreground"
                      :class="item.unread ? 'font-medium text-foreground/80' : ''"
                    >
                      <bdi>{{ sessionPreviewText(item) }}</bdi>
                    </span>
                    <span
                      v-if="item.unread"
                      class="size-2.5 shrink-0 rounded-full bg-danger group-hover:invisible group-focus-within:invisible"
                      data-test="message-panel-session-unread-dot"
                      :aria-label="_t('Unread')"
                    />
                  </span>
                </span>
              </button>
              <div
                v-if="item.unread && item.lastMessageId"
                class="absolute end-1 top-1.5 hidden items-center group-hover:flex group-focus-within:flex [@media(hover:none)]:flex"
              >
                <button
                  type="button"
                  class="rounded-md border-0 bg-background/90 px-1.5 py-0.5 text-[11px] text-muted-foreground shadow-sm hover:bg-muted hover:text-foreground"
                  :data-test="`message-panel-session-mark-read-${item.channelId}`"
                  :aria-label="_t('Mark as read')"
                  :title="_t('Mark as read')"
                  @click.stop="markSessionRead(item)"
                >
                  {{ _t('Mark as read') }}
                </button>
              </div>
              </div>
            </div>
          </div>
          <div
            v-else
            id="message-panel-section-body-comments"
            role="tabpanel"
            aria-labelledby="message-panel-section-tab-comments"
            class="flex min-h-0 flex-1 flex-col"
            data-test="message-panel-comments-list"
          >
            <div class="shrink-0 px-2 pt-2">
              <Input
                id="message-panel-comments-filter"
                name="message-panel-comments-filter"
                v-model="sessionFilter"
                class="h-8 w-full [unicode-bidi:plaintext]"
                :placeholder="_t('Filter conversations…')"
                data-test="message-panel-comments-filter"
              />
            </div>
            <div class="flex shrink-0 items-center gap-1 px-2 py-2" role="group" :aria-label="_t('Unread only')">
              <button
                type="button"
                class="rounded-full px-2 py-0.5 text-[11px]"
                :class="!unreadOnly ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted/70'"
                data-test="message-panel-comments-filter-all"
                :aria-pressed="!unreadOnly"
                @click="unreadOnly = false"
              >
                {{ _t('All') }}
              </button>
              <button
                type="button"
                class="rounded-full px-2 py-0.5 text-[11px]"
                :class="unreadOnly ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted/70'"
                data-test="message-panel-comments-unread-only"
                :aria-pressed="unreadOnly"
                @click="unreadOnly = true"
              >
                {{ _t('Unread') }}
              </button>
            </div>
            <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
              <div v-if="loadingDiscussions && !discussionsLoaded" class="flex justify-center py-8">
                <ChoySpinner :label="_t('Loading...')" />
              </div>
              <div
                v-else-if="filteredDiscussions.length === 0"
                class="px-3 py-8 text-center text-xs text-muted-foreground"
                data-test="message-panel-comments-empty"
              >
                {{ discussions.length === 0 ? _t('No comments yet') : _t('No matching conversations') }}
              </div>
              <div
                v-for="item in filteredDiscussions"
                :key="item.Id"
                class="group relative mb-0.5 flex w-full items-start rounded-md transition-colors hover:bg-muted/60"
                :class="item.Unread ? 'bg-primary/5' : ''"
              >
                <button
                  type="button"
                  class="flex min-w-0 flex-1 items-center gap-2 rounded-md border-0 bg-transparent px-1.5 py-1 text-start"
                  :data-test="`message-panel-comment-${item.Model}-${item.ResId}`"
                  @click="openDiscussion(item)"
                >
                  <Avatar class="size-8 shrink-0">
                    <AvatarFallback class="bg-muted text-[11px] font-semibold">
                      {{ initialsFromLabel(item.Label) }}
                    </AvatarFallback>
                  </Avatar>
                  <span class="min-w-0 flex-1">
                    <span class="flex items-center gap-2">
                      <span
                        class="min-w-0 flex-1 truncate text-sm leading-5 text-foreground"
                        :class="item.Unread ? 'font-semibold' : 'font-medium'"
                      >
                        <bdi>{{ item.Label }}</bdi>
                      </span>
                      <span
                        v-if="item.LastMessageAt"
                        class="shrink-0 text-[10px] tabular-nums text-muted-foreground group-hover:invisible group-focus-within:invisible"
                      >
                        {{ sessionTimeText(item.LastMessageAt) }}
                      </span>
                    </span>
                    <span class="flex items-center gap-2">
                      <span
                        class="min-w-0 flex-1 truncate text-xs leading-4 text-muted-foreground"
                        :class="item.Unread ? 'font-medium text-foreground/80' : ''"
                      >
                        <bdi>{{ item.LastMessagePreview || _t('No messages yet') }}</bdi>
                      </span>
                      <span
                        v-if="item.Unread"
                        class="size-2.5 shrink-0 rounded-full bg-danger group-hover:invisible group-focus-within:invisible"
                        data-test="message-panel-comment-unread-dot"
                        :aria-label="_t('Unread')"
                      />
                    </span>
                  </span>
                </button>
                <div
                  class="absolute end-1 top-1.5 hidden items-center gap-0.5 group-hover:flex group-focus-within:flex [@media(hover:none)]:flex"
                >
                  <button
                    v-if="discussionHref(item)"
                    type="button"
                    class="rounded-md border-0 bg-background/90 px-1.5 py-0.5 text-[11px] text-muted-foreground shadow-sm hover:bg-muted hover:text-foreground"
                    :data-test="`message-panel-comment-open-${item.Model}-${item.ResId}`"
                    :aria-label="_t('Open record')"
                    :title="_t('Open record')"
                    @click.stop="openDiscussionRecord(item, $event)"
                  >
                    {{ _t('Open record') }}
                  </button>
                  <button
                    v-if="item.Unread && item.LastMessageId"
                    type="button"
                    class="rounded-md border-0 bg-background/90 px-1.5 py-0.5 text-[11px] text-muted-foreground shadow-sm hover:bg-muted hover:text-foreground"
                    :data-test="`message-panel-comment-mark-read-${item.Model}-${item.ResId}`"
                    :aria-label="_t('Mark as read')"
                    :title="_t('Mark as read')"
                    @click.stop="markDiscussionRead(item)"
                  >
                    {{ _t('Mark as read') }}
                  </button>
                </div>
              </div>
            </div>
          </div>
          </div>
        </div>

        <div v-else-if="selectedDiscussion" class="flex min-h-0 flex-1 flex-col" data-test="message-panel-comment-thread">
          <div class="flex items-start gap-2 border-b border-border/70 px-2 py-2">
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              class="rounded-full"
              data-test="message-panel-comment-back"
              :aria-label="_t('Back')"
              @click="closeDiscussion"
            >
              <ChevronLeft class="size-4 rtl:rotate-180" />
            </Button>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2">
                <p class="m-0 min-w-0 flex-1 truncate text-sm font-semibold"><bdi>{{ selectedDiscussion.Label }}</bdi></p>
                <ChoySheetClose
                  class="inline-flex size-control shrink-0 items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground"
                  :aria-label="_t('Close')"
                  data-test="message-panel-close"
                >
                  <X class="size-4" />
                </ChoySheetClose>
              </div>
              <a
                v-if="discussionHref(selectedDiscussion)"
                class="text-[11px] text-muted-foreground underline-offset-2 hover:underline"
                :href="discussionHref(selectedDiscussion)"
                data-test="message-panel-comment-record-link"
                @click="onOpenDiscussionRecord"
              >
                {{ _t('Open record') }}
              </a>
            </div>
          </div>
          <div
            ref="discussionMessageListEl"
            class="min-h-0 flex-1 overflow-y-auto px-3 py-3"
            data-test="message-panel-comment-messages"
          >
            <ChoyMessageBubbleList
              variant="discussion"
              :timeline="discussionTimeline"
              :message-count="discussionMessages.length"
              :loading="loadingDiscussionThread"
              :has-older="discussionHasOlder"
              :loading-older="discussionLoadingOlder"
              :load-more-error="discussionLoadMoreError"
              :allow-peer-channel="caps.channels"
              :get-author-label="discussionAuthorLabel"
              :is-own="isOwn"
              @load-older="() => void loadOlderDiscussionMessages()"
              @author-click="uid => void openPeerChannel(uid)"
            />
          </div>
          <ChoyMessageComposerShell
            variant="discussion"
            v-model="discussionDraft"
            :posting="postingDiscussion"
            @submit="() => void submitDiscussionReply()"
          />
        </div>

        <!-- Thread (full width after selection; replaces sheet title chrome) -->
        <div v-else class="flex min-h-0 flex-1 flex-col" data-test="message-panel-thread">
          <div
            class="flex flex-col gap-1 border-b border-border/70 px-2 py-2"
            data-test="message-panel-thread-header"
          >
            <div class="flex items-center gap-2">
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                class="rounded-full"
                data-test="message-panel-thread-back"
                :aria-label="_t('Back')"
                @click="clearSelectedSession"
              >
                <ChevronLeft class="size-4 rtl:rotate-180" />
              </Button>
              <Avatar class="size-8">
                <AvatarFallback class="bg-muted text-xs font-semibold">
                  {{ initialsFromLabel(selectedSession?.label) }}
                </AvatarFallback>
              </Avatar>
              <div class="min-w-0 flex-1">
                <p class="m-0 truncate text-sm font-semibold">
                  <bdi>{{ selectedSession?.label || _t('Conversation') }}</bdi>
                </p>
                <p
                  class="m-0 truncate text-[11px] text-muted-foreground"
                  data-test="message-panel-thread-meta"
                >
                  <span data-test="message-panel-thread-type">{{ channelTypeLabel(selectedSession?.channelType) }}</span>
                  <template v-if="showThreadLifecycleActions && selectedSession">
                    <span aria-hidden="true"> · </span>
                    <span data-test="message-panel-thread-member-count">
                      {{
                        selectedSession.memberCount === 1
                          ? _t('1 member')
                          : _t('%s members', selectedSession.memberCount)
                      }}
                    </span>
                  </template>
                </p>
              </div>
              <ChoySheetClose
                class="inline-flex size-control shrink-0 items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground"
                :aria-label="_t('Close')"
                data-test="message-panel-close"
              >
                <X class="size-4" />
              </ChoySheetClose>
            </div>
            <div
              v-if="showThreadLifecycleActions"
              class="flex flex-wrap items-center gap-1 ps-10"
              data-test="message-panel-thread-actions"
            >
              <Button
                type="button"
                size="sm"
                variant="ghost"
                class="h-7 px-2 text-xs"
                data-test="message-panel-thread-invite"
                :disabled="opening"
                @click="openInvitePanel"
              >
                {{ _t('Invite') }}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                class="h-7 px-2 text-xs"
                data-test="message-panel-thread-members"
                :disabled="opening"
                @click="toggleMembersPanel"
              >
                {{ _t('Members') }}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                class="h-7 px-2 text-xs text-destructive hover:text-destructive"
                data-test="message-panel-thread-leave"
                :disabled="opening"
                @click="() => void onLeaveChannel()"
              >
                {{ _t('Leave') }}
              </Button>
            </div>
            <div
              v-if="showInvitePanel && showThreadLifecycleActions"
              class="space-y-2 rounded-md border border-border/70 bg-muted/20 p-2"
              data-test="message-panel-invite-panel"
            >
              <Input
                id="chat-invite-query"
                name="chat-invite-query"
                v-model="inviteQuery"
                class="h-8 [unicode-bidi:plaintext]"
                :placeholder="_t('Search people to invite…')"
                data-test="message-panel-invite-query"
                :disabled="opening"
                @update:model-value="onInviteQueryInput"
              />
              <div
                v-if="inviteMemberIds.length > 0"
                class="flex flex-wrap gap-1"
                data-test="message-panel-invite-selected"
              >
                <button
                  v-for="id in inviteMemberIds"
                  :key="id"
                  type="button"
                  class="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary"
                  :data-test="`message-panel-invite-selected-${id}`"
                  @click="toggleInviteMember(id)"
                >
                  <bdi>{{ selectedPeerLabel(id) }}</bdi>
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <div class="max-h-36 overflow-y-auto" data-test="message-panel-invite-results">
                <button
                  v-for="peer in peerCandidates"
                  :key="peer.id"
                  type="button"
                  class="mb-0.5 flex w-full items-center gap-2 rounded-md border-0 bg-transparent px-1.5 py-1 text-start hover:bg-muted/60"
                  :class="inviteMemberIds.includes(peer.id) ? 'bg-primary/5' : ''"
                  :data-test="`message-panel-invite-peer-${peer.id}`"
                  :aria-pressed="inviteMemberIds.includes(peer.id)"
                  @click="toggleInviteMember(peer.id)"
                >
                  <span class="min-w-0 flex-1 truncate text-sm"><bdi>{{ peer.label }}</bdi></span>
                  <span
                    v-if="inviteMemberIds.includes(peer.id)"
                    class="shrink-0 text-[10px] font-medium text-primary"
                  >
                    {{ _t('Selected') }}
                  </span>
                </button>
              </div>
              <div class="flex items-center justify-end gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  class="h-7 text-xs"
                  data-test="message-panel-invite-cancel"
                  @click="closeInvitePanel"
                >
                  {{ _t('Cancel') }}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  class="h-7 text-xs"
                  data-test="message-panel-invite-submit"
                  :disabled="opening || inviteMemberIds.length === 0"
                  @click="() => void onSubmitInvite()"
                >
                  {{ _t('Invite') }}
                </Button>
              </div>
            </div>
            <div
              v-if="showMembersPanel && showThreadLifecycleActions"
              class="max-h-48 space-y-1 overflow-y-auto rounded-md border border-border/70 bg-muted/20 p-2"
              data-test="message-panel-members-panel"
            >
              <div v-if="loadingChannelMembers" class="flex justify-center py-3">
                <ChoySpinner :label="_t('Loading...')" />
              </div>
              <p
                v-else-if="membersLoadError"
                class="m-0 px-1 py-2 text-xs text-destructive"
                data-test="message-panel-members-error"
              >
                {{ membersLoadError }}
              </p>
              <div
                v-else-if="channelMembers.length === 0"
                class="px-1 py-2 text-xs text-muted-foreground"
              >
                {{ _t('No members') }}
              </div>
              <p
                v-if="channelMembers.length >= 200"
                class="m-0 px-1 pb-1 text-[10px] text-muted-foreground"
                data-test="message-panel-members-truncation"
              >
                {{ _t('Showing up to 200 members') }}
              </p>
              <div
                v-for="member in channelMembers"
                :key="member.memberId"
                class="flex items-center gap-2 px-1 py-1"
                :data-test="`message-panel-member-row-${member.userId}`"
              >
                <span class="min-w-0 flex-1 truncate text-sm"><bdi>{{ member.label }}</bdi></span>
                <span
                  class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                  :data-test="`message-panel-member-role-${member.userId}`"
                >
                  {{ member.role === 'owner' ? _t('Owner') : _t('Member') }}
                </span>
                <Button
                  v-if="canKickMembers && member.userId !== selfUserId"
                  type="button"
                  size="sm"
                  variant="ghost"
                  class="h-7 px-2 text-xs text-destructive hover:text-destructive"
                  :data-test="`message-panel-kick-${member.userId}`"
                  :disabled="opening"
                  @click="() => void onKickMember(member.userId)"
                >
                  {{ _t('Kick') }}
                </Button>
              </div>
            </div>
          </div>

          <div
            ref="messageListEl"
            class="min-h-0 flex-1 overflow-y-auto px-3 py-3"
            data-test="message-panel-message-list"
          >
            <ChoyMessageBubbleList
              variant="thread"
              :timeline="threadTimeline"
              :message-count="messages.length"
              :loading="loadingThread"
              :has-older="hasOlder"
              :loading-older="loadingOlder"
              :load-more-error="loadMoreError"
              :show-inbound-author="showInboundAuthor"
              :get-author-label="authorLabel"
              :is-own="isOwn"
              @load-older="() => void onLoadOlderMessages()"
              @author-click="uid => void openPeerChannel(uid)"
            />
          </div>

          <ChoyMessageComposerShell
            ref="threadComposerRef"
            variant="thread"
            v-model="draft"
            :posting="posting"
            :error-message="composerError"
            @submit="() => void onSubmitDraft()"
          />
        </div>

        <p
          v-if="error"
          class="m-0 border-t border-border px-3 py-2 text-xs text-destructive"
          role="alert"
          data-test="message-panel-error"
        >
          {{ error }}
        </p>
      </ChoySheetContent>
    </ChoySheet>
  </div>
</template>

<script setup lang="ts">
import { ChevronLeft, Hash, MessageCircle, MessageSquare, Plus, X } from 'lucide-vue-next';
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import ChoyEmpty from './ChoyEmpty.vue';
import ChoySpinner from './ChoySpinner.vue';
import ChoyMessageBubbleList from './message-panel/ChoyMessageBubbleList.vue';
import ChoyMessageComposerShell from './message-panel/ChoyMessageComposerShell.vue';
import Button from '../vendor/ui/button/Button.vue';
import { Avatar, AvatarFallback } from '../vendor/ui/avatar';
import Input from '../vendor/ui/input/Input.vue';
import {
  ChoySheet,
  ChoySheetClose,
  ChoySheetContent,
  ChoySheetDescription,
  ChoySheetHeader,
  ChoySheetTitle,
  ChoySheetTrigger,
} from './choySheet';
import { createTranslate } from '@/web/web/i18n';
import { useReactiveCollaborationCaps } from '@/web/web/platform/collaborationCaps';
import {
  CHANNEL_HOST,
  useMessagePanelController,
  type MessagePanelChannelMemberItem,
  type MessagePanelSessionItem,
} from '@/web/web/composables/message-panel/useMessagePanelController';
import {
  THREAD_PAGE_LIMIT,
  beforeCursorFromRow,
  prependUniqueMessages,
  roomForOlderMessages,
} from '@/web/web/composables/message-panel/messageThreadPaging';
import {
  buildChatTimeline,
  chatSessionTimeLabel,
  formatSessionPreview,
  initialsFromLabel,
  isOwnChatMessage,
  messagePanelUserLabel,
  shouldShowPeerUsername,
} from '@/web/web/composables/message-panel/messagePanelLabels';
import { useInjectedCommentsThreadTips } from '@/web/web/composables/comments/useCommentsThreadTips';
import { useInjectedMessagePanelInboxTips } from '@/web/web/composables/message-panel/useMessagePanelInboxTips';
import {
  readMessagePanelQuery,
  subscribeOpenMessagePanel,
  type MessagePanelOpenRequest,
} from '@/web/web/composables/message-panel/messagePanelBus';
import type { MessagePanelMessageRow } from '@/web/web/composables/message-panel/messagePanelStores';
import { getMessagePanelChannelMemberStore, getMessagePanelChannelStore, getMessagePanelMessageStore } from '@/web/web/composables/message-panel/messagePanelStores';
import {
  resolveModelDetailTarget,
  syncModelRouteIndexFromRouter,
} from '@/web/web/navigation/modelRouteIndex';
import { openRelatedRecord } from '@/web/web/navigation/openRelatedRecord';
import { tryResolveVueRouter } from './notificationNavHelpers';
import type { DetailPathTarget } from '@/web/web/navigation/detailPath';
import { getFollowerStore, getNotificationStore } from '@/web/web/composables/comments/commentsStores';
import type { DiscussionRow } from '@/message/service/models/follower';
import type { ClassValue } from '../../lib/utils';

const props = defineProps<{
  class?: ClassValue;
}>();

const { _t } = createTranslate('web', { scope: 'web/components/layout/ChoyMessagePanel' });
// Resolve during setup so click handlers can navigate after the setup instance is gone.
const { router: chatRouter, route: chatRoute } = tryResolveVueRouter();
const caps = useReactiveCollaborationCaps();

const open = ref(false);
const isAuthenticated = ref(false);
const composerError = ref('');
const draft = ref('');
const draftsByChannel = new Map<string, string>();
const sessionFilter = ref('');
const unreadOnly = ref(false);
const panelSection = ref<'chats' | 'channels' | 'comments'>(caps.value.channels ? 'chats' : 'comments');
const discussions = ref<DiscussionRow[]>([]);
const loadingDiscussions = ref(false);
const discussionsLoaded = ref(false);
const sessionsDirty = ref(false);
const discussionsDirty = ref(false);
const inboxStale = ref(false);
let inboxGeneration = 0;
let inboxRefreshInflight = false;
let inboxRefreshAgain = false;
let resumeInboxInFlight: Promise<void> | null = null;
let discussionsRequestId = 0;
let discussionOpenId = 0;
let threadDirty = false;
const timeNow = ref(Date.now());
let timeTimer: ReturnType<typeof setInterval> | undefined;
const selectedDiscussion = ref<DiscussionRow | null>(null);
const discussionMessages = ref<MessagePanelMessageRow[]>([]);
const discussionAuthorLabels = ref<Record<string, string>>({});
const discussionTimeline = computed(() => buildChatTimeline(discussionMessages.value));
const loadingDiscussionThread = ref(false);
const discussionHasOlder = ref(false);
const discussionLoadingOlder = ref(false);
const discussionLoadMoreError = ref('');
const discussionDraft = ref('');
const postingDiscussion = ref(false);
const messageListEl = ref<HTMLElement | null>(null);
const discussionMessageListEl = ref<HTMLElement | null>(null);
const peerQueryInput = ref<unknown>(null);
const threadComposerRef = ref<InstanceType<typeof ChoyMessageComposerShell> | null>(null);
const selfUserId = ref('');
const selfUsername = ref('');
let stopAuthWatch: (() => void) | undefined;
let peerSearchTimer: ReturnType<typeof setTimeout> | undefined;
const companyScopeKey = ref('');
let inboxHydrateKey = '';
let inboxHydrateInFlight: Promise<void> | null = null;
const showCreateChannel = ref(false);
const createChannelName = ref('');
const createChannelType = ref<'channel' | 'group'>('channel');
const createMemberIds = ref<string[]>([]);
const showInvitePanel = ref(false);
const inviteQuery = ref('');
const inviteMemberIds = ref<string[]>([]);
const showMembersPanel = ref(false);
const loadingChannelMembers = ref(false);
const channelMembers = ref<MessagePanelChannelMemberItem[]>([]);
const membersLoadError = ref('');
let membersLoadId = 0;
let createFormGeneration = 0;

function readCompanyScopeKey(authStore: {
  identity?: { metadata?: Record<string, unknown> } | null;
}): string {
  const meta = authStore.identity?.metadata ?? {};
  const active = String(meta.activeCompanyId ?? '').trim();
  const enabled = Array.isArray(meta.enabledCompanyIds)
    ? meta.enabledCompanyIds.map(value => String(value ?? '').trim()).filter(Boolean).sort().join(',')
    : '';
  return `${active}|${enabled}`;
}

function resetPanelForCompanyScopeChange(): void {
  messagePanelOpenRequestSeq += 1;
  open.value = false;
  clearSelectedSession();
  resetSessionCache();
  discussions.value = [];
  discussionsLoaded.value = false;
  discussionsRequestId += 1;
  discussionOpenId += 1;
  loadingDiscussions.value = false;
  sessionsDirty.value = false;
  discussionsDirty.value = false;
  selectedDiscussion.value = null;
  discussionMessages.value = [];
  discussionAuthorLabels.value = {};
  discussionHasOlder.value = false;
  discussionLoadMoreError.value = '';
  discussionLoadingOlder.value = false;
  discussionDraft.value = '';
  panelSection.value = caps.value.channels ? 'chats' : 'comments';
  closePeoplePicker();
  closeCreateChannel();
  closeInvitePanel();
  closeMembersPanel();
  sessionFilter.value = '';
  draft.value = '';
  draftsByChannel.clear();
  composerError.value = '';
  inboxHydrateKey = '';
  inboxHydrateInFlight = null;
}

const {
  sessions,
  messages,
  authorLabels,
  selectedChannelId,
  selectedSession,
  unreadSessionCount,
  loadingSessions,
  sessionsLoaded,
  loadingThread,
  hasOlder,
  loadingOlder,
  loadMoreError,
  posting,
  opening,
  error,
  peerQuery,
  peerCandidates,
  peerHitSelfOnly,
  searchingPeers,
  showOpenDirectMessage,
  selectSession,
  openChannel,
  openDirectMessageWithPeer,
  createChannel,
  inviteToChannel,
  leaveChannel,
  kickFromChannel,
  loadChannelMembers,
  clearSelectedSession,
  postBody,
  searchPeers,
  loadSuggestedPeers,
  cancelPeerSearch,
  onPanelOpenChange,
  refreshSessions,
  refreshThread,
  loadOlderMessages,
  resetSessionCache,
} = useMessagePanelController({ open, selfUserId, companyScopeKey });

const sessionListTabpanelLabelId = computed(() => {
  if (!caps.value.channels) return 'message-panel-section-tab-comments';
  if (panelSection.value === 'channels') return 'message-panel-section-tab-channels';
  return 'message-panel-section-tab-chats';
});

const sectionBodyPanelId = computed(() => {
  if (panelSection.value === 'comments') return 'message-panel-section-body-comments';
  if (panelSection.value === 'channels' && showCreateChannel.value) return 'message-panel-section-body-create';
  if (panelSection.value === 'chats' && showOpenDirectMessage.value) return 'message-panel-section-body-open';
  return 'message-panel-section-body-sessions';
});

const showThreadLifecycleActions = computed(() => {
  const type = selectedSession.value?.channelType;
  return type === 'channel' || type === 'group';
});
const canKickMembers = computed(
  () => showThreadLifecycleActions.value && selectedSession.value?.role === 'owner'
);

function channelTypeLabel(type: string | undefined): string {
  if (type === 'chat') return _t('Direct');
  if (type === 'group') return _t('Group');
  return _t('Channel');
}

const chatSessions = computed(() => sessions.value.filter(item => item.channelType === 'chat'));
const channelSessions = computed(() =>
  sessions.value.filter(item => item.channelType === 'channel' || item.channelType === 'group')
);
const sectionSessions = computed(() => (panelSection.value === 'channels' ? channelSessions.value : chatSessions.value));
const unreadChatsCount = computed(() => chatSessions.value.reduce((n, item) => n + (item.unread ? 1 : 0), 0));
const unreadChannelsCount = computed(() => channelSessions.value.reduce((n, item) => n + (item.unread ? 1 : 0), 0));
const unreadCommentsCount = computed(() => discussions.value.reduce((n, item) => n + (item.Unread ? 1 : 0), 0));
const unreadThreadCount = computed(() => {
  const chatUnread = caps.value.channels ? unreadSessionCount.value : 0;
  return chatUnread + unreadCommentsCount.value;
});

const triggerAriaLabel = computed(() => {
  const n = unreadThreadCount.value;
  if (n <= 0) return _t('Messages');
  return _t('%s unread', n);
});

/** Direct chats already show the peer in the header — skip per-bubble author. */
const showInboundAuthor = computed(() => selectedSession.value?.channelType !== 'chat');

const tipModel = computed(() => (open.value && selectedChannelId.value ? CHANNEL_HOST : ''));
const tipResId = computed(() => (open.value ? selectedChannelId.value || undefined : undefined));

useInjectedCommentsThreadTips(tipModel, tipResId, async () => {
  const generation = inboxGeneration;
  const ok = await refreshSessions({ background: sessionsLoaded.value });
  if (ok && generation === inboxGeneration) sessionsDirty.value = false;
  if (selectedChannelId.value) {
    const threadOk = await refreshThread({ background: true });
    if (generation !== inboxGeneration) threadDirty = true;
    else threadDirty = !threadOk;
  }
});

async function refreshInboxLists(background: boolean): Promise<void> {
  if (!isAuthenticated.value) return;
  if (inboxRefreshInflight) {
    inboxRefreshAgain = true;
    return;
  }
  inboxRefreshInflight = true;
  try {
    const generation = inboxGeneration;
    const sessionsOk = await refreshSessions(
      background && sessionsLoaded.value ? { background: true } : undefined
    );
    if (sessionsOk && generation === inboxGeneration) sessionsDirty.value = false;
    if (generation !== inboxGeneration) return;
    const discussionsOk = await refreshDiscussions({
      background: background && discussionsLoaded.value,
    });
    if (discussionsOk && generation === inboxGeneration) discussionsDirty.value = false;
    if (open.value && selectedChannelId.value) {
      const threadOk = await refreshThread(messages.value.length > 0 ? { background: true } : undefined);
      if (generation !== inboxGeneration) threadDirty = true;
      else threadDirty = !threadOk;
    }
  } finally {
    inboxRefreshInflight = false;
    if (inboxRefreshAgain) {
      inboxRefreshAgain = false;
      if (isAuthenticated.value) void refreshInboxLists(true);
    }
  }
}

const inboxTips = useInjectedMessagePanelInboxTips({
  onTip: () => {
    inboxGeneration += 1;
    sessionsDirty.value = true;
    discussionsDirty.value = true;
    if (selectedChannelId.value) threadDirty = true;
    void refreshInboxLists(true);
  },
  onStreamLost: () => {
    inboxStale.value = true;
    sessionsDirty.value = true;
    discussionsDirty.value = true;
    void resumeInboxAfterReconnect();
  },
  onStreamReady: () => {
    inboxStale.value = false;
    sessionsDirty.value = true;
    discussionsDirty.value = true;
    void refreshInboxLists(true);
  },
  onFallback: () => resumeInboxAfterReconnect(),
});

/** Re-check the live session before inbox Search / Subscribe after a dropped stream. */
async function resumeInboxAfterReconnect(): Promise<void> {
  if (resumeInboxInFlight) return resumeInboxInFlight;
  resumeInboxInFlight = (async () => {
    try {
      const { useAuthStore } = await import('@/auth/web/stores/auth');
      const authStore = useAuthStore();
      if (typeof authStore.revalidateSession === 'function') {
        const ok = await authStore.revalidateSession();
        if (!ok) {
          // A later login may already have replaced the session this check started with.
          if (authStore.isAuthenticated) return;
          isAuthenticated.value = false;
          inboxTips.deactivate();
          resetInboxCacheState();
          return;
        }
      } else if (!authStore.isAuthenticated) {
        isAuthenticated.value = false;
        inboxTips.deactivate();
        resetInboxCacheState();
        return;
      }
    } catch {
      // Probe wiring failures keep the current signed-in inbox rather than logging out.
    }
    if (!isAuthenticated.value) return;
    if (typeof inboxTips.isActive === 'function' && !inboxTips.isActive()) return;
    if (!isAuthenticated.value) return;
    await refreshInboxLists(true);
  })().finally(() => {
    resumeInboxInFlight = null;
  });
  return resumeInboxInFlight;
}

function resetInboxCacheState(): void {
  inboxRefreshAgain = false;
  inboxGeneration += 1;
  discussionsRequestId += 1;
  discussionOpenId += 1;
  loadingDiscussions.value = false;
  loadingDiscussionThread.value = false;
  selectedDiscussion.value = null;
  discussionMessages.value = [];
  discussionAuthorLabels.value = {};
  discussionDraft.value = '';
  messagePanelOpenRequestSeq += 1;
  threadDirty = false;
  sessionsDirty.value = false;
  discussionsDirty.value = false;
  inboxStale.value = false;
  discussionsLoaded.value = false;
  discussions.value = [];
  resetSessionCache();
  inboxHydrateKey = '';
  inboxHydrateInFlight = null;
}

async function refreshOnOpen(): Promise<void> {
  const dirtyBefore = sessionsDirty.value || inboxStale.value;
  const hadMessages = messages.value.length > 0;
  const needSessions = !sessionsLoaded.value || sessionsDirty.value || inboxStale.value;
  if (needSessions) {
    const generation = inboxGeneration;
    const ok = await refreshSessions(sessionsLoaded.value ? { background: true } : undefined);
    if (ok && generation === inboxGeneration) sessionsDirty.value = false;
  }
  if (
    panelSection.value === 'comments' &&
    (!discussionsLoaded.value || discussionsDirty.value || inboxStale.value)
  ) {
    await refreshDiscussions({ background: discussionsLoaded.value });
  }
  if (!selectedChannelId.value) return;
  if (hadMessages && !dirtyBefore && !threadDirty) return;
  const threadGeneration = inboxGeneration;
  const threadOk = await refreshThread(hadMessages ? { background: true } : undefined);
  if (threadGeneration !== inboxGeneration) threadDirty = true;
  else threadDirty = !threadOk;
}

const filteredSessions = computed(() => {
  const q = sessionFilter.value.trim().toLowerCase();
  return sectionSessions.value.filter(item => {
    if (unreadOnly.value && !item.unread) return false;
    if (!q) return true;
    const hay = `${item.label} ${item.lastMessagePreview}`.toLowerCase();
    return hay.includes(q);
  });
});

const filteredDiscussions = computed(() => {
  const q = sessionFilter.value.trim().toLowerCase();
  return discussions.value.filter(item => {
    if (unreadOnly.value && !item.Unread) return false;
    if (!q) return true;
    const hay = `${item.Label} ${item.LastMessagePreview}`.toLowerCase();
    return hay.includes(q);
  });
});

async function refreshDiscussions(opts?: { background?: boolean }): Promise<boolean> {
  if (!caps.value.message) return false;
  const store = getFollowerStore();
  if (typeof store.SearchDiscussions !== 'function') {
    discussions.value = [];
    discussionsLoaded.value = false;
    return false;
  }
  const background = !!opts?.background && discussionsLoaded.value;
  const requestId = ++discussionsRequestId;
  const generation = inboxGeneration;
  if (!background) loadingDiscussions.value = true;
  try {
    const rows = await store.SearchDiscussions();
    if (requestId !== discussionsRequestId) return false;
    discussions.value = Array.isArray(rows) ? rows : [];
    discussionsLoaded.value = true;
    if (generation === inboxGeneration) discussionsDirty.value = false;
    return true;
  } catch {
    if (requestId !== discussionsRequestId) return false;
    if (!background) {
      discussions.value = [];
      discussionsLoaded.value = false;
    }
    return false;
  } finally {
    if (requestId === discussionsRequestId) loadingDiscussions.value = false;
  }
}

function currentInboxHydrateKey(): string {
  const userId = String(selfUserId.value || '').trim();
  if (!userId) return '';
  return `${userId}|${String(companyScopeKey.value || '').trim()}`;
}

/** Load sessions and discussions once per signed-in user and company scope. */
async function hydrateInbox(): Promise<void> {
  if (!isAuthenticated.value) return;
  const key = currentInboxHydrateKey();
  if (!key) return;
  if (inboxHydrateInFlight && inboxHydrateKey === key) {
    await inboxHydrateInFlight;
    return;
  }
  if (inboxHydrateKey === key && sessionsLoaded.value && discussionsLoaded.value) {
    return;
  }
  inboxHydrateKey = key;
  const flight = (async () => {
    await Promise.all([refreshSessions(), refreshDiscussions()]);
  })();
  inboxHydrateInFlight = flight;
  try {
    await flight;
  } finally {
    if (inboxHydrateInFlight === flight) inboxHydrateInFlight = null;
  }
}

function onSelectPanelSection(section: 'chats' | 'channels'): void {
  panelSection.value = section;
  if (section === 'chats') closeCreateChannel();
  else closePeoplePicker();
}

async function showCommentsSection(): Promise<void> {
  panelSection.value = 'comments';
  closePeoplePicker();
  closeCreateChannel();
  if (discussionsLoaded.value && !discussionsDirty.value && !inboxStale.value) return;
  await refreshDiscussions({ background: discussionsLoaded.value });
}

function discussionDetailTarget(item: DiscussionRow | null): DetailPathTarget | null {
  if (!item) return null;
  const model = String(item.Model || '').trim();
  const resId = String(item.ResId || '').trim();
  if (!model || !resId) return null;
  const router = chatRouter;
  const route = chatRoute;
  if (!router) return null;
  try {
    syncModelRouteIndexFromRouter(router as never);
    return resolveModelDetailTarget(model, { Id: resId }, {
      meta: route?.meta,
      routeParams: route?.params,
    });
  } catch {
    return null;
  }
}

function discussionHref(item: DiscussionRow): string {
  const to = discussionDetailTarget(item);
  if (to == null) return '';
  const router = chatRouter;
  const resolve = (router as { resolve?: (target: unknown) => { href?: string } } | undefined)?.resolve;
  if (typeof resolve === 'function') {
    try {
      return String(resolve.call(router, to)?.href || '');
    } catch {
      return typeof to === 'string' ? to : '';
    }
  }
  return typeof to === 'string' ? to : '';
}

function onSectionKeydown(event: KeyboardEvent): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const order = (caps.value.channels ? (['chats', 'channels', 'comments'] as const) : (['comments'] as const)).slice();
  const target = event.target as { id?: string; closest?: (selector: string) => { id?: string } | null } | null;
  const focusedTabId = target?.closest?.('[role="tab"]')?.id || target?.id || '';
  const focused =
    focusedTabId === 'message-panel-section-tab-channels'
      ? 'channels'
      : focusedTabId === 'message-panel-section-tab-comments'
        ? 'comments'
        : focusedTabId === 'message-panel-section-tab-chats'
          ? 'chats'
          : panelSection.value;
  const index = order.indexOf(focused);
  if (index < 0) return;
  event.preventDefault();
  const nextIndex = event.key === 'ArrowDown' ? (index + 1) % order.length : (index - 1 + order.length) % order.length;
  const next = order[nextIndex];
  if (next === 'comments') void showCommentsSection();
  else if (next) panelSection.value = next;
  if (!next) return;
  const tabId =
    next === 'comments'
      ? 'message-panel-section-tab-comments'
      : next === 'channels'
        ? 'message-panel-section-tab-channels'
        : 'message-panel-section-tab-chats';
  void nextTick(() => {
    document.getElementById(tabId)?.focus();
  });
}

function sectionAriaLabel(label: string, count: number): string {
  if (count <= 0) return label;
  return `${label} ${count}`;
}

function sessionTimeText(value: unknown): string {
  const label = chatSessionTimeLabel(value, new Date(timeNow.value));
  if (label.kind === 'justNow') return _t('Just now');
  if (label.kind === 'minutes') return _t('%s min ago', label.n);
  if (label.kind === 'hours') return _t('%s h ago', label.n);
  if (label.kind === 'absolute') return label.text;
  return '';
}

async function markSessionRead(item: MessagePanelSessionItem): Promise<void> {
  const messageId = String(item.lastMessageId || '').trim();
  if (!item.unread || !messageId || !item.memberId) return;
  try {
    await getMessagePanelChannelMemberStore().UpdateById(item.memberId, { LastSeenMessageId: messageId }, [
      'Id',
      'LastSeenMessageId',
    ]);
    item.unread = false;
    await refreshSessions();
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  }
}

async function markDiscussionRead(item: DiscussionRow): Promise<void> {
  const messageId = String(item.LastMessageId || '').trim();
  if (!item.Unread || !messageId) return;
  try {
    const store = getFollowerStore();
    if (typeof store.MarkSeen !== 'function') return;
    const marked = await store.MarkSeen({ Model: item.Model, ResId: item.ResId, MessageId: messageId });
    if (marked) item.Unread = false;
    else await refreshDiscussions({ background: discussionsLoaded.value });
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  }
}

function openDiscussionRecord(item: DiscussionRow, event: MouseEvent): void {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const to = discussionDetailTarget(item);
  const router = chatRouter;
  if (to == null || !router) return;
  openRelatedRecord({ router, to: to as string | Record<string, unknown> });
  open.value = false;
}

function onOpenDiscussionRecord(event: MouseEvent): void {
  if (event.defaultPrevented) return;
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  // Keep record navigation inside the SPA so a full document load does not drop the session.
  event.preventDefault();
  const to = discussionDetailTarget(selectedDiscussion.value);
  const router = chatRouter;
  if (to == null || !router) return;
  openRelatedRecord({ router, to: to as string | Record<string, unknown> });
  open.value = false;
}

function discussionAuthorLabel(row: MessagePanelMessageRow): string {
  const uid = String(row.AuthorUid || '').trim();
  if (!uid) return _t('Unknown');
  return discussionAuthorLabels.value[uid] || uid;
}

async function refreshDiscussionAuthors(rows: MessagePanelMessageRow[]): Promise<Record<string, string>> {
  const ids = [...new Set(rows.map(row => String(row.AuthorUid || '').trim()).filter(Boolean))];
  if (ids.length === 0) return {};
  try {
    const users = await getMessagePanelChannelStore().SearchChatPeers({ Ids: ids, Limit: ids.length });
    const next: Record<string, string> = {};
    for (const user of Array.isArray(users) ? users : []) {
      const id = String(user.Id || '').trim();
      if (!id) continue;
      next[id] = messagePanelUserLabel(user, id);
      const username = String(user.Username || '').trim();
      if (username) next[username] = messagePanelUserLabel(user, username);
    }
    return next;
  } catch {
    return {};
  }
}

async function openDiscussion(item: DiscussionRow): Promise<void> {
  const request = ++discussionOpenId;
  const previous = selectedDiscussion.value;
  if (!previous || previous.Model !== item.Model || previous.ResId !== item.ResId) {
    discussionMessages.value = [];
    discussionAuthorLabels.value = {};
    discussionHasOlder.value = false;
    discussionLoadMoreError.value = '';
  }
  selectedDiscussion.value = item;
  panelSection.value = 'comments';
  loadingDiscussionThread.value = true;
  discussionLoadingOlder.value = false;
  discussionDraft.value = '';
  discussionLoadMoreError.value = '';
  try {
    const rows = await getMessagePanelMessageStore().SearchByRecord(
      item.Model,
      item.ResId,
      ['Id', 'Body', 'AuthorUid', 'CreatedAt', 'Type'],
      { limit: THREAD_PAGE_LIMIT }
    );
    if (request !== discussionOpenId) return;
    const loaded = Array.isArray(rows) ? rows : [];
    discussionMessages.value = loaded;
    discussionHasOlder.value = loaded.length >= THREAD_PAGE_LIMIT;
    const labels = await refreshDiscussionAuthors(loaded);
    if (request !== discussionOpenId) return;
    discussionAuthorLabels.value = labels;
    const last = loaded[loaded.length - 1];
    const messageId = String(last?.Id || item.LastMessageId || '').trim();
    const store = getFollowerStore();
    if (messageId && typeof store.MarkSeen === 'function') {
      const marked = await store.MarkSeen({ Model: item.Model, ResId: item.ResId, MessageId: messageId });
      if (request !== discussionOpenId) return;
      if (marked) item.Unread = false;
    }
  } catch (err) {
    if (request !== discussionOpenId) return;
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (request === discussionOpenId) loadingDiscussionThread.value = false;
  }
}

async function loadOlderDiscussionMessages(): Promise<void> {
  const item = selectedDiscussion.value;
  if (!item || !discussionHasOlder.value || discussionLoadingOlder.value || loadingDiscussionThread.value) {
    return;
  }
  const room = roomForOlderMessages(discussionMessages.value.length);
  if (room <= 0) {
    discussionHasOlder.value = false;
    return;
  }
  const before = beforeCursorFromRow(discussionMessages.value[0]);
  if (!before) {
    discussionHasOlder.value = false;
    return;
  }
  const request = discussionOpenId;
  const listEl = discussionMessageListEl.value;
  const prevTop = listEl?.scrollTop ?? 0;
  const prevHeight = listEl?.scrollHeight ?? 0;
  const beforeLen = discussionMessages.value.length;
  const pageLimit = Math.min(THREAD_PAGE_LIMIT, room);
  discussionLoadingOlder.value = true;
  discussionLoadMoreError.value = '';
  try {
    const rows = await getMessagePanelMessageStore().SearchByRecord(
      item.Model,
      item.ResId,
      ['Id', 'Body', 'AuthorUid', 'CreatedAt', 'Type'],
      { limit: pageLimit, before }
    );
    if (request !== discussionOpenId || selectedDiscussion.value !== item) return;
    const older = Array.isArray(rows) ? rows : [];
    discussionMessages.value = prependUniqueMessages(older, discussionMessages.value);
    discussionHasOlder.value =
      older.length >= pageLimit && roomForOlderMessages(discussionMessages.value.length) > 0;
    const labels = await refreshDiscussionAuthors(discussionMessages.value);
    if (request !== discussionOpenId || selectedDiscussion.value !== item) return;
    discussionAuthorLabels.value = labels;
    await nextTick();
    const currentEl = discussionMessageListEl.value;
    if (
      currentEl &&
      currentEl === listEl &&
      selectedDiscussion.value === item &&
      discussionMessages.value.length > beforeLen &&
      !discussionLoadMoreError.value
    ) {
      currentEl.scrollTop = prevTop + (currentEl.scrollHeight - prevHeight);
    }
  } catch (err) {
    if (request !== discussionOpenId || selectedDiscussion.value !== item) return;
    discussionLoadMoreError.value = err instanceof Error ? err.message : String(err);
  } finally {
    discussionLoadingOlder.value = false;
  }
}

let suppressThreadScrollToBottomFor: string | null = null;

async function onLoadOlderMessages(): Promise<void> {
  const listEl = messageListEl.value;
  const channelId = selectedChannelId.value;
  const prevTop = listEl?.scrollTop ?? 0;
  const prevHeight = listEl?.scrollHeight ?? 0;
  const beforeLen = messages.value.length;
  suppressThreadScrollToBottomFor = channelId;
  try {
    await loadOlderMessages();
    await nextTick();
    const currentEl = messageListEl.value;
    if (
      currentEl &&
      currentEl === listEl &&
      selectedChannelId.value === channelId &&
      messages.value.length > beforeLen &&
      !loadMoreError.value
    ) {
      currentEl.scrollTop = prevTop + (currentEl.scrollHeight - prevHeight);
    }
  } finally {
    if (suppressThreadScrollToBottomFor === channelId) {
      suppressThreadScrollToBottomFor = null;
    }
  }
}

function closeDiscussion(): void {
  discussionOpenId += 1;
  selectedDiscussion.value = null;
  discussionMessages.value = [];
  discussionAuthorLabels.value = {};
  discussionHasOlder.value = false;
  discussionLoadMoreError.value = '';
  discussionLoadingOlder.value = false;
  discussionDraft.value = '';
  loadingDiscussionThread.value = false;
  void refreshDiscussions();
}

async function submitDiscussionReply(): Promise<void> {
  const item = selectedDiscussion.value;
  const body = discussionDraft.value.trim();
  if (!item || !body || postingDiscussion.value) return;
  postingDiscussion.value = true;
  try {
    await getMessagePanelMessageStore().Post({ Model: item.Model, ResId: item.ResId, Body: body });
    if (selectedDiscussion.value === item) {
      discussionDraft.value = '';
      await openDiscussion(item);
    }
    await refreshDiscussions({ background: discussionsLoaded.value });
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    postingDiscussion.value = false;
  }
}

async function markAllRead(): Promise<void> {
  let failure: unknown;
  const followers = getFollowerStore();
  if (typeof followers.MarkAllSeen === 'function') {
    try {
      await followers.MarkAllSeen();
    } catch (err) {
      failure = err;
    }
  }
  const members = getMessagePanelChannelMemberStore();
  if (caps.value.channels && typeof members.MarkAllSeen === 'function') {
    try {
      await members.MarkAllSeen();
    } catch (err) {
      failure ??= err;
    }
  }
  try {
    await getNotificationStore().MarkAllRead();
  } catch (err) {
    failure ??= err;
  }
  await refreshSessions();
  await refreshDiscussions();
  if (failure) error.value = failure instanceof Error ? failure.message : String(failure);
}

async function openDiscussionByHost(model: string, resId: string, isCurrent?: () => boolean): Promise<void> {
  const scope = companyScopeKey.value;
  panelSection.value = 'comments';
  await refreshDiscussions();
  if (isCurrent && !isCurrent()) return;
  if (scope !== companyScopeKey.value) return;
  const found = discussions.value.find(item => item.Model === model && item.ResId === resId);
  if (found) {
    await openDiscussion(found);
    return;
  }
  await openDiscussion({
    Id: `${model}:${resId}`,
    Model: model,
    ResId: resId,
    Label: resId,
    LastSeenMessageId: null,
    LastMessageId: '',
    LastMessagePreview: '',
    LastMessageAt: null,
    LastMessageOwn: false,
    Unread: false,
  });
}

const threadTimeline = computed(() => buildChatTimeline(messages.value));

watch(open, next => {
  void onPanelOpenChange(next);
  if (timeTimer) clearInterval(timeTimer);
  timeTimer = undefined;
  if (next) {
    timeNow.value = Date.now();
    timeTimer = setInterval(() => {
      timeNow.value = Date.now();
    }, 30_000);
    void refreshOnOpen();
  }
  if (!next) {
    closePeoplePicker();
    sessionFilter.value = '';
    draft.value = '';
    draftsByChannel.clear();
    composerError.value = '';
  }
});

watch(selectedChannelId, async next => {
  if (!next) return;
  const row = sessions.value.find(item => item.channelId === next);
  if (row?.channelType === 'chat') panelSection.value = 'chats';
  else if (row) panelSection.value = 'channels';
});

watch(selectedChannelId, (next, prev) => {
  if (prev) draftsByChannel.set(prev, draft.value);
  draft.value = next ? (draftsByChannel.get(next) ?? '') : '';
  composerError.value = '';
  if (!next) lastFocusedChannelId = '';
  if (next !== prev) {
    closeInvitePanel();
    closeMembersPanel();
  }
});

// Re-resolve peer titles / unread badge once auth identity is known.
watch(selfUserId, (next, prev) => {
  if (!next || next === prev) return;
  if (!isAuthenticated.value) return;
  sessionsDirty.value = false;
  discussionsDirty.value = false;
  void hydrateInbox();
  inboxTips.deactivate();
  inboxTips.activate();
});

watch(
  () => [messages.value.length, selectedChannelId.value, loadingThread.value] as const,
  async ([, channelId]) => {
    if (suppressThreadScrollToBottomFor && suppressThreadScrollToBottomFor === channelId) return;
    await nextTick();
    const el = messageListEl.value;
    if (el) el.scrollTop = el.scrollHeight;
  }
);

let lastFocusedChannelId = '';
watch(
  () => [selectedChannelId.value, loadingThread.value] as const,
  async ([channelId, loading]) => {
    if (!channelId || loading) return;
    if (lastFocusedChannelId === channelId) return;
    lastFocusedChannelId = channelId;
    await focusDraft();
  }
);

function authorLabel(row: MessagePanelMessageRow): string {
  const uid = String(row.AuthorUid || '').trim();
  if (!uid) return _t('Unknown');
  return authorLabels.value[uid] || uid;
}

function isOwn(row: MessagePanelMessageRow): boolean {
  return isOwnChatMessage(row.AuthorUid, selfUserId.value, selfUsername.value);
}

function sessionPreviewText(item: MessagePanelSessionItem): string {
  if (!item.lastMessagePreview) return _t('No messages yet');
  return formatSessionPreview(item.lastMessagePreview, {
    lastMessageOwn: item.lastMessageOwn,
    ownPrefix: _t('You: '),
  });
}

function resolveFocusable(raw: unknown, fallbackSelector: string): HTMLElement | null {
  const host = raw && typeof raw === 'object' && '$el' in raw ? (raw as { $el?: unknown }).$el : raw;
  const tag = host && typeof host === 'object' ? String((host as { tagName?: unknown }).tagName || '').toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return host as HTMLElement;
  const el = host && typeof host === 'object' && 'querySelector' in host ? (host as HTMLElement) : null;
  const nested =
    (el?.querySelector?.('input, textarea') as HTMLElement | null) ||
    (document.querySelector(fallbackSelector) as HTMLElement | null);
  return nested;
}

async function focusPeerQuery(): Promise<void> {
  await nextTick();
  resolveFocusable(peerQueryInput.value, '[data-test=chat-peer-query]')?.focus();
}

async function focusDraft(): Promise<void> {
  await threadComposerRef.value?.focusDraft();
}

function onPanelKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (showInvitePanel.value || showMembersPanel.value) {
    event.preventDefault();
    event.stopPropagation();
    closeInvitePanel();
    closeMembersPanel();
    return;
  }
  if (showCreateChannel.value) {
    event.preventDefault();
    event.stopPropagation();
    closeCreateChannel();
    return;
  }
  if (showOpenDirectMessage.value) {
    event.preventDefault();
    event.stopPropagation();
    closePeoplePicker();
    return;
  }
  if (selectedDiscussion.value) {
    event.preventDefault();
    event.stopPropagation();
    closeDiscussion();
    return;
  }
  if (selectedChannelId.value) {
    event.preventDefault();
    event.stopPropagation();
    clearSelectedSession();
  }
}

async function openPeoplePicker(): Promise<void> {
  closeCreateChannel();
  showOpenDirectMessage.value = true;
  peerQuery.value = '';
  peerHitSelfOnly.value = false;
  await loadSuggestedPeers();
  await focusPeerQuery();
}

function closePeoplePicker(): void {
  showOpenDirectMessage.value = false;
  peerQuery.value = '';
  peerCandidates.value = [];
  peerHitSelfOnly.value = false;
  cancelPeerSearch();
  if (peerSearchTimer) clearTimeout(peerSearchTimer);
}

async function openCreateChannel(): Promise<void> {
  closePeoplePicker();
  closeInvitePanel();
  closeMembersPanel();
  createFormGeneration += 1;
  showCreateChannel.value = true;
  createChannelName.value = '';
  createChannelType.value = 'channel';
  createMemberIds.value = [];
  peerQuery.value = '';
  peerHitSelfOnly.value = false;
  await loadSuggestedPeers();
}

function closeCreateChannel(): void {
  createFormGeneration += 1;
  showCreateChannel.value = false;
  createChannelName.value = '';
  createChannelType.value = 'channel';
  createMemberIds.value = [];
  peerQuery.value = '';
  peerCandidates.value = [];
  peerHitSelfOnly.value = false;
  cancelPeerSearch();
  if (peerSearchTimer) clearTimeout(peerSearchTimer);
}

function selectedPeerLabel(userId: string): string {
  const id = String(userId || '').trim();
  const peer = peerCandidates.value.find(row => row.id === id);
  return peer?.label || id;
}

function toggleCreateMember(userId: string): void {
  const id = String(userId || '').trim();
  if (!id) return;
  if (createMemberIds.value.includes(id)) {
    createMemberIds.value = createMemberIds.value.filter(row => row !== id);
  } else {
    createMemberIds.value = [...createMemberIds.value, id];
  }
}

async function onSubmitCreateChannel(): Promise<void> {
  const name = createChannelName.value.trim();
  if (!name || opening.value) return;
  const generation = createFormGeneration;
  const isCurrent = () => generation === createFormGeneration && showCreateChannel.value;
  try {
    const ok = await createChannel(
      {
        name,
        channelType: createChannelType.value,
        memberUserIds: createMemberIds.value,
      },
      isCurrent
    );
    // Only close this submission's form. A superseded request must not dismiss a
    // create form the user reopened while the first Create was still in flight.
    if (ok && isCurrent()) closeCreateChannel();
  } catch {
    // error ref already set by controller
  }
}

async function openInvitePanel(): Promise<void> {
  closeMembersPanel();
  showInvitePanel.value = true;
  inviteQuery.value = '';
  inviteMemberIds.value = [];
  peerQuery.value = '';
  peerHitSelfOnly.value = false;
  await loadSuggestedPeers();
}

function closeInvitePanel(): void {
  showInvitePanel.value = false;
  inviteQuery.value = '';
  inviteMemberIds.value = [];
  if (!showCreateChannel.value) {
    peerQuery.value = '';
    peerCandidates.value = [];
    peerHitSelfOnly.value = false;
    cancelPeerSearch();
    if (peerSearchTimer) clearTimeout(peerSearchTimer);
  }
}

function onInviteQueryInput(value: string | number): void {
  const q = String(value ?? '');
  inviteQuery.value = q;
  if (peerSearchTimer) clearTimeout(peerSearchTimer);
  peerSearchTimer = setTimeout(() => {
    void searchPeers(q);
  }, 220);
}

function toggleInviteMember(userId: string): void {
  const id = String(userId || '').trim();
  if (!id) return;
  if (inviteMemberIds.value.includes(id)) {
    inviteMemberIds.value = inviteMemberIds.value.filter(row => row !== id);
  } else {
    inviteMemberIds.value = [...inviteMemberIds.value, id];
  }
}

async function onSubmitInvite(): Promise<void> {
  if (opening.value || inviteMemberIds.value.length === 0) return;
  try {
    const ok = await inviteToChannel(inviteMemberIds.value);
    if (ok) closeInvitePanel();
  } catch {
    // error ref already set by controller
  }
}

async function toggleMembersPanel(): Promise<void> {
  if (!showThreadLifecycleActions.value) return;
  if (showMembersPanel.value) {
    closeMembersPanel();
    return;
  }
  closeInvitePanel();
  showMembersPanel.value = true;
  loadingChannelMembers.value = true;
  membersLoadError.value = '';
  const requestId = ++membersLoadId;
  try {
    const members = await loadChannelMembers();
    if (requestId !== membersLoadId) return;
    channelMembers.value = members;
  } catch (err) {
    if (requestId !== membersLoadId) return;
    channelMembers.value = [];
    membersLoadError.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (requestId === membersLoadId) loadingChannelMembers.value = false;
  }
}

function closeMembersPanel(): void {
  membersLoadId += 1;
  showMembersPanel.value = false;
  channelMembers.value = [];
  loadingChannelMembers.value = false;
  membersLoadError.value = '';
}

async function onLeaveChannel(): Promise<void> {
  try {
    const ok = await leaveChannel();
    if (ok) {
      closeInvitePanel();
      closeMembersPanel();
    }
  } catch {
    // error ref already set by controller
  }
}

async function onKickMember(userId: string): Promise<void> {
  try {
    const ok = await kickFromChannel(userId);
    if (ok) {
      channelMembers.value = channelMembers.value.filter(row => row.userId !== userId);
    }
  } catch {
    // error ref already set by controller
  }
}

async function onSubmitDraft(): Promise<void> {
  const channelId = selectedChannelId.value;
  const body = draft.value.trim();
  if (!body || posting.value) return;
  composerError.value = '';
  try {
    await postBody(body);
    draftsByChannel.set(channelId, '');
    if (selectedChannelId.value === channelId && draft.value.trim() === body) {
      draft.value = '';
    }
    await focusDraft();
  } catch (err) {
    composerError.value = err instanceof Error ? err.message : String(err);
  }
}

function onPeerQueryInput(value: string | number): void {
  const q = String(value ?? '');
  peerQuery.value = q;
  if (peerSearchTimer) clearTimeout(peerSearchTimer);
  peerSearchTimer = setTimeout(() => {
    void searchPeers(q);
  }, 220);
}

async function onPickPeer(peerId: string, isCurrent?: () => boolean): Promise<boolean> {
  try {
    return await openDirectMessageWithPeer(peerId, isCurrent);
  } catch {
    // error ref already set by controller
    return false;
  }
}

async function openPeerChannel(authorUid: unknown, isCurrent?: () => boolean): Promise<void> {
  if (!caps.value.channels || !isAuthenticated.value) return;
  const peer = String(authorUid || '').trim();
  if (!peer || peer === selfUserId.value) return;
  const opened = await onPickPeer(peer, isCurrent);
  if (opened && (isCurrent?.() ?? true)) selectedDiscussion.value = null;
}

let messagePanelOpenRequestSeq = 0;

async function applyMessagePanelOpenRequest(req: MessagePanelOpenRequest): Promise<void> {
  if (!isAuthenticated.value) return;
  const requestId = ++messagePanelOpenRequestSeq;
  // Open after the current pointer event so a menu dismiss does not close the panel.
  await new Promise<void>(resolve => {
    setTimeout(resolve, 400);
  });
  if (!isAuthenticated.value || requestId !== messagePanelOpenRequestSeq) return;
  const channelId = String(req.channelId || '').trim();
  const peerUserId = String(req.peerUserId || '').trim();
  if (!channelId && peerUserId && peerUserId === selfUserId.value) return;
  open.value = true;
  closePeoplePicker();
  const model = String(req.model || '').trim();
  const resId = String(req.resId || '').trim();
  if (model && resId && !channelId && !peerUserId) {
    selectedDiscussion.value = null;
    await openDiscussionByHost(model, resId, () => requestId === messagePanelOpenRequestSeq);
    return;
  }
  if (channelId) {
    discussionOpenId += 1;
    selectedDiscussion.value = null;
    const opened = await openChannel(channelId, () => requestId === messagePanelOpenRequestSeq);
    if (requestId !== messagePanelOpenRequestSeq) return;
    if (!opened && !error.value) error.value = _t('Conversation is not available');
    return;
  }
  if (peerUserId) {
    discussionOpenId += 1;
    selectedDiscussion.value = null;
    await openPeerChannel(peerUserId, () => requestId === messagePanelOpenRequestSeq);
    if (requestId !== messagePanelOpenRequestSeq) return;
  }
}

function clearMessagePanelQuery(): void {
  const history = typeof window !== 'undefined' ? window.history : undefined;
  if (!history || typeof history.replaceState !== 'function') return;
  const href = String(window.location?.href || '');
  const hashIndex = href.indexOf('#');
  const hash = hashIndex >= 0 ? href.slice(hashIndex) : '';
  const withoutHash = hashIndex >= 0 ? href.slice(0, hashIndex) : href;
  const queryIndex = withoutHash.indexOf('?');
  if (queryIndex < 0) return;
  const queryKey = (part: string): string => {
    const eq = part.indexOf('=');
    const raw = eq >= 0 ? part.slice(0, eq) : part;
    try {
      return decodeURIComponent(raw.replace(/\+/g, ' '));
    } catch {
      return raw;
    }
  };
  const params = withoutHash
    .slice(queryIndex + 1)
    .split('&')
    .filter(part => part.length > 0);
  if (!params.some(part => queryKey(part) === 'messageChannel' || queryKey(part) === 'messagePeer')) return;
  const kept = params.filter(part => {
    const key = queryKey(part);
    return key !== 'messageChannel' && key !== 'messagePeer';
  });
  const search = kept.length > 0 ? `?${kept.join('&')}` : '';
  history.replaceState(history.state, '', `${withoutHash.slice(0, queryIndex)}${search}${hash}`);
}

let stopChatOpen: (() => void) | undefined;

onMounted(async () => {
  try {
    const { useAuthStore } = await import('@/auth/web/stores/auth');
    const authStore = useAuthStore();
    isAuthenticated.value = !!authStore.isAuthenticated;
    selfUserId.value = String(authStore.currentUser?.Id || authStore.identity?.userId || '').trim();
    selfUsername.value = String((authStore.currentUser as { Username?: string } | null)?.Username || '').trim();
    companyScopeKey.value = readCompanyScopeKey(authStore);
    if (isAuthenticated.value) {
      void hydrateInbox();
      inboxTips.activate();
    }
    stopChatOpen = subscribeOpenMessagePanel(req => {
      void applyMessagePanelOpenRequest(req);
    });
    const queryOpen = readMessagePanelQuery();
    if (queryOpen && isAuthenticated.value) {
      clearMessagePanelQuery();
      void applyMessagePanelOpenRequest(queryOpen);
    }
    stopAuthWatch = authStore.$subscribe(() => {
      const next = !!authStore.isAuthenticated;
      const wasAuthenticated = isAuthenticated.value;
      selfUserId.value = String(authStore.currentUser?.Id || authStore.identity?.userId || '').trim();
      selfUsername.value = String(
        (authStore.currentUser as { Username?: string } | null)?.Username || ''
      ).trim();
      const nextScopeKey = readCompanyScopeKey(authStore);
      if (next && nextScopeKey !== companyScopeKey.value) {
        companyScopeKey.value = nextScopeKey;
        if (wasAuthenticated) {
          resetPanelForCompanyScopeChange();
          void hydrateInbox();
        }
      }
      if (next && !wasAuthenticated) {
        isAuthenticated.value = true;
        void hydrateInbox();
        inboxTips.activate();
      }
      if (next === wasAuthenticated) return;
      isAuthenticated.value = next;
      if (!next) {
        open.value = false;
        companyScopeKey.value = '';
        lastFocusedChannelId = '';
        inboxTips.deactivate();
        resetInboxCacheState();
      }
    });
  } catch {
    isAuthenticated.value = false;
  }
});

onUnmounted(() => {
  inboxTips.deactivate();
  stopChatOpen?.();
  stopChatOpen = undefined;
  stopAuthWatch?.();
  stopAuthWatch = undefined;
  if (peerSearchTimer) clearTimeout(peerSearchTimer);
  if (timeTimer) clearInterval(timeTimer);
  timeTimer = undefined;
});
</script>

<style>
/* Kit close stays in the sheet; the panel header owns the visible close control. */
.choy-message-panel > button {
  display: none;
}

/*
 * No overlay: separate the docked panel from the page with a stronger edge
 * and a shadow that falls toward the content.
 */
.choy-message-panel.choy-message-panel {
  border-inline-start-color: color-mix(in oklab, var(--border) 62%, var(--foreground));
  box-shadow:
    -18px 0 36px -16px rgb(15 23 42 / 0.28),
    -1px 0 0 rgb(15 23 42 / 0.06);
}
html[dir='rtl'] .choy-message-panel.choy-message-panel {
  box-shadow:
    18px 0 36px -16px rgb(15 23 42 / 0.28),
    1px 0 0 rgb(15 23 42 / 0.06);
}
html.dark .choy-message-panel.choy-message-panel {
  box-shadow:
    -18px 0 40px -14px rgb(0 0 0 / 0.62),
    -1px 0 0 rgb(255 255 255 / 0.1);
}
html.dark[dir='rtl'] .choy-message-panel.choy-message-panel {
  box-shadow:
    18px 0 40px -14px rgb(0 0 0 / 0.62),
    1px 0 0 rgb(255 255 255 / 0.1);
}
</style>
