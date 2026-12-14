// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import type { MessagePanelMessageRow } from '@/web/web/composables/message-panel/messagePanelStores';
import { buildChatTimeline } from '@/web/web/composables/message-panel/messagePanelLabels';
import ChoyMessageBubbleList from './ChoyMessageBubbleList.vue';

const baseRow = (id: string, authorUid: string, body: string): MessagePanelMessageRow => ({
  Id: id,
  AuthorUid: authorUid,
  Body: body,
  CreatedAt: '2026-12-13T10:00:00Z',
});

describe('ChoyMessageBubbleList mount', () => {
  test('thread empty, loading, and populated timelines', async () => {
    const own = (row: MessagePanelMessageRow) => row.AuthorUid === 'u1';
    const label = (row: MessagePanelMessageRow) => (row.AuthorUid === 'u2' ? 'Bob' : String(row.AuthorUid));

    const loading = mountApp(ChoyMessageBubbleList as any, {
      props: {
        variant: 'thread',
        timeline: [],
        messageCount: 0,
        loading: true,
        getAuthorLabel: label,
        isOwn: own,
      },
    });
    await flushPromises();
    expect(loading.q('[data-testid=choy-spinner]')).not.toBeNull();
    loading.unmount();

    const empty = mountApp(ChoyMessageBubbleList as any, {
      props: {
        variant: 'thread',
        timeline: [],
        messageCount: 0,
        getAuthorLabel: label,
        isOwn: own,
      },
    });
    await flushPromises();
    expect(empty.text()).toContain('Say hello');
    empty.unmount();

    const rows = [
      baseRow('m1', 'u2', 'hello'),
      baseRow('m2', 'u1', 'reply'),
    ];
    const populated = mountApp(ChoyMessageBubbleList as any, {
      props: {
        variant: 'thread',
        timeline: buildChatTimeline(rows),
        messageCount: rows.length,
        showInboundAuthor: true,
        getAuthorLabel: label,
        isOwn: own,
      },
    });
    await flushPromises();
    expect(populated.q('[data-test=chat-message-m1]')).not.toBeNull();
    expect(populated.q('[data-test=chat-author-u2]')).not.toBeNull();
    populated.unmount();
  });

  test('discussion loading replaces list; load-older and author plain', async () => {
    const own = () => false;
    const label = () => 'Peer';
    const rows = [baseRow('dm1', 'u2', 'comment')];

    const loading = mountApp(ChoyMessageBubbleList as any, {
      props: {
        variant: 'discussion',
        timeline: buildChatTimeline(rows),
        messageCount: rows.length,
        loading: true,
        getAuthorLabel: label,
        isOwn: own,
      },
    });
    await flushPromises();
    expect(loading.q('[data-test=chat-comment-message-dm1]')).toBeNull();
    loading.unmount();

    const withOlder = mountApp(ChoyMessageBubbleList as any, {
      props: {
        variant: 'discussion',
        timeline: buildChatTimeline(rows),
        messageCount: rows.length,
        hasOlder: true,
        loadingOlder: true,
        loadMoreError: 'pager broke',
        getAuthorLabel: label,
        isOwn: own,
      },
    });
    await flushPromises();
    expect(withOlder.text()).toContain('pager broke');
    expect(withOlder.q('[data-test=chat-comment-load-older-btn]')).not.toBeNull();
    withOlder.unmount();

    const plainAuthor = mountApp(ChoyMessageBubbleList as any, {
      props: {
        variant: 'discussion',
        timeline: buildChatTimeline(rows),
        messageCount: rows.length,
        allowPeerChannel: false,
        getAuthorLabel: label,
        isOwn: own,
      },
    });
    await flushPromises();
    expect(plainAuthor.q('[data-test=chat-comment-author-u2]')).toBeNull();
    expect(plainAuthor.text()).toContain('Peer');
    plainAuthor.unmount();

    const withAuthorBtn = mountApp(ChoyMessageBubbleList as any, {
      props: {
        variant: 'discussion',
        timeline: buildChatTimeline(rows),
        messageCount: rows.length,
        allowPeerChannel: true,
        getAuthorLabel: label,
        isOwn: own,
      },
    });
    await flushPromises();
    expect(withAuthorBtn.q('[data-test=chat-comment-author-u2]')).not.toBeNull();
    let authorClicks = 0;
    const authorHandler = mountApp(ChoyMessageBubbleList as any, {
      props: {
        variant: 'discussion',
        timeline: buildChatTimeline(rows),
        messageCount: rows.length,
        allowPeerChannel: true,
        getAuthorLabel: label,
        isOwn: own,
      },
      on: {
        onAuthorClick: () => {
          authorClicks += 1;
        },
      },
    });
    await flushPromises();
    const authorState = authorHandler.setupState() as { onAuthorClick?: (uid: string) => void };
    authorState.onAuthorClick?.('u2');
    expect(authorClicks).toBe(1);
    authorHandler.unmount();
    withAuthorBtn.unmount();

    let loadOlder = 0;
    const loadHandler = mountApp(ChoyMessageBubbleList as any, {
      props: {
        variant: 'discussion',
        timeline: buildChatTimeline(rows),
        messageCount: rows.length,
        hasOlder: true,
        getAuthorLabel: label,
        isOwn: own,
      },
      on: {
        onLoadOlder: () => {
          loadOlder += 1;
        },
      },
    });
    await flushPromises();
    const olderState = loadHandler.setupState() as { onLoadOlderClick?: () => void };
    olderState.onLoadOlderClick?.();
    expect(loadOlder).toBe(1);
    loadHandler.unmount();

    const dayRows = [
      { ...baseRow('d1', 'u2', 'older'), CreatedAt: '2020-01-01T10:00:00Z' },
      { ...baseRow('d2', 'u2', 'newer'), CreatedAt: new Date().toISOString() },
    ];
    const withDays = mountApp(ChoyMessageBubbleList as any, {
      props: {
        variant: 'thread',
        timeline: buildChatTimeline(dayRows),
        messageCount: dayRows.length,
        getAuthorLabel: label,
        isOwn: own,
      },
    });
    await flushPromises();
    expect(withDays.q('[data-test=chat-day-separator]')).not.toBeNull();
    withDays.unmount();

    const branchCover = mountApp(ChoyMessageBubbleList as any, {
      props: {
        variant: 'thread',
        timeline: buildChatTimeline(rows),
        messageCount: rows.length,
        showInboundAuthor: true,
        getAuthorLabel: label,
        isOwn: (row: MessagePanelMessageRow) => row.AuthorUid === 'u1',
      },
    });
    await flushPromises();
    const branchState = branchCover.setupState() as {
      dayHeading?: (at: string | number | Date) => string;
      timelineMessage?: (item: { kind: string }) => MessagePanelMessageRow;
      showAuthorButton?: (row: MessagePanelMessageRow) => boolean;
      showAuthorPlain?: (row: MessagePanelMessageRow) => boolean;
      onLoadOlderClick?: () => void;
      onAuthorClick?: (uid: string) => void;
    };
    branchState.dayHeading?.('not-a-valid-date');
    branchState.timelineMessage?.({ kind: 'day' });
    branchState.showAuthorButton?.(rows[0]);
    branchState.showAuthorPlain?.(rows[0]);
    branchState.onLoadOlderClick?.();
    branchState.onAuthorClick?.('u2');
    branchCover.unmount();
  });
});