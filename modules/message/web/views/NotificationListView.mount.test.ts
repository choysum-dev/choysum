// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * NotificationListView: source tabs + empty/loading/error/loadMore wiring via injected inbox.
 */

import { h, reactive, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { useAuthStore } from '@/auth/web/stores/auth';
import { ChoyEmpty, ChoySpinner } from '@/web';
import { flushPromises, fnRecorder, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import { CollaborationCapsKey } from '@/web/web/platform/collaborationCaps';
import {
  UseNotificationsKey,
  type NotificationInboxSourceFilter,
  type UseNotificationsFn,
} from '@/web/web/composables/notifications/useNotifications';
import NotificationListView from './NotificationListView.vue';

function makeInbox() {
  const sourceFilter = ref<NotificationInboxSourceFilter>('all');
  const setSourceFilter = fnRecorder(async (next: NotificationInboxSourceFilter) => {
    sourceFilter.value = next;
  });
  const loadMore = fnRecorder(async () => undefined);
  const markAllRead = fnRecorder(async () => undefined);
  return {
    rows: ref([] as Array<Record<string, unknown>>),
    loading: ref(false),
    loadingMore: ref(false),
    hasMore: ref(false),
    error: ref<string | null>(null),
    loadMoreError: ref<string | null>(null),
    sourceFilter,
    unreadCount: ref(0),
    refresh: async () => undefined,
    loadMore,
    setSourceFilter,
    markRead: fnRecorder(async () => undefined),
    markAllRead,
    activate: fnRecorder(async () => undefined),
    deactivate: fnRecorder(() => undefined),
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

function installAuthenticatedPinia(): ReturnType<typeof createPinia> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore() as any;
  auth.tokens = {
    accessToken: 'test-access',
    refreshToken: 'test-refresh',
    expiresAt: Date.now() + 60_000,
    refreshExpiresAt: Date.now() + 60_000,
  };
  return pinia;
}

test('NotificationListView shows spinner instead of empty before auth bind completes', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const mounted = mountApp(NotificationListView as any, {
    provide: {
      [CollaborationCapsKey as symbol]: { message: true, channels: true, audit: false, document: false },
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    expect(mounted.q('[data-stub="ChoyEmpty"]')).toBeNull();
    expect(mounted.q('[data-stub="ChoySpinner"]')).toBeTruthy();
  } finally {
    mounted.unmount();
    restoreChromeStubs();
  }
});

test('NotificationListView source tabs respond to arrow keys', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  const pinia = installAuthenticatedPinia();
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const mounted = mountApp(NotificationListView as any, {
    plugins: [pinia],
    provide: {
      [CollaborationCapsKey as symbol]: { message: true, channels: true, audit: false, document: false },
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    const state = mounted.setupState() || {};
    state.onSourceTabsKeydown?.({
      key: 'ArrowRight',
      preventDefault: () => undefined,
    } as KeyboardEvent);
    await flushPromises();
    expect(inbox.setSourceFilter.calls.some(call => call[0] === 'comment')).toBe(true);
    state.onSourceTabsKeydown?.({
      key: 'Home',
      preventDefault: () => undefined,
    } as KeyboardEvent);
    await flushPromises();
    expect(inbox.setSourceFilter.calls.some(call => call[0] === 'all')).toBe(true);
  } finally {
    mounted.unmount();
    restoreChromeStubs();
  }
});

test('NotificationListView source tabs expose aria-selected state', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const mounted = mountApp(NotificationListView as any, {
    provide: {
      [CollaborationCapsKey as symbol]: {
        message: true,
        channels: true,
        audit: false,
        document: false,
      },
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    expect(mounted.q('[data-test="notification-source-all"]')?.getAttribute('aria-selected')).toBe('true');
    mounted.click('[data-test="notification-source-comment"]');
    await flushPromises();
    expect(mounted.q('[data-test="notification-source-comment"]')?.getAttribute('aria-selected')).toBe('true');
    mounted.click('[data-test="notification-source-chat"]');
    await flushPromises();
    expect(mounted.q('[data-test="notification-source-chat"]')?.getAttribute('aria-selected')).toBe('true');
  } finally {
    mounted.unmount();
    restoreChromeStubs();
  }
});

test('NotificationListView wires source tabs and empty/loading/error/loadMore states', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  const pinia = installAuthenticatedPinia();
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const mounted = mountApp(NotificationListView as any, {
    plugins: [pinia],
    provide: {
      [CollaborationCapsKey as symbol]: {
        message: true,
        channels: true,
        audit: false,
        document: false,
      },
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();

    expect(mounted.q('[data-test="notification-inbox"]')).toBeTruthy();
    expect(mounted.q('[data-test="notification-source-tabs"]')).toBeTruthy();
    expect(mounted.q('[data-test="notification-source-all"]')).toBeTruthy();
    expect(mounted.q('[data-test="notification-source-comment"]')).toBeTruthy();
    expect(mounted.q('[data-test="notification-source-chat"]')).toBeTruthy();
    expect(mounted.q('[data-stub="ChoyEmpty"]')).toBeTruthy();

    mounted.click('[data-test="notification-source-comment"]');
    await flushPromises();
    expect(inbox.setSourceFilter.calls.length).toBeGreaterThan(0);
    expect(inbox.setSourceFilter.calls[0]?.[0]).toBe('comment');
    expect(inbox.sourceFilter.value).toBe('comment');

    inbox.loading.value = true;
    await flushPromises();
    expect(mounted.q('[data-stub="ChoySpinner"]')).toBeTruthy();
    expect(mounted.q('[data-stub="ChoyEmpty"]')).toBeNull();

    inbox.loading.value = false;
    inbox.error.value = 'inbox failed';
    await flushPromises();
    expect(mounted.q('[data-test="notification-inbox-error"]')?.textContent).toContain('inbox failed');

    inbox.error.value = null;
    inbox.rows.value = [
      {
        Id: 'n1',
        BodyPreview: 'Hello',
        IsRead: false,
        Source: 'comment',
        CreatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    inbox.hasMore.value = true;
    inbox.unreadCount.value = 2;
    await flushPromises();
    expect(mounted.q('[data-test="notification-row-n1"]')).toBeTruthy();
    expect(mounted.q('[data-test="notification-load-more"]')).toBeTruthy();
    expect(mounted.q('[data-test="notification-mark-all-read"]')).toBeTruthy();

    const state = mounted.setupState() || {};
    await state.loadMore?.();
    await state.markAllRead?.();
    expect(inbox.loadMore.calls.length).toBe(1);
    expect(inbox.markAllRead.calls.length).toBe(1);

    inbox.loadMoreError.value = 'more failed';
    inbox.loadingMore.value = false;
    await flushPromises();
    expect(mounted.q('[data-test="notification-load-more-error"]')?.textContent).toContain('more failed');
    expect(mounted.q('[data-test="notification-load-more"]')?.textContent).toMatch(/Retry/i);

    inbox.loadingMore.value = true;
    await flushPromises();
    expect(mounted.q('[data-test="notification-load-more"]')?.textContent).toMatch(/Loading/i);

    inbox.rows.value = [
      { Id: 'n2', Model: 'task.Task', ResId: 'T1', IsRead: false, CreatedAt: '2026-01-02T00:00:00.000Z' },
      { Id: 'n3', IsRead: true, CreatedAt: '2026-01-03T00:00:00.000Z' },
    ];
    inbox.loadingMore.value = false;
    inbox.loadMoreError.value = null;
    inbox.hasMore.value = false;
    await flushPromises();
    mounted.click('[data-test="notification-row-n2"]');
    await flushPromises();
    expect(inbox.markRead.calls.length).toBeGreaterThan(0);
    const n2Text = mounted.q('[data-test="notification-row-n2"]')?.textContent || '';
    expect(n2Text).toMatch(/task\.Task|T1/);
    const n3Text = mounted.q('[data-test="notification-row-n3"]')?.textContent || '';
    expect(n3Text.length).toBeGreaterThan(0);

    mounted.click('[data-test="notification-source-chat"]');
    await flushPromises();
    expect(inbox.setSourceFilter.calls.some(call => call[0] === 'chat')).toBe(true);
  } finally {
    mounted.unmount();
    restoreChromeStubs();
  }
});

test('NotificationListView action buttons invoke inbox handlers', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  inbox.hasMore.value = true;
  inbox.unreadCount.value = 1;
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const mounted = mountApp(NotificationListView as any, {
    provide: {
      [CollaborationCapsKey as symbol]: {
        message: true,
        channels: true,
        audit: false,
        document: false,
      },
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    inbox.rows.value = [
      {
        Id: 'n-click',
        BodyPreview: 'Click me',
        IsRead: false,
        CreatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    await flushPromises();
    mounted.click('[data-test="notification-mark-all-read"]');
    await flushPromises();
    expect(inbox.markAllRead.calls.length).toBe(1);

    const state = mounted.setupState() || {};
    await state.loadMore?.();
    await flushPromises();
    expect(inbox.loadMore.calls.length).toBe(1);

  } finally {
    mounted.unmount();
    restoreChromeStubs();
  }
});

test('NotificationListView skips bind when message cap is off', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const mounted = mountApp(NotificationListView as any, {
    provide: {
      [CollaborationCapsKey as symbol]: {
        message: false,
        channels: true,
        audit: false,
        document: false,
      },
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    expect(inbox.activate.calls.length).toBe(0);
  } finally {
    mounted.unmount();
    restoreChromeStubs();
  }
});

test('NotificationListView titleFor uses model and resId when preview is empty', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  const pinia = installAuthenticatedPinia();
  inbox.rows.value = [
    {
      Id: 'n-model',
      Model: 'task.Task',
      ResId: 'T9',
      IsRead: true,
      CreatedAt: '2026-01-05T00:00:00.000Z',
    },
  ];
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const mounted = mountApp(NotificationListView as any, {
    plugins: [pinia],
    provide: {
      [CollaborationCapsKey as symbol]: {
        message: true,
        channels: true,
        audit: false,
        document: false,
      },
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    const text = mounted.q('[data-test="notification-row-n-model"]')?.textContent || '';
    expect(text).toMatch(/task\.Task/);
    expect(text).toMatch(/T9/);
  } finally {
    mounted.unmount();
    restoreChromeStubs();
  }
});

test('NotificationListView unmount deactivates the inbox', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore() as any;
  auth.tokens = {
    accessToken: 'test-access',
    refreshToken: 'test-refresh',
    expiresAt: Date.now() + 60_000,
    refreshExpiresAt: Date.now() + 60_000,
  };

  const mounted = mountApp(NotificationListView as any, {
    plugins: [pinia],
    provide: {
      [CollaborationCapsKey as symbol]: {
        message: true,
        channels: true,
        audit: false,
        document: false,
      },
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    const before = inbox.deactivate.calls.length;
    mounted.unmount();
    await flushPromises();
    expect(inbox.deactivate.calls.length).toBeGreaterThan(before);
  } finally {
    restoreChromeStubs();
  }
});

test('NotificationListView titleFor ignores whitespace-only preview', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  inbox.rows.value = [
    {
      Id: 'n-ws',
      BodyPreview: '   ',
      IsRead: true,
      CreatedAt: '2026-01-06T00:00:00.000Z',
    },
  ];
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const mounted = mountApp(NotificationListView as any, {
    provide: {
      [CollaborationCapsKey as symbol]: {
        message: true,
        channels: true,
        audit: false,
        document: false,
      },
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    const text = mounted.q('[data-test="notification-row-n-ws"]')?.textContent || '';
    expect(text.length).toBeGreaterThan(0);
    expect(text).not.toContain('   ');
  } finally {
    mounted.unmount();
    restoreChromeStubs();
  }
});

test('NotificationListView titleFor falls back to generic label without preview', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  inbox.rows.value = [{ Id: 'n-generic', IsRead: true, CreatedAt: '2026-01-04T00:00:00.000Z' }];
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const mounted = mountApp(NotificationListView as any, {
    provide: {
      [CollaborationCapsKey as symbol]: {
        message: true,
        channels: true,
        audit: false,
        document: false,
      },
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    const text = mounted.q('[data-test="notification-row-n-generic"]')?.textContent || '';
    expect(text.length).toBeGreaterThan(0);
  } finally {
    mounted.unmount();
    restoreChromeStubs();
  }
});

test('NotificationListView bindInboxAuth tolerates missing auth store', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const mounted = mountApp(NotificationListView as any, {
    provide: {
      [CollaborationCapsKey as symbol]: { message: true, channels: true, audit: false, document: false },
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    expect(mounted.q('[data-test="notification-inbox"]')).toBeTruthy();
  } finally {
    mounted.unmount();
    restoreChromeStubs();
  }
});

test('NotificationListView activate on mount when message cap and auth are on', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore() as any;
  auth.tokens = {
    accessToken: 'test-access',
    refreshToken: 'test-refresh',
    expiresAt: Date.now() + 60_000,
    refreshExpiresAt: Date.now() + 60_000,
  };

  const mounted = mountApp(NotificationListView as any, {
    plugins: [pinia],
    provide: {
      [CollaborationCapsKey as symbol]: { message: true, channels: true, audit: false, document: false },
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    expect(inbox.activate.calls.length).toBeGreaterThan(0);
  } finally {
    mounted.unmount();
    restoreChromeStubs();
  }
});

test('NotificationListView auth subscribe toggles activate and deactivate', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore() as any;
  let subscribeCb: (() => void) | undefined;
  auth.$subscribe = (cb: () => void) => {
    subscribeCb = cb;
    return () => undefined;
  };
  auth.tokens = {
    accessToken: 'test-access',
    refreshToken: 'test-refresh',
    expiresAt: Date.now() + 60_000,
    refreshExpiresAt: Date.now() + 60_000,
  };

  const mounted = mountApp(NotificationListView as any, {
    plugins: [pinia],
    provide: {
      [CollaborationCapsKey as symbol]: { message: true, channels: true, audit: false, document: false },
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    const activateBefore = inbox.activate.calls.length;
    auth.tokens = null;
    subscribeCb?.();
    await flushPromises();
    expect(inbox.deactivate.calls.length).toBeGreaterThan(0);
    auth.tokens = {
      accessToken: 'again',
      refreshToken: 'again',
      expiresAt: Date.now() + 60_000,
      refreshExpiresAt: Date.now() + 60_000,
    };
    subscribeCb?.();
    await flushPromises();
    expect(inbox.activate.calls.length).toBeGreaterThan(activateBefore);
  } finally {
    mounted.unmount();
    restoreChromeStubs();
  }
});

test('NotificationListView bindInboxAuth discards stale bind when caps drop during subscribe', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const caps = reactive({
    message: true,
    channels: true,
    audit: false,
    document: false,
  });
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore() as any;
  auth.tokens = {
    accessToken: 'test-access',
    refreshToken: 'test-refresh',
    expiresAt: Date.now() + 60_000,
    refreshExpiresAt: Date.now() + 60_000,
  };
  auth.$subscribe = (cb: () => void) => {
    caps.message = false;
    return () => undefined;
  };

  const mounted = mountApp(NotificationListView as any, {
    plugins: [pinia],
    provide: {
      [CollaborationCapsKey as symbol]: caps,
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    expect(inbox.deactivate.calls.length).toBeGreaterThan(0);
  } finally {
    mounted.unmount();
    restoreChromeStubs();
  }
});

test('NotificationListView auth subscribe ignores events after unbind and when auth unchanged', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const caps = reactive({
    message: true,
    channels: true,
    audit: false,
    document: false,
  });
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore() as any;
  let subscribeCb: (() => void) | undefined;
  auth.$subscribe = (cb: () => void) => {
    subscribeCb = cb;
    return () => undefined;
  };
  auth.tokens = {
    accessToken: 'test-access',
    refreshToken: 'test-refresh',
    expiresAt: Date.now() + 60_000,
    refreshExpiresAt: Date.now() + 60_000,
  };

  const mounted = mountApp(NotificationListView as any, {
    plugins: [pinia],
    provide: {
      [CollaborationCapsKey as symbol]: caps,
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    const activateCount = inbox.activate.calls.length;
    subscribeCb?.();
    expect(inbox.activate.calls.length).toBe(activateCount);

    caps.message = false;
    await flushPromises();
    const deactivateCount = inbox.deactivate.calls.length;
    subscribeCb?.();
    expect(inbox.deactivate.calls.length).toBe(deactivateCount);

    mounted.unmount();
    await flushPromises();
    const deactivateAfterUnmount = inbox.deactivate.calls.length;
    subscribeCb?.();
    expect(inbox.deactivate.calls.length).toBe(deactivateAfterUnmount);
  } finally {
    restoreChromeStubs();
  }
});

test('NotificationListView load more button respects loadingMore via loadMoreDisabled', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  inbox.rows.value = [
    {
      Id: 'n-load',
      BodyPreview: 'More',
      IsRead: false,
      CreatedAt: '2026-01-01T00:00:00.000Z',
    },
  ];
  inbox.hasMore.value = true;
  inbox.loadingMore.value = true;
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const mounted = mountApp(NotificationListView as any, {
    provide: {
      [CollaborationCapsKey as symbol]: {
        message: true,
        channels: true,
        audit: false,
        document: false,
      },
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    const btn = mounted.q('[data-test="notification-load-more"]') as HTMLButtonElement | null;
    expect(btn).toBeTruthy();
    expect(btn?.disabled).toBe(true);
    expect(btn?.textContent || '').toMatch(/Loading/i);
  } finally {
    mounted.unmount();
    restoreChromeStubs();
  }
});

test('NotificationListView binds inbox auth when message cap turns on', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const caps = reactive({
    message: false,
    channels: true,
    audit: false,
    document: false,
  });
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore() as any;
  auth.tokens = {
    accessToken: 'test-access',
    refreshToken: 'test-refresh',
    expiresAt: Date.now() + 60_000,
    refreshExpiresAt: Date.now() + 60_000,
  };

  const mounted = mountApp(NotificationListView as any, {
    plugins: [pinia],
    provide: {
      [CollaborationCapsKey as symbol]: caps,
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    caps.message = true;
    await flushPromises();
    expect(inbox.activate.calls.length).toBeGreaterThan(0);
  } finally {
    mounted.unmount();
    restoreChromeStubs();
  }
});

test('NotificationListView deactivates inbox when message cap turns off', async () => {
  installChromeStubs();
  const inbox = makeInbox();
  const factory: UseNotificationsFn = (() => inbox) as unknown as UseNotificationsFn;
  const caps = reactive({
    message: true,
    channels: true,
    audit: false,
    document: false,
  });

  const mounted = mountApp(NotificationListView as any, {
    provide: {
      [CollaborationCapsKey as symbol]: caps,
      [UseNotificationsKey as symbol]: factory,
    },
  });
  try {
    await flushPromises();
    caps.message = false;
    await flushPromises();
    expect(inbox.deactivate.calls.length).toBeGreaterThan(0);

    caps.message = true;
    await flushPromises();
    mounted.unmount();
    await flushPromises();
    expect(inbox.deactivate.calls.length).toBeGreaterThan(1);
  } finally {
    restoreChromeStubs();
  }
});
