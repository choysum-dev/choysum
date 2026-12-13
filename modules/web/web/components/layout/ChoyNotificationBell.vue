<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div
    v-if="chromeMode"
    data-anchor="choy.notification-bell"
    :class="cn('choy-notification-bell relative inline-flex', props.class)"
  >
    <Button
      variant="ghost"
      size="icon"
      type="button"
      :aria-label="ariaLabel"
      @click="emit('click')"
    >
      <Bell class="h-4 w-4" aria-hidden="true" />
    </Button>
    <Badge
      v-if="badgeText"
      aria-hidden="true"
      class="pointer-events-none absolute -end-1 -top-1 min-w-5 justify-center px-1 text-[10px]"
    >
      {{ badgeText }}
    </Badge>
    <span
      role="status"
      class="absolute h-px w-px overflow-hidden whitespace-nowrap opacity-0"
    >
      {{ unreadCount ? `${unreadCount} unread notifications` : '' }}
    </span>
  </div>
  <div v-else-if="caps.message" data-testid="notification-bell-engine" :class="props.class">
    <DropdownMenu v-if="isAuthenticated" @update:open="handleVisibleChange">
      <DropdownMenuTrigger as-child>
        <button type="button" class="relative inline-flex cursor-pointer items-center justify-center border-0 bg-transparent p-1.5 text-foreground" :aria-label="_t('Notifications')">
          <Bell class="size-5" />
          <span v-if="inboxUnreadCount > 0" class="absolute end-0 top-0 min-w-4 rounded-full bg-danger px-1 text-center text-[10px] leading-4 text-white">{{ inboxUnreadCount }}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" class="choy-notification-bell__menu max-h-96 w-80 overflow-y-auto">
        <div class="flex items-center justify-between gap-2 border-b border-border px-3 py-2 text-sm text-muted-foreground">
          <span>{{ _t('Notifications') }}</span>
          <ChoyAction
            v-if="inboxUnreadCount > 0"
            as="button"
            size="sm"
            variant="link"
            data-test="notification-mark-all-read"
            @execute="markAllRead"
          >
            {{ _t('Mark all read') }}
          </ChoyAction>
        </div>
        <div
          class="flex gap-1 border-b border-border px-2 py-1.5"
          role="tablist"
          :aria-label="_t('Notification source')"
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
            aria-controls="notification-source-panel"
            :data-test="`notification-source-${tab.value}`"
            @click="() => void setSourceFilter(tab.value)"
          >
            {{ tab.label }}
          </button>
        </div>
        <div
          id="notification-source-panel"
          role="tabpanel"
          :aria-labelledby="`notification-source-tab-${sourceFilter}`"
        >
          <div v-if="loading" class="flex justify-center p-3">
            <ChoySpinner :label="_t('Loading...')" />
          </div>
          <div v-else-if="error" class="p-3 text-sm text-destructive">{{ error }}</div>
          <ChoyEmpty
            v-else-if="rows.length === 0"
            class="w-full border-none p-3"
            :description="_t('No notifications')"
          />
          <template v-else>
            <ChoyAction
              v-for="row in rows"
              :key="String(row.Id)"
              as="menu-item"
              :class="row.IsRead !== true ? 'is-unread bg-primary/10' : undefined"
              @execute="() => handleItemClick(row)"
            >
              <Item size="sm" class="min-w-64 border-none bg-transparent p-0 shadow-none">
                <ItemContent>
                  <ItemTitle>{{ titleFor(row) }}</ItemTitle>
                  <ItemDescription>
                    {{ metaFor(row) }}
                  </ItemDescription>
                </ItemContent>
              </Item>
            </ChoyAction>
            <div v-if="hasMore || loadMoreError" class="border-t border-border p-2">
              <div
                v-if="loadMoreError"
                class="mb-1 px-1 text-center text-xs text-destructive"
                data-test="notification-load-more-error"
              >
                {{ loadMoreError }}
              </div>
              <ChoyAction
                as="button"
                size="sm"
                variant="ghost"
                class="w-full"
                data-test="notification-load-more"
                :disabled="loadingMore"
                @execute="() => void loadMore()"
              >
                {{
                  loadingMore
                    ? _t('Loading...')
                    : loadMoreError
                      ? _t('Retry')
                      : _t('Load more')
                }}
              </ChoyAction>
            </div>
          </template>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
</template>

