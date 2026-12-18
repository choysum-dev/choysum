// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Mount coverage for W3 Comments chrome: Empty/Spinner, Message/Bubble items,
 * and MessageScroller when the timeline has entries.
 */
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { subscribeOpenMessagePanel } from '@/web/web/composables/message-panel/messagePanelBus';
import { CollaborationCapsKey } from '@/web/web/platform/collaborationCaps';
import ChoyCommentsEventItem from './ChoyCommentsEventItem.vue';
import ChoyCommentItem from './ChoyCommentItem.vue';
import ChoyCommentsTimeline from './ChoyCommentsTimeline.vue';

const chatCaps = { message: true, channels: true, audit: true, document: true };

describe('ChoyCommentsTimeline mount', () => {
  test('loading shows spinner; empty uses ChoyEmpty description', async () => {
    const loading = mountApp(ChoyCommentsTimeline as any, {
      props: { loading: true, entries: [], loadingLabel: 'Loading comments...' },
    });
    await flushPromises();
    expect(loading.q('[data-testid=choy-spinner]')).not.toBeNull();
    loading.unmount();

    const empty = mountApp(ChoyCommentsTimeline as any, {
      props: { entries: [], emptyLabel: 'No comments yet' },
    });
    await flushPromises();
    expect(empty.q('[data-testid=choy-empty]')).not.toBeNull();
    expect(empty.text()).toContain('No comments yet');
    empty.unmount();
  });

  test('error branch shows alert text and skips empty/spinner chrome', async () => {
    const mounted = mountApp(ChoyCommentsTimeline as any, {
      props: { error: 'Failed to load activity', entries: [], loading: false },
    });
    await flushPromises();
    const alert = mounted.q('[role=alert]');
    expect(alert).not.toBeNull();
    expect(alert?.textContent || '').toContain('Failed to load activity');
    expect(mounted.q('[data-testid=choy-spinner]')).toBeNull();
    expect(mounted.q('[data-testid=choy-empty]')).toBeNull();
    expect(mounted.q('[data-slot=message-scroller]')).toBeNull();
    mounted.unmount();

    const failing = mountApp(ChoyCommentsTimeline as any, {
      props: { error: 'Failed to load activity', entries: [], loading: true },
    });
    await flushPromises();
    expect(failing.q('[role=alert]')).not.toBeNull();
    expect(failing.q('[data-testid=choy-spinner]')).toBeNull();
    failing.unmount();
  });

  test('message and record-event items render Message/Bubble anchors and initials', async () => {
    const msg = mountApp(ChoyCommentItem as any, {
      props: {
        authorLabel: 'Ada Lovelace',
        entry: {
          kind: 'message',
          id: 'm1',
          at: Date.UTC(2024, 0, 2, 12, 0, 0),
          type: 'comment',
          body: 'Hello comments',
          authorUid: 'u1',
        },
      },
      provide: { [CollaborationCapsKey]: chatCaps },
    });
    await flushPromises();
    const opened: string[] = [];
    const stop = subscribeOpenMessagePanel(req => {
      if (req.peerUserId) opened.push(req.peerUserId);
    });
    const authorBtn = msg.q('[data-anchor="choy.comments.message.author"]') as HTMLButtonElement | null;
    expect(authorBtn).not.toBeNull();
    authorBtn!.click();
    stop();
    expect(opened).toEqual(['u1']);
    expect(msg.q('[data-anchor="choy.comments.message"]')).not.toBeNull();
    expect(msg.q('[data-slot=message]')).not.toBeNull();
    expect(msg.q('[data-slot=bubble]')).not.toBeNull();
    expect(msg.text()).toContain('AL');
    expect(msg.text()).toContain('Ada Lovelace');
    expect(msg.text()).toContain('Hello comments');
    expect(String(msg.q('[data-slot=message-avatar]')?.className || '')).toContain('self-start');
    msg.unmount();

    const noChat = mountApp(ChoyCommentItem as any, {
      props: {
        authorLabel: 'Ada Lovelace',
        entry: {
          kind: 'message',
          id: 'm1b',
          at: Date.UTC(2024, 0, 2, 12, 0, 0),
          type: 'comment',
          body: 'No chat module',
          authorUid: 'u1',
        },
      },
      provide: {
        [CollaborationCapsKey]: { message: true, channels: false, audit: false, document: false },
      },
    });
    await flushPromises();
    expect(noChat.q('[data-anchor="choy.comments.message.author"]')).toBeNull();
    expect(noChat.text()).toContain('Ada Lovelace');
    noChat.unmount();

    const change = mountApp(ChoyCommentsEventItem as any, {
      props: {
        authorLabel: 'Bob',
        entry: {
          kind: 'recordEvent',
          id: 'fc1',
          at: Date.UTC(2024, 0, 2, 13, 0, 0),
          fieldName: 'Name',
          eventType: 'update',
          action: null,
          oldValue: 'A',
          newValue: 'B',
          actorId: 'u2',
          changeSetId: null,
          changes: null,
        },
      },
    });
    await flushPromises();
    expect(change.q('[data-anchor="choy.comments.record-event"]')).not.toBeNull();
    expect(change.q('[data-slot=bubble]')).not.toBeNull();
    expect(change.q('[data-anchor="choy.comments.record-event.change"]')).not.toBeNull();
    expect(change.text()).toContain('B');
    expect(change.text()).toContain('Name');
    expect(change.text()).toContain('→');
    expect(change.q('[data-anchor="choy.comments.record-event.change-values"]')?.getAttribute('dir')).toBeNull();
    expect(
      String(change.q('[data-anchor="choy.comments.record-event.change-arrow"]')?.className || ''),
    ).toContain('rtl:rotate-180');
    expect(String(change.q('[data-slot=message-avatar]')?.className || '')).toContain('self-start');
    change.unmount();

    const created = mountApp(ChoyCommentsEventItem as any, {
      props: {
        authorLabel: 'System',
        labels: { created: 'Record created' },
        entry: {
          kind: 'recordEvent',
          id: 'fc0',
          at: Date.UTC(2024, 0, 2, 12, 30, 0),
          fieldName: null,
          eventType: 'create',
          action: null,
          oldValue: null,
          newValue: null,
          actorId: null,
          changeSetId: null,
          changes: null,
        },
      },
    });
    await flushPromises();
    expect(created.q('[data-anchor="choy.comments.record-event"]')?.getAttribute('data-event-kind')).toBe(
      'lifecycle',
    );
    expect(created.q('[data-slot=bubble]')).toBeNull();
    expect(created.q('[data-anchor="choy.comments.record-event.lifecycle"]')).not.toBeNull();
    expect(created.text()).toContain('Record created');
    // Absolute time stays on the header tooltip, not duplicated in the lifecycle body.
    expect(created.q('[data-anchor="choy.comments.record-event.lifecycle"]')?.textContent || '').not.toMatch(/·/);
    // pb-1 matches BubbleContent bottom pad so lifecycle→next optical gap matches update→update.
    expect(String(created.q('[data-anchor="choy.comments.record-event.lifecycle"]')?.className || '')).toContain(
      'pb-1',
    );
    expect(String(created.q('[data-slot=avatar]')?.className || '')).toContain('!size-5');
    created.unmount();

    const firstSet = mountApp(ChoyCommentsEventItem as any, {
      props: {
        authorLabel: 'Bob',
        entry: {
          kind: 'recordEvent',
          id: 'fc-set',
          at: Date.UTC(2024, 0, 2, 13, 5, 0),
          fieldName: 'Email',
          eventType: 'update',
          action: null,
          oldValue: null,
          newValue: 'a@example.com',
          actorId: 'u2',
          changeSetId: null,
          changes: null,
        },
      },
    });
    await flushPromises();
    expect(firstSet.q('[data-anchor="choy.comments.record-event.change"]')).not.toBeNull();
    expect(firstSet.text()).toContain('a@example.com');
    // Keep → even when old is empty so field name and value stay visually distinct.
    expect(firstSet.q('[data-anchor="choy.comments.record-event.change-arrow"]')).not.toBeNull();
    expect(firstSet.text()).toContain('→');
    expect(String(firstSet.q('[data-slot=avatar]')?.className || '')).toContain('!size-7');
    firstSet.unmount();
  });

  test('load-more control renders when hasMoreOlder and hides otherwise', async () => {
    const withMore = mountApp(ChoyCommentsTimeline as any, {
      props: {
        hasMoreOlder: true,
        loadingMore: true,
        loadMoreLabel: 'Load earlier comments',
        loadingMoreLabel: 'Loading...',
        entries: [
          {
            kind: 'message',
            id: 'm1',
            at: Date.UTC(2024, 0, 2, 12, 0, 0),
            type: 'comment',
            body: 'First',
            authorUid: 'u1',
          },
        ],
      },
    });
    await flushPromises();
    const btn = withMore.q('[data-anchor="choy.comments.timeline.load-more"]');
    expect(btn).not.toBeNull();
    expect(btn?.textContent || '').toContain('Loading...');
    expect((btn as HTMLButtonElement | null)?.disabled).toBe(true);
    withMore.unmount();

    const idle = mountApp(ChoyCommentsTimeline as any, {
      props: {
        hasMoreOlder: true,
        loadingMore: false,
        loadMoreLabel: 'Load earlier comments',
        entries: [
          {
            kind: 'message',
            id: 'm1',
            at: Date.UTC(2024, 0, 2, 12, 0, 0),
            type: 'comment',
            body: 'First',
            authorUid: 'u1',
          },
        ],
      },
    });
    await flushPromises();
    const idleBtn = idle.q('[data-anchor="choy.comments.timeline.load-more"]') as HTMLButtonElement | null;
    expect(idleBtn).not.toBeNull();
    expect(idleBtn?.textContent || '').toContain('Load earlier comments');
    idleBtn!.click();
    await flushPromises();
    idle.unmount();

    const withoutMore = mountApp(ChoyCommentsTimeline as any, {
      props: {
        hasMoreOlder: false,
        entries: [
          {
            kind: 'message',
            id: 'm1',
            at: Date.UTC(2024, 0, 2, 12, 0, 0),
            type: 'comment',
            body: 'First',
            authorUid: 'u1',
          },
        ],
      },
    });
    await flushPromises();
    expect(withoutMore.q('[data-anchor="choy.comments.timeline.load-more"]')).toBeNull();
    withoutMore.unmount();

    const failed = mountApp(ChoyCommentsTimeline as any, {
      props: {
        hasMoreOlder: true,
        loadMoreError: 'load more failed',
        entries: [
          {
            kind: 'message',
            id: 'm1',
            at: Date.UTC(2024, 0, 2, 12, 0, 0),
            type: 'comment',
            body: 'First',
            authorUid: 'u1',
          },
        ],
      },
    });
    await flushPromises();
    expect(failed.q('[data-anchor="choy.comments.timeline.load-more-error"]')?.textContent || '').toContain(
      'load more failed',
    );
    expect(failed.q('[data-slot=message-scroller]')).not.toBeNull();
    failed.unmount();
  });

  test('populated timeline mounts MessageScroller items for each entry', async () => {
    const mounted = mountApp(ChoyCommentsTimeline as any, {
      props: {
        entries: [
          {
            kind: 'message',
            id: 'm1',
            at: Date.UTC(2024, 0, 2, 12, 0, 0),
            type: 'comment',
            body: 'First',
            authorUid: 'u1',
          },
          {
            kind: 'recordEvent',
            id: 'fc1',
            at: Date.UTC(2024, 0, 2, 13, 0, 0),
            fieldName: 'State',
            eventType: 'update',
            action: null,
            oldValue: 'draft',
            newValue: 'done',
            actorId: 'u2',
          },
        ],
        resolveAuthorLabel: (id: string | null | undefined) =>
          id === 'u1' ? 'Ann' : 'Ben',
      },
    });
    await flushPromises();
    expect(mounted.q('[data-anchor="choy.comments.timeline"]')).not.toBeNull();
    expect(mounted.q('[data-slot=message-scroller]')).not.toBeNull();
    const viewport = mounted.q('[data-slot=message-scroller-viewport]');
    expect(viewport).not.toBeNull();
    // Form embed: chain wheel to the parent page when the timeline hits an edge.
    expect(String(viewport?.className || '')).toContain('overscroll-y-auto');
    expect(mounted.q('[data-anchor="choy.comments.message"]')).not.toBeNull();
    expect(mounted.q('[data-anchor="choy.comments.record-event"]')).not.toBeNull();
    expect(mounted.text()).toContain('First');
    expect(mounted.text()).toContain('State');
    expect(mounted.text()).toContain('Ann');
    expect(mounted.text()).toContain('Ben');
    mounted.unmount();
  });

  test('falls back to ? initials when the author label is blank', async () => {
    const mounted = mountApp(ChoyCommentItem as any, {
      props: {
        authorLabel: '   ',
        entry: {
          kind: 'message',
          id: 'm2',
          at: Date.UTC(2024, 0, 2, 14, 0, 0),
          type: 'comment',
          body: 'Hi',
          authorUid: 'u3',
        },
      },
    });
    await flushPromises();
    expect(mounted.text()).toContain('?');
    mounted.unmount();
  });

  test('loading with existing entries renders the scroller, not the spinner', async () => {
    const mounted = mountApp(ChoyCommentsTimeline as any, {
      props: {
        loading: true,
        entries: [
          {
            kind: 'message',
            id: 'm3',
            at: Date.UTC(2024, 0, 2, 15, 0, 0),
            type: 'comment',
            body: 'Live',
            authorUid: 'u1',
          },
        ],
      },
    });
    await flushPromises();
    expect(mounted.q('[data-testid=choy-spinner]')).toBeNull();
    expect(mounted.q('[data-slot=message-scroller]')).not.toBeNull();
    mounted.unmount();
  });

  test('folded ChangeSet collapses after three fields and expands on toggle', async () => {
    const changes = [
      { fieldName: 'A', oldValue: '1', newValue: '2' },
      { fieldName: 'B', oldValue: '3', newValue: '4' },
      { fieldName: 'C', oldValue: '5', newValue: '6' },
      { fieldName: 'D', oldValue: '7', newValue: '8' },
      { fieldName: 'E', oldValue: '', newValue: '10' },
    ];
    const mounted = mountApp(ChoyCommentsEventItem as any, {
      props: {
        authorLabel: 'Pat',
        authorAvatarSrc: 'https://example.com/p.png',
        labels: {
          showMoreFields: (n: number) => `more:${n}`,
          showFewerFields: 'fewer',
        },
        entry: {
          kind: 'recordEvent',
          id: 'changeset:cs1',
          at: Date.UTC(2024, 0, 2, 16, 0, 0),
          fieldName: null,
          eventType: 'update',
          action: null,
          oldValue: null,
          newValue: null,
          actorId: 'u1',
          changeSetId: 'cs1',
          changes,
        },
      },
    });
    await flushPromises();
    expect(mounted.qa('[data-anchor="choy.comments.record-event.change"]').length).toBe(3);
    const toggle = mounted.q('[data-anchor="choy.comments.record-event.fold-toggle"]') as HTMLElement | null;
    expect(toggle?.textContent).toContain('more:2');
    toggle!.click();
    await flushPromises();
    expect(mounted.qa('[data-anchor="choy.comments.record-event.change"]').length).toBe(5);
    expect(toggle!.textContent).toContain('fewer');
    toggle!.click();
    await flushPromises();
    expect(mounted.qa('[data-anchor="choy.comments.record-event.change"]').length).toBe(3);
    mounted.unmount();
  });

  test('action record-event uses outline bubble summary', async () => {
    const mounted = mountApp(ChoyCommentsEventItem as any, {
      props: {
        authorLabel: 'Sys',
        labels: { action: (name: string) => `Ran ${name}` },
        entry: {
          kind: 'recordEvent',
          id: 'a1',
          at: Date.UTC(2024, 0, 2, 17, 0, 0),
          fieldName: null,
          eventType: 'action',
          action: 'Confirm',
          oldValue: null,
          newValue: null,
          actorId: null,
          changeSetId: null,
          changes: null,
        },
      },
    });
    await flushPromises();
    expect(mounted.q('[data-anchor="choy.comments.record-event"]')?.getAttribute('data-event-kind')).toBe(
      'action',
    );
    expect(mounted.text()).toContain('Ran Confirm');
    mounted.unmount();
  });
});
