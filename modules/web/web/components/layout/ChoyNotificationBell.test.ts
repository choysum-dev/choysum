// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h, nextTick, provide, reactive, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';

import { useAuthStore } from '@/auth/web/stores/auth';
import { UseNotificationsKey } from '@/web/web/composables/notifications/useNotifications';
import { CollaborationCapsKey } from '@/web/web/platform/collaborationCaps';
import { ChoyActionAsKey } from '@/web/web/composables/choyActionAs';
import {
  flushPromises,
  fnRecorder,
  mountApp,
  restoreSfc,
  stubSfc,
} from '@/web/web/__tests__/mountApp';
import ChoyButton from '../button/ChoyButton.vue';
import DropdownMenu from '../vendor/ui/dropdown-menu/DropdownMenu.vue';
import DropdownMenuContent from '../vendor/ui/dropdown-menu/DropdownMenuContent.vue';
import DropdownMenuItem from '../vendor/ui/dropdown-menu/DropdownMenuItem.vue';
import DropdownMenuTrigger from '../vendor/ui/dropdown-menu/DropdownMenuTrigger.vue';
import NotificationBell from './ChoyNotificationBell.vue';

describe('NotificationBell', () => {
  const rows = ref<
    Array<{
      Id?: string;
      Model?: string;
      ResId?: string;
      AuthorUid?: string;
      BodyPreview?: string;
      IsRead?: boolean;
      Source?: string;
      CreatedAt?: string;
    }>
  >([]);
  const loading = ref(false);
  const loadingMore = ref(false);
  const hasMore = ref(false);
  const sourceFilter = ref<'all' | 'comment' | 'chat'>('all');
  const error = ref<string | null>(null);
  const loadMoreError = ref<string | null>(null);
  const unreadCount = ref(0);
  const refresh = fnRecorder(async () => undefined);
  const loadMore = fnRecorder(async () => undefined);
  const setSourceFilter = fnRecorder(async () => undefined);
  const markRead = fnRecorder(async () => undefined);
  const markAllRead = fnRecorder(async () => undefined);
  const activate = fnRecorder(async () => undefined);
  const deactivate = fnRecorder(() => undefined);
  let pinia: ReturnType<typeof createPinia>;

  function installStubs() {
    stubSfc(DropdownMenu as any, {
      name: 'DropdownMenu',
      emits: ['update:open'],
      setup(_: any, { slots, emit }: any) {
        return () =>
          h('div', { class: 'dropdown-menu' }, [
            slots.default?.(),
            h(
              'button',
              {
                type: 'button',
                class: 'open-dropdown',
                onClick: () => emit('update:open', true),
              },
              'open',
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'close-dropdown',
                onClick: () => emit('update:open', false),
              },
              'close',
            ),
          ]);
      },
    });
    stubSfc(DropdownMenuTrigger as any, {
      name: 'DropdownMenuTrigger',
      setup(_: any, { slots }: any) {
        return () => h('div', { class: 'dropdown-trigger' }, slots.default?.());
      },
    });
    stubSfc(DropdownMenuContent as any, {
      name: 'DropdownMenuContent',
      setup(_: any, { slots }: any) {
        // Match production DropdownMenuContent: nested ChoyAction defaults to menu-item.
        provide(ChoyActionAsKey, 'menu-item');
        return () => h('div', { class: 'dropdown-content' }, slots.default?.());
      },
    });
    stubSfc(DropdownMenuItem as any, {
      name: 'DropdownMenuItem',
      emits: ['select'],
      setup(_: any, { slots, emit }: any) {
        return () =>
          h(
            'div',
            {
              class: 'dropdown-item',
              'data-test': 'notification-item',
              onClick: () => emit('select'),
            },
            slots.default?.(),
          );
      },
    });
    stubSfc(ChoyButton as any, {
      name: 'ChoyButton',
      props: {
        disabled: { type: Boolean, default: false },
        variant: { type: String, default: 'default' },
        size: { type: String, default: 'default' },
      },
      emits: ['click'],
      setup(props: any, { slots, emit, attrs }: any) {
        return () =>
          h(
            'button',
            {
              type: 'button',
              class: 'choy-btn',
              disabled: props.disabled || undefined,
              'data-test': attrs['data-test'],
              onClick: (e: any) => {
                e?.stopPropagation?.();
                emit('click', e);
              },
            },
            slots.default?.(),
          );
      },
    });
  }

  function authedTokens() {
    return {
      accessToken: 'tok',
      refreshToken: 'ref',
      expiresAt: Date.now() + 60_000,
      refreshExpiresAt: Date.now() + 120_000,
    };
  }

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    const auth = useAuthStore();
    auth.tokens = authedTokens() as any;
    auth.currentUser = { Id: 'u1', Name: 'Tester' } as any;

    rows.value = [];
    loading.value = false;
    loadingMore.value = false;
    hasMore.value = false;
    sourceFilter.value = 'all';
    error.value = null;
    loadMoreError.value = null;
    unreadCount.value = 0;
    refresh.mockReset();
    loadMore.mockReset();
    setSourceFilter.mockReset();
    markRead.mockReset();
    markAllRead.mockReset();
    activate.mockReset();
    deactivate.mockReset();
    refresh.mockImplementation(async () => undefined);
    loadMore.mockImplementation(async () => undefined);
    setSourceFilter.mockImplementation(async next => {
      sourceFilter.value = next;
    });
    markRead.mockImplementation(async () => undefined);
    markAllRead.mockImplementation(async () => undefined);
    activate.mockImplementation(async () => undefined);
    deactivate.mockImplementation(() => undefined);

    installStubs();
  });

  afterEach(() => {
    restoreSfc(DropdownMenu as any);
    restoreSfc(DropdownMenuTrigger as any);
    restoreSfc(DropdownMenuContent as any);
    restoreSfc(DropdownMenuItem as any);
    restoreSfc(ChoyButton as any);
  });

  function inboxProvide(caps: { message: boolean; chat: boolean; audit: boolean; document: boolean }) {
    return {
      [CollaborationCapsKey]: caps,
      [UseNotificationsKey]: (enabled: () => boolean) => {
        void enabled();
        return {
          rows,
          loading,
          loadingMore,
          hasMore,
          error,
          loadMoreError,
          sourceFilter,
          unreadCount,
          refresh,
          loadMore,
          setSourceFilter,
          markRead,
          markAllRead,
          activate,
          deactivate,
        };
      },
    };
  }

  function mountBell(caps?: { message: boolean; chat: boolean; audit: boolean; document: boolean }) {
    return mountApp(NotificationBell as any, {
      plugins: [pinia],
      provide: inboxProvide(caps ?? { message: true, chat: true, audit: true, document: true }),
    });
  }

  test('activates on mount and refreshes when the dropdown opens', async () => {
    const mounted = mountBell();
    await flushPromises();
    expect(activate.calls.length).toBeGreaterThan(0);

    mounted.click('.open-dropdown');
    await flushPromises();
    expect(refresh.calls.length).toBeGreaterThan(0);
    mounted.unmount();
  });

  test('renders loading, error, empty, and populated dropdown states', async () => {
    loading.value = true;
    let mounted = mountBell();
    await flushPromises();
    const loadingSpinner = mounted.q('[data-testid=choy-spinner]');
    expect(loadingSpinner).not.toBeNull();
    expect(loadingSpinner?.getAttribute('aria-label') || '').toContain('Loading');
    mounted.unmount();

    loading.value = false;
    error.value = 'inbox failed';
    mounted = mountBell();
    await flushPromises();
    expect(mounted.text()).toContain('inbox failed');
    mounted.unmount();

    error.value = null;
    mounted = mountBell();
    await flushPromises();
    expect(mounted.text()).toContain('No notifications');
    mounted.unmount();

    rows.value = [
      {
        Id: 'n1',
        Model: 'partner.Partner',
        ResId: 'p1',
        AuthorUid: 'usr_author_________',
        BodyPreview: 'Hello from comments',
        IsRead: false,
        CreatedAt: '2024-01-01T12:00:00.000Z',
      },
      { Id: 'n2', IsRead: true, CreatedAt: '2024-01-02T12:00:00.000Z' },
    ];
    unreadCount.value = 1;
    mounted = mountBell();
    await flushPromises();
    expect(mounted.text()).toContain('Hello from comments');
    expect(mounted.text()).toContain('usr_author_________');
    expect(mounted.text()).toContain('New notification');
    expect(mounted.text()).toContain('Mark all read');
    mounted.unmount();
  });

  test('marks unread notifications and reacts to auth changes', async () => {
    rows.value = [{ Id: 'n1', IsRead: false }];
    unreadCount.value = 1;
    const mounted = mountBell();
    await flushPromises();

    mounted.click('[data-test="notification-item"]');
    expect(markRead.calls[0]?.[0]).toBe('n1');

    const auth = useAuthStore();
    auth.tokens = null;
    await flushPromises();
    expect(deactivate.calls.length).toBeGreaterThan(0);

    auth.tokens = authedTokens() as any;
    await flushPromises();
    expect(activate.calls.length).toBeGreaterThan(0);

    rows.value = [{ Id: 'n2', IsRead: true }];
    unreadCount.value = 0;
    await nextTick();
    markRead.mockClear();
    mounted.click('[data-test="notification-item"]');
    expect(markRead.calls.length).toBe(0);

    unreadCount.value = 2;
    rows.value = [{ Id: 'n3', IsRead: false }];
    await flushPromises();
    markAllRead.mockClear();
    mounted.click('[data-test="notification-mark-all-read"]');
    expect(markAllRead.calls.length).toBe(1);
    mounted.unmount();
  });

  test('skips auth setup when unmounted before initialization completes', async () => {
    const mounted = mountBell();
    mounted.unmount();
    await flushPromises();
    expect(deactivate.calls.length).toBeGreaterThan(0);
  });

  test('cleans up when unmounted during activate', async () => {
    let settleActivate: (() => void) | undefined;
    activate.mockImplementation(
      () =>
        new Promise<void>(resolve => {
          settleActivate = resolve;
        }),
    );
    const mounted = mountBell();
    await flushPromises();
    expect(activate.calls.length).toBeGreaterThan(0);
    mounted.unmount();
    settleActivate?.();
    await flushPromises();
    expect(deactivate.calls.length).toBeGreaterThanOrEqual(2);
  });

  test('ignores auth subscription updates when the auth state is unchanged', async () => {
    const mounted = mountBell();
    await flushPromises();
    activate.mockClear();
    // Same tokens → isAuthenticated stays true; $subscribe still fires on assignment.
    useAuthStore().tokens = { ...authedTokens() } as any;
    await flushPromises();
    // Identical auth boolean should not re-activate.
    expect(activate.calls.length).toBe(0);
    mounted.unmount();
  });

  test('ignores auth listener updates after unmount', async () => {
    const mounted = mountBell();
    await flushPromises();
    mounted.unmount();
    deactivate.mockClear();
    useAuthStore().tokens = null;
    await flushPromises();
    expect(deactivate.calls.length).toBe(0);
  });

  test('navigates even when markRead fails', async () => {
    rows.value = [{ Id: 'n_fail', Model: 'partner.Partner', ResId: 'p1', IsRead: false }];
    unreadCount.value = 1;
    markRead.mockImplementation(async () => {
      throw new Error('mark failed');
    });
    const mounted = mountBell();
    await flushPromises();
    mounted.click('[data-test="notification-item"]');
    await flushPromises();
    expect(markRead.calls.length).toBe(1);
    mounted.unmount();
  });

  test('ignores notification clicks without an id', async () => {
    rows.value = [{ IsRead: false } as any];
    unreadCount.value = 1;
    const mounted = mountBell();
    await flushPromises();
    markRead.mockClear();
    mounted.click('[data-test="notification-item"]');
    expect(markRead.calls.length).toBe(0);
    mounted.unmount();
  });

  test('does not refresh when the dropdown closes or the user is logged out', async () => {
    const mounted = mountBell();
    await flushPromises();
    refresh.mockClear();
    mounted.click('.close-dropdown');
    await flushPromises();
    expect(refresh.calls.length).toBe(0);

    useAuthStore().tokens = null;
    await flushPromises();
    refresh.mockClear();
    // Logged-out host unmounts the dropdown (v-if=isAuthenticated); no open control remains.
    expect(mounted.q('.open-dropdown')).toBeNull();
    expect(refresh.calls.length).toBe(0);
    mounted.unmount();
  });

  test('binds inbox auth when caps.message becomes available and unbinds when removed', async () => {
    const caps = reactive({ message: false, chat: false, audit: false, document: true });
    const mounted = mountApp(NotificationBell as any, {
      plugins: [pinia],
      provide: inboxProvide(caps),
    });
    await flushPromises();
    expect(activate.calls.length).toBe(0);
    expect(mounted.q('[data-testid=notification-bell-engine]')).toBeNull();

    caps.message = true;
    await flushPromises();
    expect(activate.calls.length).toBeGreaterThan(0);
    expect(mounted.q('[data-testid=notification-bell-engine]')).not.toBeNull();

    const activatesAfterBind = activate.calls.length;
    const deactivatesBeforeUnbind = deactivate.calls.length;
    caps.message = false;
    await flushPromises();
    expect(deactivate.calls.length).toBeGreaterThan(deactivatesBeforeUnbind);
    expect(mounted.q('[data-testid=notification-bell-engine]')).toBeNull();

    caps.message = true;
    await flushPromises();
    expect(activate.calls.length).toBeGreaterThan(activatesAfterBind);
    expect(mounted.q('[data-testid=notification-bell-engine]')).not.toBeNull();
    mounted.unmount();
  });

  test('chrome mode ignores caps.message transitions', async () => {
    const caps = reactive({ message: false, chat: false, audit: false, document: true });
    const mounted = mountApp(NotificationBell as any, {
      props: { count: 0 },
      plugins: [pinia],
      provide: inboxProvide(caps),
    });
    await flushPromises();
    expect(activate.calls.length).toBe(0);
    expect(mounted.q('[data-anchor="choy.notification-bell"]')).not.toBeNull();

    caps.message = true;
    await flushPromises();
    expect(activate.calls.length).toBe(0);
    caps.message = false;
    await flushPromises();
    expect(deactivate.calls.length).toBe(0);
    mounted.unmount();
  });

  test('filters by source and loads more from the footer action', async () => {
    rows.value = [{ Id: 'n1', IsRead: true, BodyPreview: 'row one', CreatedAt: '2024-01-01T12:00:00.000Z' }];
    hasMore.value = true;
    const mounted = mountBell();
    await flushPromises();
    expect(mounted.q('[data-test=notification-source-all]')).not.toBeNull();
    expect(mounted.q('[data-test=notification-source-comment]')).not.toBeNull();
    expect(mounted.q('[data-test=notification-source-chat]')).not.toBeNull();
    expect(mounted.q('#notification-source-panel')?.getAttribute('role')).toBe('tabpanel');
    expect(mounted.q('[data-test=notification-source-all]')?.getAttribute('aria-controls')).toBe(
      'notification-source-panel',
    );

    mounted.click('[data-test=notification-source-chat]');
    await flushPromises();
    expect(setSourceFilter.calls[0]?.[0]).toBe('chat');
    expect(sourceFilter.value).toBe('chat');

    loadMore.mockClear();
    mounted.click('[data-test=notification-load-more]');
    await flushPromises();
    expect(loadMore.calls.length).toBe(1);

    hasMore.value = false;
    await nextTick();
    expect(mounted.q('[data-test=notification-load-more]')).toBeNull();

    loadMoreError.value = 'page fail';
    await nextTick();
    expect(mounted.q('[data-test=notification-load-more-error]')?.textContent).toContain('page fail');
    expect(mounted.q('[data-test=notification-load-more]')?.textContent).toContain('Retry');
    loadMore.mockClear();
    mounted.click('[data-test=notification-load-more]');
    await flushPromises();
    expect(loadMore.calls.length).toBe(1);
    mounted.unmount();
  });
});
