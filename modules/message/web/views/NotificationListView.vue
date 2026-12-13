<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div class="flex min-h-0 flex-1 flex-col" data-test="notification-inbox">
    <div
      class="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-1 pb-2"
    >
      <div
        class="flex gap-1"
        role="tablist"
        :aria-label="_t('Notification source')"
        data-test="notification-source-tabs"
        @keydown="onSourceTabsKeydown"
      >
        <button
          v-for="tab in sourceTabs"
          :key="tab.value"
          :id="`notification-source-tab-${tab.value}`"
          type="button"
          role="tab"
          class="rounded px-2 py-1 text-xs"
          :class="
            sourceFilter === tab.value
              ? 'bg-muted font-medium text-foreground'
              : 'text-muted-foreground hover:bg-muted/60'
          "
          :aria-selected="sourceFilter === tab.value"
          :tabindex="sourceFilter === tab.value ? 0 : -1"
          aria-controls="notification-source-panel"
          :data-test="`notification-source-${tab.value}`"
          @click="() => void setSourceFilter(tab.value)"
        >
          {{ tab.label }}
        </button>
      </div>
      <button
        v-if="unreadCount > 0"
        type="button"
        class="rounded-md border-0 bg-transparent px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
        data-test="notification-mark-all-read"
        @click="() => void markAllRead()"
      >
        {{ _t('Mark all read') }}
      </button>
    </div>

    <div
      id="notification-source-panel"
      role="tabpanel"
      class="min-h-0 flex-1 overflow-y-auto pt-2"
      :aria-labelledby="`notification-source-tab-${sourceFilter}`"
    >
      <div v-if="loading" class="flex justify-center py-6">
        <ChoySpinner :label="_t('Loading...')" />
      </div>
      <p v-else-if="error" class="m-0 px-1 py-3 text-sm text-destructive" data-test="notification-inbox-error">
        {{ error }}
      </p>
      <template v-else-if="rows.length > 0">
        <button
          v-for="row in rows"
          :key="String(row.Id)"
          type="button"
          class="mb-0.5 flex w-full flex-col gap-0.5 rounded-md border-0 bg-transparent px-2 py-2 text-start hover:bg-muted/60"
          :class="row.IsRead !== true ? 'bg-primary/5' : ''"
          :data-test="`notification-row-${row.Id}`"
          @click="onItemClick(row)"
        >
          <span class="truncate text-sm font-medium text-foreground">{{ titleFor(row) }}</span>
          <span class="truncate text-[11px] text-muted-foreground">{{ metaFor(row) }}</span>
        </button>
        <div v-if="hasMore || loadMoreError" class="border-t border-border/70 p-2">
          <div
            v-if="loadMoreError"
            class="mb-1 px-1 text-center text-xs text-destructive"
            data-test="notification-load-more-error"
          >
            {{ loadMoreError }}
          </div>
          <button
            type="button"
            class="w-full rounded-md border-0 bg-transparent px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
            data-test="notification-load-more"
            :disabled="loadMoreDisabled"
            @click="() => void loadMore()"
          >
            {{
              loadingMore
                ? _t('Loading...')
                : loadMoreError
                  ? _t('Retry')
                  : _t('Load more')
            }}
          </button>
        </div>
      </template>
      <ChoyEmpty
        v-else-if="!caps.message || isAuthenticated"
        class="w-full border-none p-3"
        :description="_t('No notifications')"
      />
      <div v-else class="flex justify-center py-6">
        <ChoySpinner :label="_t('Loading...')" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, unref, watch } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import {
  useInjectedNotifications,
  type NotificationInboxSourceFilter,
  type NotificationRow,
} from '@/web/web/composables/notifications/useNotifications';
import {
  formatNotificationMeta,
  handleNotificationItemClick,
  tryResolveVueRouter,
} from '@/web/web/components/layout/notificationNavHelpers';
import { useReactiveCollaborationCaps } from '@/web/web/platform/collaborationCaps';
import { useAuthStore } from '@/auth/web/stores/auth';
import { ChoyEmpty, ChoySpinner } from '@/web';
import {
  clearInboxAuthOnBindError,
  discardStaleInboxAuthBind,
  teardownNotificationInboxAuthBinding,
} from './notificationInboxAuthBind';

defineOptions({ name: 'NotificationListView', inheritAttrs: true });

const { _t } = createTranslate('message', { scope: 'web/views/NotificationListView' });
const caps = useReactiveCollaborationCaps();

