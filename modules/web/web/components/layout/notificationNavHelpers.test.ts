// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import {
  clearModelRouteIndex,
  rebuildModelRouteIndex,
} from '@/web/web/navigation/modelRouteIndex';
import { subscribeOpenMessagePanel } from '@/web/web/composables/message-panel/messagePanelBus';
import {
  formatNotificationMeta,
  formatNotificationTitle,
  handleNotificationItemClick,
  markNotificationReadBestEffort,
  openNotificationRecord,
  tryResolveVueRouter,
} from './notificationNavHelpers';

const t = (src: string, ...args: unknown[]) => {
  if (src === 'Update on %s (%s)') return `Update on ${args[0]} (${args[1]})`;
  if (src === 'New notification') return 'New notification';
  return src;
};

describe('notificationNavHelpers', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    clearModelRouteIndex();
  });

  afterEach(() => {
    clearModelRouteIndex();
  });

  test('formatNotificationTitle prefers BodyPreview then model/resId then generic', () => {
    expect(
      formatNotificationTitle({ BodyPreview: '  hello  ', Model: 'partner.Partner', ResId: 'p1' }, t)
    ).toBe('hello');
    expect(formatNotificationTitle({ Model: 'partner.Partner', ResId: 'p1' }, t)).toBe(
      'Update on partner.Partner (p1)'
    );
    expect(formatNotificationTitle({ Model: 'partner.Partner' }, t)).toBe('New notification');
    expect(formatNotificationTitle({}, t)).toBe('New notification');
  });

  test('formatNotificationMeta joins author and timestamp branches', () => {
    expect(
      formatNotificationMeta({
        AuthorUid: 'usr_a',
        CreatedAt: '2024-01-01T12:00:00.000Z',
      })
    ).toContain('usr_a');
    expect(formatNotificationMeta({ AuthorUid: 'usr_a' })).toBe('usr_a');
    expect(formatNotificationMeta({ CreatedAt: '2024-01-01T12:00:00.000Z' })).toContain('2024');
    expect(formatNotificationMeta({})).toBe('');
  });

  test('openNotificationRecord no-ops without model/resId/router', () => {
    const push = () => undefined;
    openNotificationRecord({ row: { Model: '', ResId: 'p1' }, router: { push } });
    openNotificationRecord({ row: { Model: 'partner.Partner', ResId: '' }, router: { push } });
    openNotificationRecord({ row: { Model: 'partner.Partner', ResId: 'p1' }, router: null });
  });

  test('openNotificationRecord pushes when a detail route resolves', () => {
    const routes = [
      {
        path: '/partner/partners/:id',
        name: 'PartnerDetail',
        meta: { model: 'partner.Partner', pageKind: 'record' },
        children: [],
        components: {},
        instances: {},
      } as any,
    ];
    rebuildModelRouteIndex(routes);
    const pushes: unknown[] = [];
    openNotificationRecord({
      row: { Model: 'partner.Partner', ResId: 'p1' },
      router: {
        push: (to: unknown) => {
          pushes.push(to);
        },
        getRoutes: () => routes,
      } as any,
      route: { meta: {}, params: {} },
    });
    expect(pushes).toEqual(['/partner/partners/p1']);
  });

  test('openNotificationRecord returns when detail target is null', () => {
    const pushes: unknown[] = [];
    openNotificationRecord({
      row: { Model: 'unknown.Model', ResId: 'x1' },
      router: {
        push: (to: unknown) => {
          pushes.push(to);
        },
        getRoutes: () => [],
      } as any,
      route: {},
    });
    expect(pushes).toEqual([]);
  });

  test('openNotificationRecord swallows sync navigation errors', () => {
    openNotificationRecord({
      row: { Model: 'partner.Partner', ResId: 'p1' },
      router: {
        push: () => undefined,
        getRoutes: () => {
          throw new Error('boom');
        },
      } as any,
      route: {},
    });
  });

  test('tryResolveVueRouter returns empty when inject throws', () => {
    expect(
      tryResolveVueRouter(
        (() => {
          throw new Error('no router');
        }) as any,
        (() => {
          throw new Error('no route');
        }) as any
      )
    ).toEqual({});
  });

  test('tryResolveVueRouter returns inject results when available', () => {
    const router = { push: () => undefined };
    const route = { meta: {}, params: {} };
    expect(
      tryResolveVueRouter((() => router) as any, (() => route) as any)
    ).toEqual({ router, route });
  });

  test('markNotificationReadBestEffort swallows markRead failures', async () => {
    await markNotificationReadBestEffort(async () => {
      throw new Error('mark failed');
    }, 'n1');
    let called = false;
    await markNotificationReadBestEffort(async id => {
      called = id === 'n2';
    }, 'n2');
    expect(called).toBe(true);
  });

  test('handleNotificationItemClick opens then marks unread and skips blank ids', async () => {
    const pushes: unknown[] = [];
    const routes = [
      {
        path: '/partner/partners/:id',
        name: 'PartnerDetail',
        meta: { model: 'partner.Partner', pageKind: 'record' },
        children: [],
        components: {},
        instances: {},
      } as any,
    ];
    rebuildModelRouteIndex(routes);
    const marked: string[] = [];
    const ok = handleNotificationItemClick({
      row: {
        Id: 'n1',
        Model: 'partner.Partner',
        ResId: 'p1',
        IsRead: false,
      },
      markRead: async id => {
        marked.push(id);
      },
      resolveRouter: () => ({
        router: {
          push: (to: unknown) => {
            pushes.push(to);
          },
          getRoutes: () => routes,
        } as any,
        route: { meta: {}, params: {} },
      }),
    });
    expect(ok).toBe(true);
    expect(pushes).toEqual(['/partner/partners/p1']);
    await flushPromisesSoft();
    expect(marked).toEqual(['n1']);

    expect(
      handleNotificationItemClick({
        row: { IsRead: false } as any,
        markRead: async () => undefined,
      })
    ).toBe(false);
  });

  test('handleNotificationItemClick opens the chat panel for message.Channel', () => {
    const opened: string[] = [];
    const stop = subscribeOpenMessagePanel(req => {
      if (req.channelId) opened.push(req.channelId);
    });
    const pushes: unknown[] = [];
    const ok = handleNotificationItemClick({
      row: { Id: 'n-chat', Model: 'message.Channel', ResId: 'ch1', IsRead: true },
      markRead: async () => undefined,
      resolveRouter: () => ({
        router: {
          push: (to: unknown) => {
            pushes.push(to);
          },
        },
        route: {},
      }),
    });
    stop();
    expect(ok).toBe(true);
    expect(opened).toEqual(['ch1']);
    expect(pushes).toEqual([]);
  });
});

async function flushPromisesSoft(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}
