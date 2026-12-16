// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { encodeForcedCondition, FORCED_QUERY_KEY } from '@/web/web/navigation/forcedConditionQuery';
import { computed, h, nextTick, shallowRef } from 'vue';
import * as VueRouter from 'vue-router';
import { PageContextKey, type PageActionTarget } from '@/web/web/composables/usePageContext';
import ChoyKanbanView from './ChoyKanbanView.vue';
import type { ChoyKanbanCard, ChoyKanbanLane, ChoyKanbanMove } from './kanbanViewHelpers';

function makeStore() {
  return {
    storeId: 'web.kanban.chrome.test',
    state: { queryState: {} },
  } as any;
}

function twoLanes(opts?: { remain?: number; subtitle?: string }): ChoyKanbanLane[] {
  return [
    {
      key: 'todo',
      label: 'Todo',
      remain: opts?.remain,
      cards: [
        {
          id: 'c1',
          title: 'Card One',
          subtitle: opts?.subtitle,
          laneKey: 'todo',
        },
      ],
    },
    {
      key: 'done',
      label: 'Done',
      cards: [],
    },
  ];
}

type KanbanSetup = {
  displayLanes: ChoyKanbanLane[];
  moveCardToLane: (card: ChoyKanbanCard, from: string, to: string) => void;
  commitMove: (move: ChoyKanbanMove) => void;
  onCardClick: (card: ChoyKanbanCard) => void;
  onCreate: () => void;
  onLaneLoadMore: (lane: ChoyKanbanLane) => void;
  onMobileLaneChange: (value: unknown) => void;
  emitActionError: (action: string, error: unknown) => void;
  mobileLaneKey: string;
  otherLanes: (fromKey: string) => ChoyKanbanLane[];
};

