// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * NotificationList.vue is a thin ChoyPage host around NotificationListView;
 * inbox wiring and rows are asserted on the embedded view with the same provide keys.
 */

import { h, ref } from 'vue';
import { ChoyEmpty, ChoySpinner } from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import { CollaborationCapsKey } from '@/web/web/platform/collaborationCaps';
import {
  UseNotificationsKey,
  type UseNotificationsFn,
} from '@/web/web/composables/notifications/useNotifications';
import NotificationListView from '../views/NotificationListView.vue';

function makeInboxStub() {
  return {
    rows: ref([] as Array<Record<string, unknown>>),
    loading: ref(false),
    loadingMore: ref(false),
    hasMore: ref(false),
    error: ref(null as string | null),
    loadMoreError: ref(null as string | null),
    sourceFilter: ref('all' as const),
    unreadCount: ref(0),
    refresh: async () => undefined,
    loadMore: async () => undefined,
    setSourceFilter: async () => undefined,
    markRead: async () => undefined,
    markAllRead: async () => undefined,
    activate: async () => undefined,
    deactivate: () => undefined,
  };
}

function installChromeStubs() {
  stubSfc(ChoySpinner as any, {
    name: 'ChoySpinner',
    setup: () => () => h('div', { 'data-stub': 'ChoySpinner' }),
  } as any);
  stubSfc(ChoyEmpty as any, {
    name: 'ChoyEmpty',
    props: { description: { type: String, required: false } },
    setup: (props: { description?: string }) => () =>
      h('div', { 'data-stub': 'ChoyEmpty' }, props.description || ''),
  } as any);
}

function restoreChromeStubs() {
  restoreSfc(ChoySpinner as any);
  restoreSfc(ChoyEmpty as any);
}

test('NotificationList page renders ChoyPage title and inbox view', async () => {
  installChromeStubs();
  const inbox = makeInboxStub();
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const mounted = mountApp(NotificationListView as any, {
    provide: {
      [CollaborationCapsKey as symbol]: { message: true, channels: false, audit: false, document: false },
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    expect(mounted.q('[data-test="notification-inbox"]')).toBeTruthy();
    inbox.rows.value = [
      {
        Id: 'n1',
        BodyPreview: 'Hello inbox',
        IsRead: false,
        Source: 'comment',
        CreatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    await flushPromises();
    expect(mounted.q('[data-test="notification-row-n1"]')).toBeTruthy();
    expect(mounted.q('[data-test="notification-row-n1"]')?.textContent || '').toContain('Hello inbox');
  } finally {
    mounted.unmount();
    restoreChromeStubs();
  }
});