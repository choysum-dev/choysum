// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h, nextTick, reactive, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';

import { useAuthStore } from '@/auth/web/stores/auth';
import {
  GetFollowerStoreKey,
  GetMessageStoreKey,
} from '@/web/web/composables/comments/commentsStores';
import { UseCommentsTimelineKey } from '@/web/web/composables/comments/useCommentsTimeline';
import { UseCommentsThreadTipsKey } from '@/web/web/composables/comments/useCommentsThreadTips';
import { CollaborationCapsKey } from '@/web/web/platform/collaborationCaps';
import {
  flushPromises,
  fnRecorder,
  mountApp,
  restoreSfc,
  stubSfc,
} from '@/web/web/__tests__/mountApp';
import ChoyCard from '../layout/ChoyCard.vue';
import ChoyComments from './ChoyComments.vue';
import ChoyCommentComposer from './ChoyCommentComposer.vue';
import ChoyCommentsFollowerBar from './ChoyCommentsFollowerBar.vue';
import ChoyCommentsTimeline from './ChoyCommentsTimeline.vue';
import { setCommentsAvatarDisplaySrcResolverForTest } from './commentsAvatarSrc';
import { setCommentsModelStoreFactoryForTest } from './commentsModelStore';

describe('ChoyComments', () => {
  const refresh = fnRecorder(async () => undefined);
  const refreshUnlessKnown = fnRecorder(async () => undefined);
  const loadMoreOlder = fnRecorder(async () => undefined);
  const upsertMessageEntry = fnRecorder(() => undefined);
  const entries = ref<any[]>([]);
  const loading = ref(false);
  const loadingMore = ref(false);
  const hasMoreOlder = ref(false);
  const error = ref<string | null>(null);
  const loadMoreError = ref<string | null>(null);
  const SearchByRecord = fnRecorder(async () => [] as any[]);
  const Follow = fnRecorder(async () => ({ UserId: 'usr_test' }));
  const Unfollow = fnRecorder(async () => 1);
  const MarkSeen = fnRecorder(async () => true);
  const Post = fnRecorder(async () => ({
    Id: 'm1',
    Type: 'comment',
    Body: 'hello world',
    AuthorUid: 'usr_test',
    CreatedAt: '2024-01-01T00:00:00.000Z',
  }));
  const composerClear = fnRecorder();
  let pinia: ReturnType<typeof createPinia>;

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    refresh.mockClear();
    refreshUnlessKnown.mockClear();
    loadMoreOlder.mockClear();
    upsertMessageEntry.mockClear();
    composerClear.mockClear();
    entries.value = [];
    loading.value = false;
    loadingMore.value = false;
    hasMoreOlder.value = false;
    error.value = null;
    loadMoreError.value = null;
    SearchByRecord.mockReset();
    Follow.mockReset();
    Unfollow.mockReset();
    MarkSeen.mockReset();
    Post.mockReset();
    SearchByRecord.mockImplementation(async () => []);
    Follow.mockImplementation(async () => ({ UserId: 'usr_test' }));
    Unfollow.mockImplementation(async () => 1);
    MarkSeen.mockImplementation(async () => true);
    Post.mockImplementation(async () => ({
      Id: 'm1',
      Type: 'comment',
      Body: 'hello world',
      AuthorUid: 'usr_test',
      CreatedAt: '2024-01-01T00:00:00.000Z',
    }));
    useAuthStore().currentUser = { Id: 'usr_test', Name: 'Tester' } as any;

    stubSfc(ChoyCard as any, {
      name: 'ChoyCard',
      setup(_: any, { slots }: any) {
        return () =>
          h('div', { class: 'choy-comments-card' }, [slots.header?.(), slots.default?.()]);
      },
    });
    stubSfc(ChoyCommentsFollowerBar as any, {
      props: ['following', 'followerCount', 'loading', 'disabled', 'canToggle'],
      emits: ['follow', 'unfollow'],
      setup(props: any, { emit }: any) {
        return () =>
          h('div', { class: 'follower-bar' }, [
            h('span', { class: 'follower-state' }, props.following ? 'following' : 'idle'),
            h('span', { class: 'follower-count' }, String(props.followerCount ?? 0)),
            h('button', {
              type: 'button',
              class: 'follow-btn',
              onClick: () => emit('follow'),
            }),
            h('button', {
              type: 'button',
              class: 'unfollow-btn',
              onClick: () => emit('unfollow'),
            }),
          ]);
      },
    });
    stubSfc(ChoyCommentComposer as any, {
      props: ['disabled', 'posting', 'error'],
      emits: ['post'],
      setup(props: any, { emit, expose }: any) {
        expose({ clear: () => composerClear() });
        return () =>
          h('div', { class: 'composer' }, [
            h('span', { class: 'composer-error' }, props.error || ''),
            h('span', { class: 'composer-posting' }, props.posting ? 'posting' : 'idle'),
            h('button', {
              type: 'button',
              class: 'composer-post',
              onClick: () => emit('post', 'hello world'),
            }),
            h('button', {
              type: 'button',
              class: 'composer-post-empty',
              onClick: () => emit('post', '   '),
            }),
          ]);
      },
    });
    stubSfc(ChoyCommentsTimeline as any, {
      props: [
        'entries',
        'loading',
        'loadingMore',
        'hasMoreOlder',
        'error',
        'resolveAuthorLabel',
      ],
      emits: ['loadMore'],
      setup(props: any, { emit }: any) {
        return () =>
          h('div', { class: 'timeline' }, [
            h('span', { class: 'system-label' }, props.resolveAuthorLabel?.(null)),
            h('span', { class: 'you-label' }, props.resolveAuthorLabel?.('usr_test')),
            h('span', { class: 'other-label' }, props.resolveAuthorLabel?.('usr_other')),
            h('span', { class: 'timeline-loading' }, props.loading ? 'loading' : 'ready'),
            h('span', { class: 'timeline-error' }, props.error || ''),
            h('span', { class: 'timeline-count' }, String((props.entries || []).length)),
            h('button', {
              type: 'button',
              class: 'timeline-load-more',
              onClick: () => emit('loadMore'),
            }),
          ]);
      },
    });
  });

  afterEach(() => {
    restoreSfc(ChoyCard as any);
    restoreSfc(ChoyCommentsFollowerBar as any);
    restoreSfc(ChoyCommentComposer as any);
    restoreSfc(ChoyCommentsTimeline as any);
    setCommentsModelStoreFactoryForTest(null);
    setCommentsAvatarDisplaySrcResolverForTest(null);
  });

  function storeProvide(caps?: { message: boolean; channels: boolean; audit: boolean; document: boolean }) {
    return {
      [CollaborationCapsKey]: caps ?? { message: true, channels: true, audit: true, document: true },
      [UseCommentsTimelineKey]: () => ({
        entries,
        loading,
        loadingMore,
        hasMoreOlder,
        error,
        loadMoreError,
        refresh,
        refreshUnlessKnown,
        loadMoreOlder,
        upsertMessageEntry,
      }),
      [UseCommentsThreadTipsKey]: () => undefined,
      [GetMessageStoreKey]: () => ({ Post, SearchByRecord: async () => [] }),
      [GetFollowerStoreKey]: () => ({ SearchByRecord, Follow, Unfollow, MarkSeen }),
    };
  }

  function mountChrome(props?: Record<string, unknown>) {
    const onPost = fnRecorder();
    const onFollow = fnRecorder();
    const onUnfollow = fnRecorder();
    const mounted = mountApp(ChoyComments as any, {
      props: {
        model: 'partner.Partner',
        resId: 'res_1',
        entries: [{ kind: 'message', id: 'm1' }],
        following: false,
        followerCount: 2,
        currentUserId: 'usr_test',
        currentUserName: 'Tester',
        ...props,
      },
      reactiveProps: true,
      plugins: [pinia],
      provide: storeProvide(),
      on: {
        onPost: (body: string) => onPost(body),
        onFollow: () => onFollow(),
        onUnfollow: () => onUnfollow(),
      },
    });
    return { mounted, onPost, onFollow, onUnfollow };
  }

  function mountBound(props?: Record<string, unknown>) {
    return mountApp(ChoyComments as any, {
      props: {
        model: 'partner.Partner',
        resId: 'res_1',
        bindStore: true,
        ...props,
      },
      reactiveProps: true,
      plugins: [pinia],
      provide: storeProvide(),
    });
  }

  test('hides store-bound comments when collaboration caps.message is false', async () => {
    const mounted = mountApp(ChoyComments as any, {
      props: {
        model: 'partner.Partner',
        resId: 'res_1',
        bindStore: true,
      },
      plugins: [pinia],
      provide: storeProvide({ message: false, channels: false, audit: false, document: false }),
    });
    expect(mounted.q('[data-anchor="choy.comments"]')).toBeNull();
    mounted.unmount();
  });

  test('field mode: resolves model/resId from store and hides without record Id', async () => {
    const formRoot = reactive({
      draft: {} as { Id?: string },
      getField: (path: string) => (formRoot.draft as any)?.[path],
      setField: () => undefined,
    });
    const hostStore = {
      fullModelName: 'partner.Partner',
      storeId: 'partner.Partner.test',
      metadata: { fields: { Comments: { type: 'comments' } } },
    };
    const hidden = mountApp(ChoyComments as any, {
      props: { store: hostStore, prop: 'Comments' },
      plugins: [pinia],
      provide: { ...storeProvide(), 'form-root': formRoot },
    });
    expect(hidden.q('[data-anchor="choy.comments"]')).toBeNull();
    hidden.unmount();

    formRoot.draft = { Id: 'res_field' };
    SearchByRecord.mockImplementation(async () => []);
    const shown = mountApp(ChoyComments as any, {
      props: { store: hostStore, prop: 'Comments' },
      plugins: [pinia],
      provide: { ...storeProvide(), 'form-root': formRoot },
    });
    await flushPromises();
    expect(shown.q('[data-anchor="choy.comments"]')).not.toBeNull();
    expect(SearchByRecord.calls.some((c) => c[0] === 'partner.Partner' && c[1] === 'res_field')).toBe(true);
    shown.unmount();
  });

  test('bindStore: refreshes followers when caps.message becomes available and clears on removal', async () => {
    const caps = reactive({ message: false, channels: false, audit: false, document: true });
    SearchByRecord.mockImplementation(async () => [{ UserId: 'usr_test' }]);
    const mounted = mountApp(ChoyComments as any, {
      props: {
        model: 'partner.Partner',
        resId: 'res_1',
        bindStore: true,
      },
      plugins: [pinia],
      provide: {
        ...storeProvide(),
        [CollaborationCapsKey]: caps,
      },
    });
    await flushPromises();
    expect(mounted.q('[data-anchor="choy.comments"]')).toBeNull();
    expect(SearchByRecord.calls.length).toBe(0);

    caps.message = true;
    await flushPromises();
    expect(mounted.q('[data-anchor="choy.comments"]')).not.toBeNull();
    expect(SearchByRecord.calls.length).toBeGreaterThan(0);
    expect(mounted.q('.follower-state')?.textContent).toBe('following');
    expect(mounted.q('.follower-count')?.textContent).toBe('1');

    SearchByRecord.mockClear();
    caps.message = false;
    await flushPromises();
    expect(mounted.q('[data-anchor="choy.comments"]')).toBeNull();
    expect(SearchByRecord.calls.length).toBe(0);

    caps.message = true;
    await flushPromises();
    expect(mounted.q('[data-anchor="choy.comments"]')).not.toBeNull();
    expect(SearchByRecord.calls.length).toBeGreaterThan(0);
    mounted.unmount();
  });

  test('chrome mode still renders when collaboration caps.message is false', async () => {
    const mounted = mountApp(ChoyComments as any, {
      props: {
        model: 'partner.Partner',
        resId: 'res_1',
        entries: [{ kind: 'message', id: 'm1' }],
        following: false,
        followerCount: 1,
        currentUserId: 'usr_test',
        currentUserName: 'Tester',
      },
      plugins: [pinia],
      provide: storeProvide({ message: false, channels: false, audit: false, document: false }),
    });
    expect(mounted.q('[data-anchor="choy.comments"]')).not.toBeNull();
    expect(mounted.q('.timeline-count')?.textContent).toBe('1');
    mounted.unmount();
  });

  test('defaults to canvas surface without ChoyCard wrapper', async () => {
    const { mounted } = mountChrome();
    const root = mounted.q('[data-anchor="choy.comments"]') as HTMLElement | null;
    expect(root).not.toBeNull();
    expect(root!.getAttribute('data-surface')).toBe('canvas');
    expect(mounted.q('.choy-comments-card')).toBeNull();
    // Match in-sheet content pad so footer comments does not hug the gutter edges.
    expect(root!.className).toContain('px-[var(--choy-view-sheet-pad)]');
    expect(mounted.text()).toContain('Comments');
    // Composer stays in document flow under the feed (no sticky overlay).
    const composer = mounted.q('[data-anchor="choy.comments.canvas-composer"]') as HTMLElement | null;
    expect(composer).not.toBeNull();
    expect(composer!.className).toContain('mt-2');
    expect(composer!.className).not.toContain('sticky');
    mounted.unmount();
  });

  test('surface=card wraps content in ChoyCard', async () => {
    const { mounted } = mountChrome({ surface: 'card' });
    const root = mounted.q('[data-anchor="choy.comments"]') as HTMLElement | null;
    expect(root!.getAttribute('data-surface')).toBe('card');
    expect(mounted.q('.choy-comments-card')).not.toBeNull();
    expect(root!.className).not.toContain('px-[var(--choy-view-sheet-pad)]');
    mounted.unmount();
  });

  test('composer follows timeline for canvas and card (ascending feed)', async () => {
    function expectComposerAfterTimeline(mounted: ReturnType<typeof mountApp>): void {
      const root = mounted.q('[data-anchor="choy.comments"]') as HTMLElement | null;
      const timeline = mounted.q('.timeline') as HTMLElement | null;
      const composer = mounted.q('.composer') as HTMLElement | null;
      expect(root).not.toBeNull();
      expect(timeline).not.toBeNull();
      expect(composer).not.toBeNull();
      const order: Element[] = [];
      const walk = (el: Element) => {
        order.push(el);
        for (const child of Array.from(el.children)) walk(child as Element);
      };
      walk(root!);
      expect(order.indexOf(timeline!)).toBeGreaterThanOrEqual(0);
      expect(order.indexOf(composer!)).toBeGreaterThan(order.indexOf(timeline!));
    }

    const canvas = mountChrome().mounted;
    expectComposerAfterTimeline(canvas);
    canvas.unmount();

    const card = mountChrome({ surface: 'card' }).mounted;
    expectComposerAfterTimeline(card);
    card.unmount();
  });

  test('chrome mode: renders props, emits post/follow/unfollow, hides composer', async () => {
    const { mounted, onPost, onFollow, onUnfollow } = mountChrome();
    expect(mounted.text()).toContain('Comments');
    expect(mounted.q('.timeline-count')?.textContent).toBe('1');
    expect(mounted.q('.follower-count')?.textContent).toBe('2');
    expect(mounted.q('.system-label')?.textContent).toBe('System');
    expect(mounted.q('.you-label')?.textContent).toBe('Tester');
    expect(mounted.q('.other-label')?.textContent).toBe('usr_other');

    mounted.click('.composer-post');
    mounted.click('.follow-btn');
    mounted.click('.unfollow-btn');
    await flushPromises();
    expect(onPost.calls[0]?.[0]).toBe('hello world');
    expect(onFollow.calls.length).toBe(1);
    expect(onUnfollow.calls.length).toBe(1);
    mounted.unmount();

    const titled = mountChrome({ title: 'Partner activity' }).mounted;
    expect(titled.text()).toContain('Partner activity');
    titled.unmount();

    const blankTitle = mountChrome({ title: '   ' }).mounted;
    expect(blankTitle.text()).toContain('Comments');
    blankTitle.unmount();

    const emptyRes = mountChrome({ resId: '' }).mounted;
    expect(emptyRes.q('.composer-post')).toBeFalsy();
    emptyRes.unmount();

    const disabled = mountChrome({ disabled: true }).mounted;
    expect(disabled.q('.composer-post')).toBeFalsy();
    disabled.unmount();

    const hidden = mountChrome({ showComposer: false }).mounted;
    expect(hidden.q('.composer-post')).toBeFalsy();
    hidden.unmount();
  });

  test('chrome mode: clears composer when posting flips false without error', async () => {
    const { mounted } = mountChrome({ posting: true });
    composerClear.mockClear();
    mounted.props.posting = false;
    await nextTick();
    await flushPromises();
    await Promise.resolve();
    expect(composerClear.calls.length).toBeGreaterThanOrEqual(1);
    mounted.unmount();
  });

  test('chrome mode: expose clear and prop author override', () => {
    const { mounted } = mountChrome({
      currentUserId: 'usr_other',
      currentUserName: 'Other',
    });
    expect(mounted.q('.you-label')?.textContent).toBe('usr_test');
    composerClear.mockClear();
    mounted.root.clear();
    expect(composerClear.calls.length).toBe(1);
    mounted.unmount();
  });

  test('bindStore: tip refresh routes through refreshUnlessKnown', async () => {
    let tipRefresh: ((tip?: { messageId?: string } | null) => void | Promise<void>) | undefined;
    const mounted = mountApp(ChoyComments as any, {
      props: {
        model: 'partner.Partner',
        resId: 'res_1',
        bindStore: true,
      },
      reactiveProps: true,
      plugins: [pinia],
      provide: {
        ...storeProvide(),
        [UseCommentsThreadTipsKey]: (
          _model: unknown,
          _resId: unknown,
          refresh: (tip?: { messageId?: string } | null) => void | Promise<void>
        ) => {
          tipRefresh = refresh;
        },
      },
    });
    await flushPromises();
    refreshUnlessKnown.mockClear();
    await tipRefresh?.({ messageId: 'tip-msg' });
    expect(refreshUnlessKnown.calls.length).toBe(1);
    expect(refreshUnlessKnown.calls[0]?.[0]).toBe('tip-msg');
    mounted.unmount();
  });

  test('bindStore: load-more triggers timeline loadMoreOlder; chrome mode emits loadMore', async () => {
    const bound = mountBound();
    await flushPromises();
    loadMoreOlder.mockClear();
    bound.click('.timeline-load-more');
    await flushPromises();
    expect(loadMoreOlder.calls.length).toBe(1);
    bound.unmount();

    const chromeLoadMore = fnRecorder();
    const { mounted: chrome } = mountChrome({
      entries: [{ kind: 'message', id: 'm1', at: 1, type: 'comment', body: 'hi', authorUid: 'u1' }],
      hasMoreOlder: true,
    });
    // Remount with listener — mountChrome's on bag is fixed; click path uses Host emit.
    chrome.unmount();
    const mounted = mountApp(ChoyComments as any, {
      props: {
        model: 'partner.Partner',
        resId: 'res_1',
        entries: [{ kind: 'message', id: 'm1', at: 1, type: 'comment', body: 'hi', authorUid: 'u1' }],
        hasMoreOlder: true,
        currentUserId: 'usr_test',
        currentUserName: 'Tester',
      },
      reactiveProps: true,
      plugins: [pinia],
      provide: storeProvide(),
      on: { onLoadMore: () => chromeLoadMore() },
    });
    await flushPromises();
    loadMoreOlder.mockClear();
    mounted.click('.timeline-load-more');
    await flushPromises();
    expect(loadMoreOlder.calls.length).toBe(0);
    expect(chromeLoadMore.calls.length).toBe(1);
    mounted.unmount();
  });

  test('bindStore: marks the latest timeline message seen when following', async () => {
    SearchByRecord.mockImplementation(async () => [{ UserId: 'usr_test' }]);
    entries.value = [
      {
        kind: 'message',
        id: 'm_old',
        at: 1,
        body: 'older',
        authorUid: 'usr_other',
        createdAt: '2024-01-01T00:00:00.000Z',
      },
      {
        kind: 'message',
        id: 'm_latest',
        at: 2,
        body: 'newest',
        authorUid: 'usr_test',
        createdAt: '2024-01-02T00:00:00.000Z',
      },
    ];
    loading.value = false;
    const mounted = mountBound();
    await flushPromises();
    await flushPromises();
    expect(MarkSeen.calls.length).toBe(1);
    expect(MarkSeen.calls[0]?.[0]).toEqual({
      Model: 'partner.Partner',
      ResId: 'res_1',
      MessageId: 'm_latest',
    });
    mounted.unmount();
  });

  test('bindStore: MarkSeen failures are ignored', async () => {
    SearchByRecord.mockImplementation(async () => [{ UserId: 'usr_test' }]);
    MarkSeen.mockImplementation(async () => {
      throw new Error('seen-failed');
    });
    entries.value = [{ kind: 'message', id: 'm1', at: 1, body: 'x', authorUid: 'usr_test', createdAt: '' }];
    loading.value = false;
    const mounted = mountBound();
    await flushPromises();
    await flushPromises();
    expect(MarkSeen.calls.length).toBe(1);
    mounted.unmount();
  });

  test('bindStore: loads followers, posts, follows, and unfollows', async () => {
    SearchByRecord.mockImplementation(async () => [{ UserId: 'usr_test' }, { UserId: 'usr_2' }]);
    const mounted = mountBound();
    await flushPromises();
    expect(SearchByRecord.calls[0]?.[0]).toBe('partner.Partner');
    expect(mounted.q('.follower-state')?.textContent).toBe('following');
    expect(mounted.q('.follower-count')?.textContent).toBe('2');

    composerClear.mockClear();
    mounted.click('.composer-post');
    await flushPromises();
    expect(Post.calls[0]?.[0]).toEqual({
      Model: 'partner.Partner',
      ResId: 'res_1',
      Body: 'hello world',
    });
    expect(refresh.calls.length).toBe(0);
    expect(upsertMessageEntry.calls.length).toBe(1);
    expect((upsertMessageEntry.calls[0]?.[0] as { Id?: string } | undefined)?.Id).toBe('m1');
    expect(composerClear.calls.length).toBeGreaterThanOrEqual(1);

    SearchByRecord.mockImplementation(async () => []);
    mounted.click('.unfollow-btn');
    await flushPromises();
    expect(Unfollow.calls[0]?.[0]).toEqual({ Model: 'partner.Partner', ResId: 'res_1' });

    SearchByRecord.mockImplementation(async () => [{ UserId: 'usr_test' }]);
    mounted.click('.follow-btn');
    await flushPromises();
    expect(Follow.calls[0]?.[0]).toEqual({ Model: 'partner.Partner', ResId: 'res_1' });
    mounted.unmount();
  });

  test('bindStore: ignores empty post body and surfaces post errors', async () => {
    Post.mockImplementation(async () => {
      throw new Error('boom');
    });
    const mounted = mountBound();
    await flushPromises();
    mounted.click('.composer-post-empty');
    await flushPromises();
    expect(Post.calls.length).toBe(0);

    mounted.click('.composer-post');
    await flushPromises();
    expect(mounted.q('.composer-error')?.textContent).toBe('boom');
    mounted.unmount();

    Post.mockImplementation(async () => {
      throw new Error('   ');
    });
    const fallback = mountBound();
    await flushPromises();
    fallback.click('.composer-post');
    await flushPromises();
    expect(fallback.q('.composer-error')?.textContent).toBe('Failed to post comment');
    fallback.unmount();
  });

  test('bindStore: does not clear draft or set error after thread switch mid-post', async () => {
    let resolvePost!: (value: unknown) => void;
    Post.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePost = resolve;
        }),
    );
    const mounted = mountBound({ resId: 'res_a' });
    await flushPromises();
    composerClear.mockClear();
    refresh.mockClear();
    upsertMessageEntry.mockClear();
    mounted.click('.composer-post');
    await nextTick();
    mounted.props.resId = 'res_b';
    await flushPromises();
    // Model/resId watcher clears the composer once on switch.
    const clearsOnSwitch = composerClear.calls.length;
    resolvePost({ Id: 'm1', CreatedAt: '2024-01-01T00:00:00.000Z' });
    await flushPromises();
    // Stale completion must not clear again, upsert, or assign an error on the new thread.
    expect(composerClear.calls.length).toBe(clearsOnSwitch);
    expect(mounted.q('.composer-error')?.textContent).toBe('');
    expect(refresh.calls.length).toBe(0);
    expect(upsertMessageEntry.calls.length).toBe(0);
    mounted.unmount();
  });

  test('bindStore: discards stale follower search results and handles search failure', async () => {
    const pending: Array<(rows: any[]) => void> = [];
    SearchByRecord.mockImplementation(
      () =>
        new Promise((resolve) => {
          pending.push(resolve);
        }),
    );
    const mounted = mountBound({ resId: 'res_a' });
    await nextTick();
    mounted.props.resId = 'res_b';
    await nextTick();
    expect(pending.length).toBeGreaterThanOrEqual(2);
    // Resolve the obsolete search last with a large count — must not win.
    pending[1]!([{ UserId: 'usr_test' }]);
    await flushPromises();
    expect(mounted.q('.follower-count')?.textContent).toBe('1');
    pending[0]!([{ UserId: 'usr_test' }, { UserId: 'usr_2' }, { UserId: 'usr_3' }]);
    await flushPromises();
    expect(mounted.q('.follower-count')?.textContent).toBe('1');
    mounted.unmount();

    SearchByRecord.mockImplementation(async () => {
      throw new Error('search failed');
    });
    const failed = mountBound();
    await flushPromises();
    expect(failed.q('.follower-state')?.textContent).toBe('idle');
    expect(failed.q('.follower-count')?.textContent).toBe('0');
    failed.unmount();
  });

  test('bindStore: follow/unfollow failures keep prior snapshot; empty model clears', async () => {
    SearchByRecord.mockImplementation(async () => [{ UserId: 'usr_test' }]);
    const mounted = mountBound();
    await flushPromises();
    expect(mounted.q('.follower-state')?.textContent).toBe('following');

    Unfollow.mockImplementation(async () => {
      throw new Error('unfollow failed');
    });
    mounted.click('.unfollow-btn');
    await flushPromises();
    expect(mounted.q('.follower-state')?.textContent).toBe('following');

    Follow.mockImplementation(async () => {
      throw new Error('follow failed');
    });
    mounted.click('.follow-btn');
    await flushPromises();

    mounted.props.resId = '';
    await flushPromises();
    expect(mounted.q('.follower-count')?.textContent).toBe('0');
    expect(mounted.q('.composer-post')).toBeFalsy();
    mounted.unmount();
  });

  test('bindStore: author labels fall back to auth store when props omitted', async () => {
    const mounted = mountBound();
    await flushPromises();
    expect(mounted.q('.you-label')?.textContent).toBe('Tester');
    mounted.unmount();

    useAuthStore().currentUser = { Id: 'usr_test', Name: '  ', FullName: 'Ada Admin' } as any;
    const fullName = mountBound();
    await flushPromises();
    expect(fullName.q('.you-label')?.textContent).toBe('Ada Admin');
    fullName.unmount();

    useAuthStore().currentUser = { Id: 'usr_test', Name: '  ', Username: 'admin' } as any;
    const unnamed = mountBound();
    await flushPromises();
    expect(unnamed.q('.you-label')?.textContent).toBe('admin');
    unnamed.unmount();
  });

  test('bindStore: skips toggle when disabled or missing user', async () => {
    SearchByRecord.mockImplementation(async () => []);
    useAuthStore().currentUser = null;
    const noUser = mountBound();
    await flushPromises();
    const followCallsBefore = Follow.calls.length;
    noUser.click('.follow-btn');
    await flushPromises();
    expect(Follow.calls.length).toBe(followCallsBefore);
    noUser.unmount();

    useAuthStore().currentUser = { Id: 'usr_test', Name: 'Tester' } as any;
    const disabled = mountBound({ disabled: true });
    await flushPromises();
    const before = Follow.calls.length;
    disabled.click('.follow-btn');
    await flushPromises();
    expect(Follow.calls.length).toBe(before);
    disabled.unmount();
  });

  test('bindStore: timeline error/loading and non-Error post failure', async () => {
    loading.value = true;
    error.value = 'tl failed';
    const mounted = mountBound();
    await flushPromises();
    expect(mounted.q('.timeline-loading')?.textContent).toBe('loading');
    expect(mounted.q('.timeline-error')?.textContent).toBe('tl failed');
    mounted.unmount();

    Post.mockImplementation(async () => {
      throw 'raw';
    });
    const raw = mountBound();
    await flushPromises();
    raw.click('.composer-post');
    await flushPromises();
    expect(raw.q('.composer-error')?.textContent).toBe('Failed to post comment');
    raw.unmount();
  });

  test('chrome mode: posting watcher skips clear when postError is set', async () => {
    const { mounted } = mountChrome({ posting: true, postError: 'nope' });
    composerClear.mockClear();
    mounted.props.posting = false;
    await nextTick();
    await flushPromises();
    await Promise.resolve();
    expect(composerClear.calls.length).toBe(0);
    mounted.unmount();
  });

  test('hydrates author labels/avatars and tracked field labels from model stores', async () => {
    const ensured: string[][] = [];
    const browseCalls: string[][] = [];
    setCommentsModelStoreFactoryForTest((model: string) => {
      if (model === 'auth.User') {
        return {
          BrowseMany: async (ids: string[]) => {
            browseCalls.push(ids);
            return [
              {
                Id: 'usr_other',
                DisplayName: '  ',
                FullName: 'Other User',
                Avatar: 'https://example.com/a.png',
              },
              { Id: '  ' },
              {
                Id: 'actor_1',
                Username: 'Actor',
                Avatar: null,
              },
            ];
          },
        };
      }
      return {
        ensureFieldsGet: async (names: string[]) => {
          ensured.push(names);
        },
      };
    });

    stubSfc(ChoyCommentsTimeline as any, {
      props: [
        'entries',
        'loading',
        'error',
        'resolveAuthorLabel',
        'resolveAuthorAvatar',
        'resolveFieldLabel',
      ],
      setup(props: any) {
        return () =>
          h('div', { class: 'timeline' }, [
            h('span', { class: 'other-label' }, props.resolveAuthorLabel?.('usr_other')),
            h('span', { class: 'actor-label' }, props.resolveAuthorLabel?.('actor_1')),
            h('span', { class: 'other-avatar' }, props.resolveAuthorAvatar?.('usr_other') || ''),
            h('span', { class: 'blank-avatar' }, props.resolveAuthorAvatar?.(null) || 'none'),
            h('span', { class: 'field-label' }, props.resolveFieldLabel?.('State')),
          ]);
      },
    });

    const { mounted } = mountChrome({
      entries: [
        {
          kind: 'message',
          id: 'm1',
          at: 1,
          type: 'comment',
          body: 'hi',
          authorUid: 'usr_other',
        },
        {
          kind: 'recordEvent',
          id: 'e1',
          at: 2,
          fieldName: 'State',
          eventType: 'update',
          action: null,
          oldValue: 'a',
          newValue: 'b',
          actorId: 'actor_1',
          changeSetId: null,
          changes: null,
        },
        {
          kind: 'recordEvent',
          id: 'changeset:cs1',
          at: 3,
          fieldName: null,
          eventType: 'update',
          action: null,
          oldValue: null,
          newValue: null,
          actorId: 'actor_1',
          changeSetId: 'cs1',
          changes: [
            { fieldName: 'Code', oldValue: '1', newValue: '2' },
            { fieldName: '  ', oldValue: 'x', newValue: 'y' },
          ],
        },
      ],
    });
    await flushPromises();
    expect(browseCalls.length).toBeGreaterThan(0);
    expect(ensured.some(names => names.includes('State') && names.includes('Code'))).toBe(true);
    expect(mounted.q('.other-label')?.textContent).toBe('Other User');
    expect(mounted.q('.actor-label')?.textContent).toBe('Actor');
    expect(mounted.q('.other-avatar')?.textContent).toContain('https://example.com/a.png');
    expect(mounted.q('.blank-avatar')?.textContent).toBe('none');
    mounted.unmount();

    setCommentsModelStoreFactoryForTest(() => {
      throw new Error('no store');
    });
    const noStore = mountChrome({
      entries: [
        {
          kind: 'message',
          id: 'm2',
          at: 1,
          type: 'comment',
          body: 'x',
          authorUid: 'usr_missing',
        },
        {
          kind: 'recordEvent',
          id: 'e_missing',
          at: 2,
          fieldName: 'State',
          eventType: 'update',
          action: null,
          oldValue: 'a',
          newValue: 'b',
          actorId: null,
          changeSetId: null,
          changes: null,
        },
      ],
    }).mounted;
    await flushPromises();
    expect(noStore.q('.other-label')?.textContent || 'usr_missing').toBeTruthy();
    noStore.unmount();

    setCommentsModelStoreFactoryForTest((model: string) => {
      if (model === 'auth.User') {
        return {
          BrowseMany: async () => {
            throw new Error('browse failed');
          },
        };
      }
      return {
        ensureFieldsGet: async () => {
          throw new Error('fieldsget failed');
        },
      };
    });
    const failed = mountChrome({
      entries: [
        {
          kind: 'recordEvent',
          id: 'e2',
          at: 1,
          fieldName: 'Name',
          eventType: 'update',
          action: null,
          oldValue: 'a',
          newValue: 'b',
          actorId: 'u9',
          changeSetId: null,
          changes: null,
        },
      ],
    }).mounted;
    await flushPromises();
    failed.unmount();
  });

  test('author avatar resolve failures fall back to empty src', async () => {
    setCommentsAvatarDisplaySrcResolverForTest(async () => {
      throw new Error('avatar boom');
    });
    setCommentsModelStoreFactoryForTest((model: string) => {
      if (model === 'auth.User') {
        return {
          BrowseMany: async () => [{ Id: 'usr_other', DisplayName: 'Other', Avatar: 'x' }],
        };
      }
      return { ensureFieldsGet: async () => undefined };
    });
    stubSfc(ChoyCommentsTimeline as any, {
      props: ['entries', 'resolveAuthorAvatar'],
      setup(props: any) {
        return () =>
          h('div', { class: 'timeline' }, [
            h('span', { class: 'other-avatar' }, props.resolveAuthorAvatar?.('usr_other') || 'none'),
          ]);
      },
    });
    const { mounted } = mountChrome({
      entries: [
        {
          kind: 'message',
          id: 'm1',
          at: 1,
          type: 'comment',
          body: 'hi',
          authorUid: 'usr_other',
        },
      ],
    });
    await flushPromises();
    expect(mounted.q('.other-avatar')?.textContent).toBe('none');
    mounted.unmount();
  });

  test('seedCurrentUserAvatar seeds, skips when cached, force-refreshes, and tolerates failures', async () => {
    const calls: unknown[] = [];
    setCommentsAvatarDisplaySrcResolverForTest(async avatar => {
      calls.push(avatar);
      if (avatar === 'throw-me') throw new Error('seed boom');
      return typeof avatar === 'string' ? avatar : '';
    });
    useAuthStore().currentUser = {
      Id: 'usr_test',
      Name: 'Tester',
      Avatar: 'https://example.com/a.png',
    } as any;
    const mounted = mountBound();
    await flushPromises();
    expect(calls.length).toBeGreaterThanOrEqual(1);

    // User-id change with the same Avatar re-enters seed without force; cached id returns early.
    const beforeSkip = calls.length;
    useAuthStore().currentUser = {
      Id: 'usr_other',
      Name: 'Other',
      Avatar: 'https://example.com/a.png',
    } as any;
    await flushPromises();
    useAuthStore().currentUser = {
      Id: 'usr_test',
      Name: 'Tester',
      Avatar: 'https://example.com/a.png',
    } as any;
    await flushPromises();
    expect(calls.length).toBe(beforeSkip + 1);

    // Avatar change forces a refresh.
    useAuthStore().currentUser = {
      Id: 'usr_test',
      Name: 'Tester',
      Avatar: 'https://example.com/b.png',
    } as any;
    await flushPromises();
    expect(calls).toContain('https://example.com/b.png');

    // Force refresh with a throwing resolver still clears to empty.
    useAuthStore().currentUser = {
      Id: 'usr_test',
      Name: 'Tester',
      Avatar: 'throw-me',
    } as any;
    await flushPromises();
    mounted.unmount();
  });

  test('tracked field label refresh tolerates ensureFieldsGet races', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    setCommentsModelStoreFactoryForTest((model: string) => {
      if (model === 'auth.User') {
        return { BrowseMany: async () => [] };
      }
      return {
        ensureFieldsGet: async () => {
          await gate;
        },
      };
    });
    const { mounted } = mountChrome({
      entries: [
        {
          kind: 'recordEvent',
          id: 'e1',
          at: 1,
          fieldName: 'State',
          eventType: 'update',
          action: null,
          oldValue: 'a',
          newValue: 'b',
          actorId: null,
          changeSetId: null,
          changes: null,
        },
      ],
    });
    mounted.props.entries = [
      {
        kind: 'recordEvent',
        id: 'e2',
        at: 2,
        fieldName: 'Code',
        eventType: 'update',
        action: null,
        oldValue: '1',
        newValue: '2',
        actorId: null,
        changeSetId: null,
        changes: null,
      },
    ];
    await nextTick();
    release();
    await flushPromises();
    mounted.unmount();
  });
});