describe('ChoyKanbanView chrome', () => {
  test('renders ActionTray chrome and secondary-actions after primary', async () => {
    const store = makeStore();
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store,
        autoBootstrap: false,
        createTo: '/cards/new',
        createLabel: 'Create card',
        actionIds: { create: 'test.action.card_create' },
        canAction: () => true,
      },
      slots: {
        'secondary-actions': () => h('button', { type: 'button', 'data-test': 'user-act' }, 'Extra'),
      },
    });
    await flushPromises();

    const trays = mounted.qa('[data-testid=choy-action-tray]');
    expect(trays.length).toBe(2);
    expect(trays[0]?.getAttribute('aria-label')).toBe('Primary actions');
    expect(trays[1]?.getAttribute('aria-label')).toBe('Secondary actions');
    expect(mounted.text()).toContain('Create card');

    expect(mounted.q('[data-test=user-act]')).not.toBeNull();
    expect(mounted.q('[data-anchor="choy.kanban.view-chrome"]')).not.toBeNull();
    expect(mounted.q('[data-anchor="choy.kanban-view"]')).not.toBeNull();

    mounted.unmount();
  });

  test('shows translated empty board when there are no lanes', async () => {
    const store = makeStore();
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store,
        autoBootstrap: false,
        showActions: false,
      },
    });
    await flushPromises();
    expect(mounted.text()).toContain('No lanes');
    mounted.unmount();
  });

  test('ungrouped flat lane tiles cards in a grid (no column chrome)', async () => {
    const store = makeStore();
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store,
        autoBootstrap: false,
        showActions: false,
        readonly: true,
      },
    });
    await flushPromises();
    const state = mounted.setupState() as KanbanSetup;
    state.displayLanes = [
      {
        key: 'all',
        label: 'All',
        cards: [
          { id: 'c1', title: 'Alpha', laneKey: 'all' },
          { id: 'c2', title: 'Beta', laneKey: 'all' },
        ],
      },
    ];
    await nextTick();

    expect(mounted.q('[data-testid=choy-kanban-flat-board]')).not.toBeNull();
    expect(mounted.q('.choy-kanban-view__lane')).toBeNull();
    expect(mounted.q('[data-testid=choy-kanban-mobile-lane]')).toBeNull();
    expect(mounted.text()).toContain('Alpha');
    expect(mounted.text()).toContain('Beta');
    expect(mounted.text()).not.toContain('All');
    mounted.unmount();
  });

  test('lane header shows count badge without parentheses', async () => {
    const store = makeStore();
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store,
        autoBootstrap: false,
        showActions: false,
        readonly: true,
      },
    });
    await flushPromises();
    const state = mounted.setupState() as KanbanSetup;
    state.displayLanes = twoLanes();
    await nextTick();

    const counts = mounted.qa('[data-testid=choy-kanban-lane-count]');
    expect(counts.length).toBe(2);
    expect(counts[0]!.textContent?.trim()).toBe('1');
    expect(counts[1]!.textContent?.trim()).toBe('0');
    expect(mounted.q('.choy-kanban-view__card')?.className).toContain('hover:bg-accent/40');
    // Nested radius: lane/card sm, below sheet md.
    const cardClass = mounted.q('.choy-kanban-view__card')?.className ?? '';
    expect(cardClass).toMatch(/\brounded-sm\b/);
    expect(cardClass).not.toMatch(/\brounded-md\b/);
    // Soft lane wash, no outer bordered frame (cards carry the border).
    // twoLanes() mounts the grouped path (choy-kanban-view__lane).
    const laneClass = mounted.q('.choy-kanban-view__lane')?.className ?? '';
    expect(laneClass).toContain('bg-muted/70');
    expect(laneClass).toMatch(/\brounded-sm\b/);
    expect(laneClass).not.toMatch(/\brounded-md\b/);
    expect(laneClass).not.toMatch(/\bborder\b/);
    mounted.unmount();
  });

  test('shows No cards empty lane, subtitle, and move-to-lane control', async () => {
    const store = makeStore();
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store,
        autoBootstrap: false,
        showActions: false,
      },
    });
    await flushPromises();

    const state = mounted.setupState() as KanbanSetup;
    state.displayLanes = twoLanes({ subtitle: 'Sub line' });
    await nextTick();
    await flushPromises();

    expect(mounted.text()).toContain('Todo');
    expect(mounted.text()).toContain('Done');
    expect(mounted.text()).toContain('Card One');
    expect(mounted.text()).toContain('Sub line');
    expect(mounted.text()).toContain('No cards');
    expect(mounted.q('[data-testid=choy-kanban-move-to-lane]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-kanban-mobile-lane]')).not.toBeNull();
    expect(state.otherLanes('todo').map((l) => l.key)).toEqual(['done']);

    mounted.unmount();
  });

  test('defaults create label and emits create / card-click', async () => {
    const creates: unknown[] = [];
    const clicks: ChoyKanbanCard[] = [];
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store: makeStore(),
        autoBootstrap: false,
        createTo: '/cards/new',
        actionIds: { create: 'test.action.card_create' },
        canAction: () => true,
      },
      on: {
        onCreate: () => creates.push(1),
        onCardClick: (c: ChoyKanbanCard) => clicks.push(c),
      },
    });
    await flushPromises();
    expect(mounted.text()).toContain('New');

    const state = mounted.setupState() as KanbanSetup;
    state.onCreate();
    const card = { id: 'c1', title: 'T', laneKey: 'todo' };
    state.onCardClick(card);
    expect(creates.length).toBe(1);
    expect(clicks).toEqual([card]);
    mounted.unmount();
  });

  test('mobile lane select updates key; clears when lanes emptied', async () => {
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store: makeStore(),
        autoBootstrap: false,
        showActions: false,
      },
    });
    await flushPromises();
    const state = mounted.setupState() as KanbanSetup;
    state.displayLanes = twoLanes();
    await nextTick();
    expect(state.mobileLaneKey).toBe('todo');

    state.onMobileLaneChange('done');
    expect(state.mobileLaneKey).toBe('done');
    state.onMobileLaneChange(null);
    expect(state.mobileLaneKey).toBe('done');
    state.onMobileLaneChange('');
    expect(state.mobileLaneKey).toBe('done');

    state.displayLanes = [];
    await nextTick();
    expect(state.mobileLaneKey).toBe('');
    mounted.unmount();
  });

  test('move-to-lane menu path emits card-move via commitMove', async () => {
    const moves: ChoyKanbanMove[] = [];
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store: makeStore(),
        autoBootstrap: false,
        showActions: false,
      },
      on: {
        onCardMove: (m: ChoyKanbanMove) => moves.push(m),
      },
    });
    await flushPromises();
    const state = mounted.setupState() as KanbanSetup;
    state.displayLanes = twoLanes();
    await nextTick();

    const card = state.displayLanes[0]!.cards[0]!;
    state.moveCardToLane(card, 'todo', 'done');
    expect(moves.length).toBe(1);
    expect(moves[0]!.fromLaneKey).toBe('todo');
    expect(moves[0]!.toLaneKey).toBe('done');
    expect(moves[0]!.cardId).toBe('c1');

    // Unknown target / no-op same-lane index should not emit again.
    const before = moves.length;
    state.moveCardToLane(card, 'done', 'missing');
    state.displayLanes = [
      { key: 'todo', label: 'Todo', cards: [] },
      { key: 'done', label: 'Done', cards: [{ id: 'c1', title: 'Card One', laneKey: 'done' }] },
    ];
    state.commitMove({
      cardId: 'c1',
      fromLaneKey: 'done',
      toLaneKey: 'done',
      toIndex: 0,
    });
    expect(moves.length).toBe(before);
    await flushPromises();
    mounted.unmount();
  });

  test('defaults to lane drag with VirtualLaneBody (no Sortable)', async () => {
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store: makeStore(),
        autoBootstrap: false,
        showActions: false,
      },
    });
    await flushPromises();
    const state = mounted.setupState() as KanbanSetup;
    state.displayLanes = twoLanes();
    await nextTick();

    expect(mounted.q('[data-drag-mode=lane]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-kanban-virtual-lane-body]')).not.toBeNull();
    expect(mounted.q('.fe-stub-draggable')).toBeNull();
    expect(mounted.q('[data-testid=choy-kanban-move-to-lane]')).not.toBeNull();
    mounted.unmount();
  });

  test('readonly forces none dragMode and blocks move-to-lane', async () => {
    const moves: ChoyKanbanMove[] = [];
    const readonlyMount = mountApp(ChoyKanbanView as any, {
      props: {
        store: makeStore(),
        autoBootstrap: false,
        showActions: false,
        readonly: true,
      },
      on: {
        onCardMove: (m: ChoyKanbanMove) => moves.push(m),
      },
    });
    await flushPromises();
    const rs = readonlyMount.setupState() as KanbanSetup;
    rs.displayLanes = twoLanes();
    await nextTick();
    const dragged = { id: 'c1', title: 'Card One', laneKey: 'todo' };
    rs.moveCardToLane(dragged, 'todo', 'done');
    expect(moves.length).toBe(0);
    expect(readonlyMount.q('[data-testid=choy-kanban-move-to-lane]')).toBeNull();
    expect(readonlyMount.q('[data-testid=choy-kanban-virtual-lane-body]')).not.toBeNull();
    expect(readonlyMount.q('[data-drag-mode=none]')).not.toBeNull();
    expect(readonlyMount.q('[data-virtualized=false]')).not.toBeNull();
    expect(readonlyMount.text()).toContain('Card One');
    readonlyMount.unmount();
  });

  test('readonly long lane mounts virtual spacer; short lane does not', async () => {
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store: makeStore(),
        autoBootstrap: false,
        showActions: false,
        readonly: true,
      },
    });
    await flushPromises();
    const state = mounted.setupState() as KanbanSetup;
    const many = Array.from({ length: 40 }, (_, i) => ({
      id: `c${i}`,
      title: `Card ${i}`,
      laneKey: 'todo',
    }));
    state.displayLanes = [
      { key: 'todo', label: 'Todo', cards: many },
      { key: 'done', label: 'Done', cards: [{ id: 'd1', title: 'Done One', laneKey: 'done' }] },
    ];
    await nextTick();
    await flushPromises();

    const spacer = mounted.q('[data-testid=choy-kanban-virtual-spacer]');
    expect(spacer).not.toBeNull();
    expect(spacer?.className ?? '').toContain('shrink-0');
    const bodies = mounted.qa('[data-testid=choy-kanban-virtual-lane-body]');
    expect(bodies.some((el) => el.getAttribute('data-virtualized') === 'true')).toBe(true);
    expect(bodies.some((el) => el.getAttribute('data-virtualized') === 'false')).toBe(true);
    expect(mounted.q('.fe-stub-draggable')).toBeNull();
    mounted.unmount();
  });

  test('lane drop commits cross-lane move (default dragMode)', async () => {
    const moves: ChoyKanbanMove[] = [];
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store: makeStore(),
        autoBootstrap: false,
        showActions: false,
      },
      on: {
        onCardMove: (m: ChoyKanbanMove) => moves.push(m),
      },
    });
    await flushPromises();
    const state = mounted.setupState() as KanbanSetup & {
      onLaneDrop: (event: DragEvent, lane: ChoyKanbanLane) => void;
      onLaneDragOver: (event: DragEvent, lane: ChoyKanbanLane) => void;
      onLaneDragLeave: (event: DragEvent, lane: ChoyKanbanLane) => void;
      laneDropActiveKey: string;
      engine: { loadMorePending: { value: boolean } };
    };
    state.displayLanes = twoLanes();
    await nextTick();

    expect(mounted.q('[data-drag-mode=lane]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-kanban-virtual-lane-body]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-kanban-move-to-lane]')).not.toBeNull();

    const mime = 'application/x-choy-kanban-card';
    const payload = JSON.stringify({ cardId: 'c1', fromLaneKey: 'todo' });
    const dropLane = state.displayLanes[1]!;
    const dt = {
      types: [mime, 'text/plain'],
      dropEffect: 'none',
      getData: (type: string) => (type === mime ? payload : type === 'text/plain' ? 'c1' : ''),
    };
    state.onLaneDragOver(
      { preventDefault() {}, dataTransfer: dt } as unknown as DragEvent,
      dropLane,
    );
    expect(state.laneDropActiveKey).toBe('done');
    mounted.q('[data-testid=choy-kanban-board]')?.dispatchEvent(new Event('dragend', { bubbles: true }));
    expect(state.laneDropActiveKey).toBe('');
    state.onLaneDragOver(
      { preventDefault() {}, dataTransfer: dt } as unknown as DragEvent,
      dropLane,
    );
    expect(state.laneDropActiveKey).toBe('done');

    const laneEl = { contains: (node: unknown) => node === laneEl };
    state.onLaneDragLeave(
      { relatedTarget: laneEl, currentTarget: laneEl } as unknown as DragEvent,
      dropLane,
    );
    expect(state.laneDropActiveKey).toBe('done');
    state.onLaneDragLeave(
      { relatedTarget: null, currentTarget: laneEl } as unknown as DragEvent,
      dropLane,
    );
    expect(state.laneDropActiveKey).toBe('');

    state.engine.loadMorePending.value = true;
    state.onLaneDragOver(
      { preventDefault() {}, dataTransfer: dt } as unknown as DragEvent,
      dropLane,
    );
    expect(state.laneDropActiveKey).toBe('');
    state.engine.loadMorePending.value = false;

    state.onLaneDrop(
      { preventDefault() {}, dataTransfer: dt } as unknown as DragEvent,
      dropLane,
    );

    // Assert optimistic board state before persistMove/sync settles (fake store).
    expect(moves.length).toBe(1);
    expect(moves[0]).toEqual({
      cardId: 'c1',
      fromLaneKey: 'todo',
      toLaneKey: 'done',
      toIndex: 0,
    });
    expect(state.displayLanes[0]!.cards.length).toBe(0);
    expect(state.displayLanes[1]!.cards.map((c) => c.id)).toEqual(['c1']);
    await flushPromises();
    mounted.unmount();
  });

  test('emitActionError emits action-error with normalized Error', async () => {
    const payloads: Array<{ action: string; error: Error }> = [];
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store: makeStore(),
        autoBootstrap: false,
        showActions: false,
        onActionError: (p: { action: string; error: Error }) => payloads.push(p),
      },
    });
    await flushPromises();
    const ex = mounted.root as KanbanSetup;
    ex.emitActionError('move', new Error('persist failed'));
    ex.emitActionError('load', 'not-an-error');
    expect(payloads.length).toBe(2);
    expect(payloads[0]?.action).toBe('move');
    expect(payloads[0]?.error.message).toBe('persist failed');
    expect(payloads[1]?.action).toBe('load');
    expect(payloads[1]?.error.message).toBe('not-an-error');
    mounted.unmount();
  });

  test('lane with remain shows load-more button and scroll sentinel', async () => {
    const store = makeStore();
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store,
        autoBootstrap: false,
        showActions: false,
        readonly: true,
      },
    });
    await flushPromises();
    const state = mounted.setupState() as KanbanSetup;
    state.displayLanes = twoLanes({ remain: 12 });
    await nextTick();

    expect(mounted.q('[data-testid=choy-kanban-load-more]')).not.toBeNull();
    expect(mounted.text()).toContain('12 more');
    expect(mounted.qa('[data-testid=choy-kanban-load-more-sentinel]').length).toBeGreaterThan(0);
    expect(mounted.q('[data-testid=choy-kanban-lane-count]')?.textContent?.trim()).toBe('13');
    mounted.unmount();
  });

  test('lane load-more emits when remain > 0 and skips otherwise', async () => {
    const payloads: Array<{ laneKey: string }> = [];
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store: makeStore(),
        autoBootstrap: false,
        showActions: false,
      },
      on: {
        onLaneLoadMore: (p: { laneKey: string }) => payloads.push(p),
      },
    });
    await flushPromises();
    const state = mounted.setupState() as KanbanSetup;
    state.displayLanes = twoLanes({ remain: 3 });
    await nextTick();
    expect(mounted.q('[data-testid=choy-kanban-load-more]')).not.toBeNull();
    expect(mounted.text()).toContain('3 more');

    state.onLaneLoadMore(state.displayLanes[0]!);
    await flushPromises();
    expect(payloads).toEqual([{ laneKey: 'todo' }]);

    state.onLaneLoadMore({ key: 'done', label: 'Done', cards: [], remain: 0 });
    expect(payloads.length).toBe(1);
    mounted.unmount();
  });

  test('load-more busy chrome is scoped to the appending lane', async () => {
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store: makeStore(),
        autoBootstrap: false,
        showActions: false,
        readonly: true,
      },
    });
    await flushPromises();
    const state = mounted.setupState() as KanbanSetup & {
      isLaneFetchBusy: (laneKey: string) => boolean;
      boardBusy: boolean | { value: boolean };
      engine: {
        loadMorePending: { value: boolean };
        loadMoreLaneKey: { value: string | null };
      };
    };
    // No remain: avoids IntersectionObserver sentinels racing onLaneLoadMore.
    state.displayLanes = [
      { key: 'active', label: 'Active', cards: [] },
      { key: 'revoked', label: 'Revoked', cards: [] },
    ];
    await nextTick();

    expect(typeof state.isLaneFetchBusy).toBe('function');
    const busy =
      typeof state.boardBusy === 'boolean' ? state.boardBusy : !!state.boardBusy.value;
    expect(busy).toBe(false);

    state.engine.loadMorePending.value = true;
    state.engine.loadMoreLaneKey.value = 'revoked';
    expect(state.engine.loadMoreLaneKey.value).toBe('revoked');
    expect(state.isLaneFetchBusy('revoked')).toBe(true);
    expect(state.isLaneFetchBusy('active')).toBe(false);

    mounted.unmount();
  });

  test('registers an empty selection target and refresh does not reject', async () => {
    const store = makeStore();
    const holder: { target: PageActionTarget | null } = { target: null };
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store,
        autoBootstrap: false,
        showActions: false,
        registerActionTarget: true,
      },
      provide: {
        [PageContextKey as symbol]: {
          store: computed(() => store),
          actionTarget: shallowRef(null),
          registerActionTarget(next: PageActionTarget) {
            holder.target = next;
          },
          unregisterActionTarget() {},
          title: computed(() => ''),
          titleId: 'page-title',
          titleActionsIo: computed(() => null),
          titleHostedByView: shallowRef(false),
          claimPageTitle() {},
          releasePageTitle() {},
        },
      },
    });
    await flushPromises();
    expect(holder.target?.selectedItems).toEqual([]);
    const state = mounted.setupState() as { onRefresh: () => void };
    state.onRefresh();
    await flushPromises();
    mounted.unmount();
  });

  test('mounts without vue-router and leaves forced condition unset', async () => {
    const store = makeStore();
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store,
        lanes: twoLanes(),
        autoBootstrap: false,
        showHeader: false,
        showActions: false,
      },
    });
    await flushPromises();
    expect(store.state.queryState.forcedCondition).toBeUndefined();
    mounted.unmount();
  });

  test('adopts route query condition and refreshes when condition changes', async () => {
    const cond = encodeForcedCondition(['UserId', '=', 'u1'] as any)!;
    const { router, route } = (VueRouter as any).createFeStubRouter({
      route: {
        path: '/kanban',
        fullPath: '/kanban',
        query: { [FORCED_QUERY_KEY]: cond },
      },
    });
    const store = makeStore();
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store,
        lanes: twoLanes(),
        autoBootstrap: false,
        showHeader: false,
        showActions: false,
      },
      plugins: [router],
    });
    await flushPromises();
    expect(store.state.queryState.forcedCondition).toEqual(['UserId', '=', 'u1']);

    const state = mounted.setupState() as {
      engine: {
        controller: { vm: { hasAppliedOnce?: boolean } };
        refresh: () => Promise<void>;
      };
    };
    let refreshed = 0;
    state.engine.refresh = async () => {
      refreshed += 1;
    };
    state.engine.controller.vm.hasAppliedOnce = true;
    route.query = { [FORCED_QUERY_KEY]: encodeForcedCondition(['UserId', '=', 'u2'] as any)! };
    await flushPromises();
    expect(refreshed).toBe(1);
    mounted.unmount();
  });

  test('retrySurface invokes board refresh', async () => {
    const store = makeStore();
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store,
        lanes: twoLanes(),
        autoBootstrap: false,
        showHeader: false,
        showActions: false,
      },
    });
    await flushPromises();
    const exposed = mounted.root as { retrySurface?: () => Promise<void> };
    expect(typeof exposed.retrySurface).toBe('function');
    await exposed.retrySurface?.();
    await flushPromises();
    mounted.unmount();
  });

  test('soft-fail Cancel restores committed state; Retry uses retryPending when error set', async () => {
    const store = makeStore();
    const mounted = mountApp(ChoyKanbanView as any, {
      props: {
        store,
        lanes: twoLanes(),
        autoBootstrap: false,
        showHeader: false,
        showActions: false,
      },
    });
    await flushPromises();
    const state = mounted.setupState() as {
      onSurfaceRetry: () => Promise<void>;
      onSurfaceCancel: () => void;
      engine: {
        controller: {
          vm: { error: unknown; hasAppliedOnce?: boolean; result?: unknown };
          retryPending?: () => Promise<unknown>;
          restoreCommitted?: () => void;
        };
        refresh: () => Promise<void>;
      };
    };
    const ctrl = state.engine.controller;
    ctrl.vm.hasAppliedOnce = true;
    ctrl.vm.result = { kind: 'search', rows: [{ Id: '1' }] } as any;

    // Controlled-lanes engine may omit restoreCommitted — cover both Cancel branches.
    ctrl.restoreCommitted = () => {
      ctrl.vm.error = null;
    };
    ctrl.vm.error = new Error('kanban offline');
    state.onSurfaceCancel();
    expect(ctrl.vm.error == null).toBe(true);

    let pendingRetries = 0;
    ctrl.vm.error = new Error('again');
    ctrl.retryPending = async () => {
      pendingRetries += 1;
      ctrl.vm.error = null;
    };
    await state.onSurfaceRetry();
    expect(pendingRetries).toBe(1);

    delete (ctrl as any).restoreCommitted;
    ctrl.vm.error = new Error('fallback');
    state.onSurfaceCancel();
    expect(ctrl.vm.error == null).toBe(true);

    // Idle Retry (no error) falls through to engine.refresh.
    let refreshed = 0;
    state.engine.refresh = async () => {
      refreshed += 1;
    };
    await state.onSurfaceRetry();
    expect(refreshed).toBe(1);

    mounted.unmount();
  });
});
