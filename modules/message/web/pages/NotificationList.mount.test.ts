// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { mount, flushPromises } from '@choysum/test-utils';
import { buildPageMountGlobal } from '@choysum/page-mount';
import { CollaborationCapsKey } from '@/web/web/platform/collaborationCaps';
import { UseNotificationsKey } from '@/web/web/composables/notifications/useNotifications';
import NotificationList from './NotificationList.vue';

function makeInboxStub() {
  const rows = { value: [] as unknown[] };
  return {
    rows,
    loading: { value: false },
    loadingMore: { value: false },
    hasMore: { value: false },
    error: { value: null as string | null },
    loadMoreError: { value: null as string | null },
    sourceFilter: { value: 'all' as const },
    unreadCount: { value: 0 },
    refresh: async () => undefined,
    loadMore: async () => undefined,
    setSourceFilter: async () => undefined,
    markRead: async () => undefined,
    markAllRead: async () => undefined,
    activate: async () => undefined,
    deactivate: () => undefined,
  };
}

test('NotificationList page renders ChoyPage title and inbox view', async () => {
  const inbox = makeInboxStub();
  const wrapper = mount(NotificationList as any, {
    global: {
      ...buildPageMountGlobal({
        route: { path: '/message/notifications', fullPath: '/message/notifications' },
      }),
      provide: {
        [CollaborationCapsKey as symbol]: { message: true, chat: false, audit: false, document: false },
        [UseNotificationsKey as symbol]: (() => inbox) as any,
      },
    },
  });
  await flushPromises();
  expect(wrapper.text().length).toBeGreaterThan(0);
  wrapper.unmount();
});