const isAuthenticated = ref(false);
const authSubscribe: { stop?: () => void } = {};
/** Bumped on unbind/unmount so in-flight bindInboxAuth awaits discard stale work. */
let authBindGeneration = 0;

const inbox = useInjectedNotifications(() => caps.value.message && isAuthenticated.value);
const {
  rows,
  loading,
  loadingMore,
  hasMore,
  error,
  loadMoreError,
  sourceFilter,
  unreadCount,
  loadMore,
  setSourceFilter,
  markRead,
  markAllRead,
  activate,
  deactivate,
} = inbox;

const loadMoreDisabled = computed(() => unref(loadingMore));

const sourceTabs = computed((): Array<{ value: NotificationInboxSourceFilter; label: string }> => [
  { value: 'all', label: _t('All') },
  { value: 'comment', label: _t('Comments') },
  { value: 'chat', label: _t('Chat') },
]);

const SOURCE_TAB_ORDER: NotificationInboxSourceFilter[] = ['all', 'comment', 'chat'];

const notificationNavRouter = tryResolveVueRouter();

function onSourceTabsKeydown(event: KeyboardEvent): void {
  const key = event.key;
  if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return;
  event.preventDefault();
  const currentIdx = SOURCE_TAB_ORDER.indexOf(sourceFilter.value);
  if (currentIdx < 0) return;
  let nextIdx = currentIdx;
  if (key === 'Home') nextIdx = 0;
  else if (key === 'End') nextIdx = SOURCE_TAB_ORDER.length - 1;
  else if (key === 'ArrowRight') nextIdx = (currentIdx + 1) % SOURCE_TAB_ORDER.length;
  else nextIdx = (currentIdx - 1 + SOURCE_TAB_ORDER.length) % SOURCE_TAB_ORDER.length;
  const next = SOURCE_TAB_ORDER[nextIdx];
  if (!next || next === sourceFilter.value) return;
  void setSourceFilter(next);
  const el = document.getElementById(`notification-source-tab-${next}`);
  el?.focus();
}

function bindInboxAuth(): void {
  if (!caps.value.message) return;
  const generation = ++authBindGeneration;
  try {
    const authStore = useAuthStore();
    isAuthenticated.value = !!authStore.isAuthenticated;
    authSubscribe.stop?.();
    authSubscribe.stop = (authStore as any).$subscribe?.(() => {
      if (generation !== authBindGeneration || !caps.value.message) return;
      const next = !!authStore.isAuthenticated;
      if (next === isAuthenticated.value) return;
      isAuthenticated.value = next;
      if (next) void activate();
      else deactivate();
    });
    if (isAuthenticated.value) void activate();
    discardStaleInboxAuthBind(generation, authBindGeneration, authSubscribe, deactivate);
  } catch {
    clearInboxAuthOnBindError(generation, authBindGeneration, () => {
      isAuthenticated.value = false;
    });
  }
}

function unbindInboxAuth(): void {
  teardownNotificationInboxAuthBinding({
    bumpGeneration: () => {
      authBindGeneration += 1;
    },
    subscribe: authSubscribe,
    deactivate: () => {
      isAuthenticated.value = false;
      deactivate();
    },
  });
}

onMounted(() => {
  void bindInboxAuth();
});

watch(
  () => caps.value.message,
  (hasMessage, hadMessage) => {
    if (hasMessage && !hadMessage) {
      void bindInboxAuth();
      return;
    }
    if (!hasMessage && hadMessage) unbindInboxAuth();
  }
);

onUnmounted(() => {
  teardownNotificationInboxAuthBinding({
    bumpGeneration: () => {
      authBindGeneration += 1;
    },
    subscribe: authSubscribe,
    deactivate,
  });
});

function onItemClick(row: NotificationRow): void {
  handleNotificationItemClick({
    row,
    markRead,
    resolveRouter: () => notificationNavRouter,
  });
}

function titleFor(row: NotificationRow): string {
  const preview = row.BodyPreview != null ? String(row.BodyPreview).trim() : '';
  if (preview) return preview;
  const model = typeof row.Model === 'string' ? row.Model.trim() : '';
  const resId = row.ResId != null ? String(row.ResId).trim() : '';
  if (model && resId) return _t('Update on %s (%s)', model, resId);
  return _t('New notification');
}

function metaFor(row: NotificationRow): string {
  return formatNotificationMeta(row);
}
</script>
