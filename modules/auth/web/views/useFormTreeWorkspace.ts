// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Size a form notebook tree pane to the remaining scrollport, matching Role
 * Service Permissions: identity stays visible until the user scrolls.
 */

import { nextTick, onBeforeUnmount, onMounted, watch, type Ref } from 'vue';

export function useFormTreeWorkspace(opts: {
  sheetEl: Ref<unknown>;
  activeTab: Ref<string>;
  workspaceTabs: ReadonlySet<string>;
  layoutClassNames: readonly string[];
  hintTestIds?: readonly string[];
  spacerTestId: string;
}) {
  let treeWorkspaceObserver: ResizeObserver | null = null;
  let treeWorkspaceScroller: HTMLElement | null = null;
  let treeWorkspaceSyncing = false;
  let clampTreeWorkspaceScroll: number | null = null;
  let clampTreeWorkspaceScroller: HTMLElement | null = null;

  function workspaceActive(): boolean {
    return opts.workspaceTabs.has(opts.activeTab.value);
  }

  function treeLayouts(): HTMLElement[] {
    const sheet = opts.sheetEl.value as HTMLElement | null;
    if (!sheet) return [];
    const out: HTMLElement[] = [];
    for (const className of opts.layoutClassNames) {
      out.push(...([...sheet.querySelectorAll(`.${className}`)] as HTMLElement[]));
    }
    return out;
  }

  function visibleTreeLayout(): HTMLElement | null {
    return treeLayouts().find((el) => el.getClientRects().length > 0) || null;
  }

  function clearTreeLayoutHeights(): void {
    for (const layout of treeLayouts()) {
      layout.style.height = '';
    }
  }

  function spacerEl(): HTMLElement | null {
    const sheet = opts.sheetEl.value as HTMLElement | null;
    return (sheet?.querySelector(`[data-testid="${opts.spacerTestId}"]`) as HTMLElement | null) || null;
  }

  function clearTreeWorkspaceSpacer(): void {
    const spacer = spacerEl();
    if (!spacer) return;
    spacer.style.height = '';
    spacer.style.marginBottom = '';
  }

  function syncTreeWorkspaceHeight(): void {
    if (treeWorkspaceSyncing) return;
    treeWorkspaceSyncing = true;
    try {
      if (!workspaceActive()) {
        clearTreeLayoutHeights();
        clearTreeWorkspaceSpacer();
        return;
      }
      const sheet = opts.sheetEl.value as HTMLElement | null;
      const layout = visibleTreeLayout();
      const scroller = sheet?.closest('[data-slot="view-scroll"]') as HTMLElement | null;
      if (!sheet || !layout || !scroller) return;
      const bodyHost = layout.closest('[data-slot="view-body-host"]') as HTMLElement | null;
      const sheetHost = layout.closest('[data-anchor="choy.view.sheet"]') as HTMLElement | null;
      const padBottom = bodyHost ? Number.parseFloat(getComputedStyle(bodyHost).paddingBottom) || 0 : 0;
      const borderBottom = sheetHost
        ? Number.parseFloat(getComputedStyle(sheetHost).borderBottomWidth) || 0
        : 0;
      const hintIds = opts.hintTestIds || [];
      const hint =
        hintIds.length === 0
          ? null
          : (
              [...sheet.querySelectorAll(hintIds.map((id) => `[data-testid="${id}"]`).join(', '))] as HTMLElement[]
            ).find((el) => el.getClientRects().length > 0);
      let hintReserve = 0;
      if (hint && hint.getClientRects().length > 0) {
        const hintStyle = getComputedStyle(hint);
        hintReserve =
          hint.getBoundingClientRect().height +
          (Number.parseFloat(hintStyle.marginTop) || 0) +
          (Number.parseFloat(hintStyle.marginBottom) || 0);
      }
      const inset = padBottom + borderBottom + hintReserve;
      const scrollerRect = scroller.getBoundingClientRect();
      const layoutOffset = layout.getBoundingClientRect().top - scrollerRect.top + scroller.scrollTop;
      const landingHeight = Math.floor(scroller.clientHeight - layoutOffset - inset);
      const tabsList = sheet.querySelector('[data-slot="tabs-list"]') as HTMLElement | null;
      const workspaceLead = tabsList && tabsList.getClientRects().length > 0 ? tabsList.offsetHeight : 0;
      const workspaceHeight = Math.floor(scroller.clientHeight - workspaceLead - inset);
      const scrollRange = Math.max(0, Math.floor(layoutOffset - workspaceLead));
      const grown = Math.min(scrollRange, Math.max(0, scroller.scrollTop));
      const next = Math.min(workspaceHeight, landingHeight + grown);
      const spacer = spacerEl();
      let spacerHeight = Math.max(0, scrollRange - grown);
      if (spacer) spacer.style.height = `${spacerHeight}px`;
      if (next > 0 && Math.abs((Number.parseFloat(layout.style.height) || 0) - next) >= 1) {
        layout.style.height = `${next}px`;
      }
      if (spacer) {
        spacer.style.marginBottom = '';
        let overflow = scroller.scrollHeight - scroller.clientHeight;
        if (overflow > scrollRange + 1) {
          spacerHeight = Math.max(0, spacerHeight - (overflow - scrollRange));
          spacer.style.height = `${spacerHeight}px`;
          overflow = scroller.scrollHeight - scroller.clientHeight;
        }
        // Trailing sheet padding stays in the scrollport after the spacer is gone.
        // Pull that leftover back so the pane can fill without scrolling under the tabs.
        const leftover = overflow - scrollRange;
        if (leftover > 1) spacer.style.marginBottom = `${-leftover}px`;
      }
      const maxScroll = Math.max(scrollRange, Math.max(0, scroller.scrollHeight - scroller.clientHeight));
      clampTreeWorkspaceScroll = scroller.scrollTop > maxScroll ? maxScroll : null;
      clampTreeWorkspaceScroller = scroller;
    } finally {
      treeWorkspaceSyncing = false;
    }
    if (clampTreeWorkspaceScroll != null && clampTreeWorkspaceScroller) {
      const nextScroll = clampTreeWorkspaceScroll;
      const scroller = clampTreeWorkspaceScroller;
      clampTreeWorkspaceScroll = null;
      clampTreeWorkspaceScroller = null;
      scroller.scrollTop = nextScroll;
      syncTreeWorkspaceHeight();
    }
  }

  function scheduleTreeWorkspaceHeight(): void {
    void nextTick(() => {
      syncTreeWorkspaceHeight();
    });
  }

  function onTreeWorkspaceScroll(): void {
    syncTreeWorkspaceHeight();
  }

  function unbindTreeWorkspaceScroll(): void {
    treeWorkspaceScroller?.removeEventListener('scroll', onTreeWorkspaceScroll);
    treeWorkspaceScroller = null;
  }

  function bindTreeWorkspaceObserver(): void {
    treeWorkspaceObserver?.disconnect();
    treeWorkspaceObserver = null;
    unbindTreeWorkspaceScroll();
    const Observer = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    const sheet = opts.sheetEl.value as HTMLElement | null;
    const scroller = sheet?.closest('[data-slot="view-scroll"]') as HTMLElement | null;
    if (!Observer || !sheet) return;
    treeWorkspaceObserver = new Observer(() => {
      syncTreeWorkspaceHeight();
    });
    treeWorkspaceObserver.observe(sheet as unknown as Element);
    if (scroller) {
      treeWorkspaceObserver.observe(scroller as unknown as Element);
      scroller.addEventListener('scroll', onTreeWorkspaceScroll, { passive: true });
      treeWorkspaceScroller = scroller;
    }
  }

  onMounted(() => {
    bindTreeWorkspaceObserver();
    scheduleTreeWorkspaceHeight();
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', scheduleTreeWorkspaceHeight);
    }
  });

  onBeforeUnmount(() => {
    treeWorkspaceObserver?.disconnect();
    treeWorkspaceObserver = null;
    unbindTreeWorkspaceScroll();
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', scheduleTreeWorkspaceHeight);
    }
  });

  watch(opts.sheetEl, (el) => {
    if (!el) return;
    bindTreeWorkspaceObserver();
    scheduleTreeWorkspaceHeight();
  });

  watch(opts.activeTab, () => {
    const sheet = opts.sheetEl.value as HTMLElement | null;
    const scroller = sheet?.closest('[data-slot="view-scroll"]') as HTMLElement | null;
    if (scroller) scroller.scrollTop = 0;
    scheduleTreeWorkspaceHeight();
  });

  return {
    workspaceActive,
    scheduleTreeWorkspaceHeight,
  };
}