<script setup lang="ts">
import { Bell } from 'lucide-vue-next';
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import Badge from '../vendor/ui/badge/Badge.vue';
import Button from '../vendor/ui/button/Button.vue';
import DropdownMenu from '../vendor/ui/dropdown-menu/DropdownMenu.vue';
import DropdownMenuContent from '../vendor/ui/dropdown-menu/DropdownMenuContent.vue';
import DropdownMenuTrigger from '../vendor/ui/dropdown-menu/DropdownMenuTrigger.vue';
import Item from '../vendor/ui/item/Item.vue';
import ItemContent from '../vendor/ui/item/ItemContent.vue';
import ItemDescription from '../vendor/ui/item/ItemDescription.vue';
import ItemTitle from '../vendor/ui/item/ItemTitle.vue';
import ChoyEmpty from './ChoyEmpty.vue';
import ChoySpinner from './ChoySpinner.vue';
import ChoyAction from '../button/ChoyAction.vue';
import { cn, type ClassValue } from '../../lib/utils';
import {
  choyNotificationAriaLabel,
  choyNotificationBadgeText,
  choyNotificationUnreadCount
} from './choyNotificationBellChrome';
import { isChoyNotificationBellLiveMode } from './choyNotificationBellMode';
import {
  useInjectedNotifications,
  type NotificationInboxSourceFilter,
  type NotificationRow,
} from '@/web/web/composables/notifications/useNotifications';
import { useReactiveCollaborationCaps } from '@/web/web/platform/collaborationCaps';
import {
  formatNotificationMeta,
  formatNotificationTitle,
  handleNotificationItemClick,
} from './choyNotificationBellHelpers';
import { createTranslate } from '@/web/web/i18n';

defineOptions({ name: 'ChoyNotificationBell', inheritAttrs: false });

const { _t } = createTranslate('web', { scope: 'web/components/layout/ChoyNotificationBell' });
const caps = useReactiveCollaborationCaps();

const props = defineProps<{
  class?: ClassValue;
  count?: number;
  label?: string;
}>();

const emit = defineEmits<{
  click: [];
}>();

const chromeMode = computed(() => !isChoyNotificationBellLiveMode(props.count));
const unreadCount = computed(() => choyNotificationUnreadCount(props.count));
const badgeText = computed(() => choyNotificationBadgeText(unreadCount.value));
const ariaLabel = computed(() => choyNotificationAriaLabel(props.label, unreadCount.value));

const isAuthenticated = ref(false);
let stopAuthSubscribe: (() => void) | undefined;
let disposed = false;

const inbox = useInjectedNotifications(() => caps.value.message && isAuthenticated.value);
const {
  rows,
  loading,
  loadingMore,
  hasMore,
  error,
  loadMoreError,
  sourceFilter,
  unreadCount: inboxUnreadCount,
  refresh,
  loadMore,
  setSourceFilter,
  markRead,
  markAllRead,
  activate,
  deactivate,
} = inbox;

const sourceTabs: Array<{ value: NotificationInboxSourceFilter; label: string }> = [
  { value: 'all', label: _t('All') },
  { value: 'comment', label: _t('Comments') },
  { value: 'chat', label: _t('Chat') },
];

async function bindInboxAuth(): Promise<void> {
  // Idempotent: skip when a subscription is already live (mount + caps race).
  if (chromeMode.value || !caps.value.message || disposed || stopAuthSubscribe) return;
  try {
    const { useAuthStore } = await import('@/auth/web/stores/auth');
    if (disposed || !caps.value.message || stopAuthSubscribe) return;
    const authStore = useAuthStore();
    isAuthenticated.value = !!authStore.isAuthenticated;
    stopAuthSubscribe = (authStore as any).$subscribe?.(() => {
      if (disposed || !caps.value.message) return;
      const next = !!authStore.isAuthenticated;
      if (next === isAuthenticated.value) return;
      isAuthenticated.value = next;
      if (next) {
        void activate();
      } else {
        deactivate();
      }
    });
    if (isAuthenticated.value) {
      await activate();
    }
    if (disposed) {
      stopAuthSubscribe?.();
      stopAuthSubscribe = undefined;
      deactivate();
    }
  } catch {
    if (!disposed) {
      isAuthenticated.value = false;
    }
  }
}

function unbindInboxAuth(): void {
  stopAuthSubscribe?.();
  stopAuthSubscribe = undefined;
  isAuthenticated.value = false;
  deactivate();
}

onMounted(() => {
  void bindInboxAuth();
});

watch(
  () => caps.value.message,
  (hasMessage, hadMessage) => {
    if (chromeMode.value) return;
    if (hasMessage && !hadMessage) {
      void bindInboxAuth();
      return;
    }
    if (!hasMessage && hadMessage) {
      unbindInboxAuth();
    }
  }
);

onUnmounted(() => {
  disposed = true;
  stopAuthSubscribe?.();
  stopAuthSubscribe = undefined;
  if (!chromeMode.value) {
    deactivate();
  }
});

function handleVisibleChange(open: boolean) {
  if (open && isAuthenticated.value) {
    void refresh();
  }
}

function handleItemClick(row: NotificationRow): void {
  handleNotificationItemClick({ row, markRead });
}

function titleFor(row: NotificationRow): string {
  return formatNotificationTitle(row, _t);
}

function metaFor(row: NotificationRow): string {
  return formatNotificationMeta(row);
}
</script>

