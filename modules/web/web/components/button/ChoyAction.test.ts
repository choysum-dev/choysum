// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';

import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { resolveConfirmChoy, useConfirmChoyStore } from '@/web/web/composables/confirmChoyAction';
import { setActionAclChecker } from '@/web/web/actionAcl/checker';
import { useConnectivityStore } from '@/web/web/stores/connectivityStore';
import ChoyAction from './ChoyAction.vue';
import { ChoyActionAsKey } from '../../composables/choyActionAs';

describe('ChoyAction', () => {
  afterEach(() => {
    setActionAclChecker(undefined);
    try {
      useConnectivityStore().resetForTests();
    } catch {
      /* pinia may be absent */
    }
  });

  test('emits execute on click when allowed', async () => {
    let runs = 0;
    const w = mountApp(ChoyAction as any, {
      props: { 'data-testid': 'act' },
      on: {
        onExecute: () => {
          runs += 1;
        },
      },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const onClick = w.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      expect(typeof onClick).toBe('function');
      await onClick?.(new Event('click'));
      await flushPromises();
      expect(runs).toBe(1);
    } finally {
      w.unmount();
    }
  });

  test('prefers run prop over emit execute', async () => {
    let runs = 0;
    let executes = 0;
    const w = mountApp(ChoyAction as any, {
      props: {
        'data-testid': 'act-run',
        run: async () => {
          runs += 1;
        },
      },
      on: {
        onExecute: () => {
          executes += 1;
        },
      },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const onClick = w.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      await onClick?.(new Event('click'));
      await flushPromises();
      expect(runs).toBe(1);
      expect(executes).toBe(0);
    } finally {
      w.unmount();
    }
  });

  test('host=button still stopPropagation when enabled', async () => {
    const w = mountApp(ChoyAction as any, {
      props: { host: 'button', 'data-testid': 'act-btn' },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const onClick = w.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      let stopped = false;
      const ev = {
        stopPropagation() {
          stopped = true;
        },
        preventDefault() {},
      } as unknown as Event;
      await onClick?.(ev);
      await flushPromises();
      expect(stopped).toBe(true);
    } finally {
      w.unmount();
    }
  });

  test('host=span does not stopPropagation when enabled (label file chrome)', async () => {
    const w = mountApp(ChoyAction as any, {
      props: { host: 'span', 'data-testid': 'act-span' },
      slots: { default: () => 'Pick' },
    });
    try {
      await flushPromises();
      const onClick = w.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      let stopped = false;
      const ev = {
        stopPropagation() {
          stopped = true;
        },
        preventDefault() {},
      } as unknown as Event;
      await onClick?.(ev);
      await flushPromises();
      expect(stopped).toBe(false);
    } finally {
      w.unmount();
    }
  });

  test('host=span stops propagation when disabled', async () => {
    const w = mountApp(ChoyAction as any, {
      props: { host: 'span', disabled: true, 'data-testid': 'act-span-dis' },
      slots: { default: () => 'Pick' },
    });
    try {
      await flushPromises();
      const onClick = w.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      let stopped = false;
      let prevented = false;
      const ev = {
        stopPropagation() {
          stopped = true;
        },
        preventDefault() {
          prevented = true;
        },
      } as unknown as Event;
      await onClick?.(ev);
      await flushPromises();
      expect(stopped).toBe(true);
      expect(prevented).toBe(true);
    } finally {
      w.unmount();
    }
  });

  test('swallows click when disabled or busy', async () => {
    let runs = 0;
    const w = mountApp(ChoyAction as any, {
      props: { disabled: true, 'data-testid': 'act-dis' },
      on: { onExecute: () => { runs += 1; } },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const onClick = w.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      const event = new Event('click', { cancelable: true });
      await onClick?.(event);
      expect(runs).toBe(0);

      w.unmount();
    } finally {
      /* done */
    }

    const busy = mountApp(ChoyAction as any, {
      props: { busy: true, 'data-testid': 'act-busy' },
      on: { onExecute: () => { runs += 1; } },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const onClick = busy.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      await onClick?.(new Event('click'));
      expect(runs).toBe(0);
    } finally {
      busy.unmount();
    }
  });

  test('hides when actionId denied in hide mode', async () => {
    let runs = 0;
    const w = mountApp(ChoyAction as any, {
      props: {
        actionId: 'denied.action',
        canAction: () => false,
        actionMode: 'hide',
        'data-testid': 'act-hide',
      },
      on: {
        onExecute: () => {
          runs += 1;
        },
      },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      expect(w.q('[data-testid="act-hide"]')).toBeNull();
      expect(w.setupState()?.aclVisible).toBe(false);
      // Exposed handler must still reject (child is unmounted; DOM cannot click).
      const onClick = w.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      await onClick?.(new Event('click'));
      expect(runs).toBe(0);
    } finally {
      w.unmount();
    }
  });

  test('disable mode keeps control disabled when ACL denies', async () => {
    let runs = 0;
    const w = mountApp(ChoyAction as any, {
      props: {
        actionId: 'denied.action',
        canAction: () => false,
        actionMode: 'disable',
        'data-testid': 'act-acl-dis',
      },
      on: { onExecute: () => { runs += 1; } },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      expect(w.q('[data-testid="act-acl-dis"]')).not.toBeNull();
      expect(w.setupState()?.effectiveDisabled).toBe(true);
      const onClick = w.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      await onClick?.(new Event('click'));
      expect(runs).toBe(0);
    } finally {
      w.unmount();
    }
  });

  test('uses global action checker when canAction omitted', async () => {
    setActionAclChecker((id) => id === 'ok.action');
    const hidden = mountApp(ChoyAction as any, {
      props: { actionId: 'nope', 'data-testid': 'g-hide' },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      expect(hidden.q('[data-testid="g-hide"]')).toBeNull();
    } finally {
      hidden.unmount();
    }

    let runs = 0;
    const shown = mountApp(ChoyAction as any, {
      props: { actionId: 'ok.action', 'data-testid': 'g-ok' },
      on: { onExecute: () => { runs += 1; } },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      expect(shown.q('[data-testid="g-ok"]')).not.toBeNull();
      const onClick = shown.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      await onClick?.(new Event('click'));
      expect(runs).toBe(1);
    } finally {
      shown.unmount();
    }
  });

  test('blocks when unreachable and requiresConnectivity default true', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    useConnectivityStore().resetForTests();
    useConnectivityStore().markUnreachable();

    let runs = 0;
    const w = mountApp(ChoyAction as any, {
      props: { 'data-testid': 'act-off' },
      plugins: [pinia],
      on: { onExecute: () => { runs += 1; } },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      await nextTick();
      expect(w.setupState()?.offlineBlocked).toBe(true);
      expect(w.setupState()?.effectiveDisabled).toBe(true);
      const onClick = w.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      await onClick?.(new Event('click'));
      expect(runs).toBe(0);
    } finally {
      w.unmount();
    }
  });

  test('requiresConnectivity false stays clickable while unreachable', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    useConnectivityStore().markUnreachable();

    let runs = 0;
    const w = mountApp(ChoyAction as any, {
      props: {
        requiresConnectivity: false,
        'data-testid': 'act-local',
      },
      plugins: [pinia],
      on: { onExecute: () => { runs += 1; } },
      slots: { default: () => 'Cancel' },
    });
    try {
      await flushPromises();
      expect(w.setupState()?.offlineBlocked).toBe(false);
      expect(w.setupState()?.effectiveDisabled).toBe(false);
      const onClick = w.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      await onClick?.(new Event('click'));
      expect(runs).toBe(1);
    } finally {
      w.unmount();
    }
  });

  test('without Pinia treats session as reachable', async () => {
    setActivePinia(undefined as any);
    let runs = 0;
    const w = mountApp(ChoyAction as any, {
      props: { 'data-testid': 'act-nopinia' },
      on: { onExecute: () => { runs += 1; } },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      expect(w.setupState()?.offlineBlocked).toBe(false);
      const onClick = w.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      await onClick?.(new Event('click'));
      expect(runs).toBe(1);
    } finally {
      w.unmount();
    }
  });

  test('confirm string gates execute until confirmed', async () => {
    let runs = 0;
    const w = mountApp(ChoyAction as any, {
      props: { confirm: 'Sure?', 'data-testid': 'act-conf' },
      on: { onExecute: () => { runs += 1; } },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const onClick = w.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      const pending = onClick?.(new Event('click'));
      expect(useConfirmChoyStore().open).toBe(true);
      resolveConfirmChoy('dismiss');
      await pending;
      expect(runs).toBe(0);

      const pending2 = onClick?.(new Event('click'));
      resolveConfirmChoy('confirm');
      await pending2;
      expect(runs).toBe(1);
    } finally {
      w.unmount();
    }
  });

  test('confirm object passes destructive and title', async () => {
    let runs = 0;
    const w = mountApp(ChoyAction as any, {
      props: {
        confirm: { message: 'Delete?', title: 'Confirm delete', destructive: true },
        'data-testid': 'act-conf-obj',
      },
      on: { onExecute: () => { runs += 1; } },
      slots: { default: () => 'Del' },
    });
    try {
      await flushPromises();
      const onClick = w.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      const pending = onClick?.(new Event('click'));
      const store = useConfirmChoyStore();
      expect(store.title).toBe('Confirm delete');
      expect(store.destructive).toBe(true);
      resolveConfirmChoy('confirm');
      await pending;
      expect(runs).toBe(1);
    } finally {
      w.unmount();
    }
  });

  test('confirm prevents default before dialog and skips run when ACL flips', async () => {
    let runs = 0;
    const gate = { allowed: true };
    const w = mountApp(ChoyAction as any, {
      props: {
        confirm: 'Sure?',
        actionId: 'flip.action',
        canAction: (id?: string) => id === 'flip.action' && gate.allowed,
        actionMode: 'disable',
        run: async () => {
          runs += 1;
        },
        'data-testid': 'act-conf-recheck',
      },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const onClick = w.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      let prevented = false;
      const ev = {
        stopPropagation() {},
        preventDefault() {
          prevented = true;
        },
      } as unknown as Event;
      const pendingClick = onClick?.(ev);
      expect(prevented).toBe(true);
      expect(useConfirmChoyStore().open).toBe(true);
      gate.allowed = false;
      resolveConfirmChoy('confirm');
      await pendingClick;
      await flushPromises();
      expect(runs).toBe(0);
    } finally {
      w.unmount();
    }
  });

  test('confirm dismiss with run does not set pending or call run', async () => {
    let runs = 0;
    const w = mountApp(ChoyAction as any, {
      props: {
        confirm: 'Sure?',
        run: async () => {
          runs += 1;
        },
        'data-testid': 'act-conf-run-dismiss',
      },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const onClick = w.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      const pendingClick = onClick?.(new Event('click'));
      expect(useConfirmChoyStore().open).toBe(true);
      expect(w.setupState()?.pending).toBe(false);
      resolveConfirmChoy('dismiss');
      await pendingClick;
      expect(runs).toBe(0);
      expect(w.setupState()?.pending).toBe(false);
    } finally {
      w.unmount();
    }
  });

  test('global action checker installed after mount recomputes ACL', async () => {
    const w = mountApp(ChoyAction as any, {
      props: {
        actionId: 'late.action',
        actionMode: 'hide',
        'data-testid': 'act-late-acl',
      },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      // No checker yet → fail-closed hide for non-empty actionId.
      expect(w.setupState()?.aclVisible).toBe(false);
      setActionAclChecker(() => true);
      await nextTick();
      expect(w.setupState()?.aclVisible).toBe(true);
      setActionAclChecker(() => false);
      await nextTick();
      expect(w.setupState()?.aclVisible).toBe(false);
    } finally {
      w.unmount();
    }
  });

  test('pending clears after async run settles', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const w = mountApp(ChoyAction as any, {
      props: {
        run: () => gate,
        'data-testid': 'act-pend',
      },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const onClick = w.setupState()?.onClick as ((e: Event) => Promise<void>) | undefined;
      const pendingClick = onClick?.(new Event('click'));
      await nextTick();
      expect(w.setupState()?.pending).toBe(true);
      expect(w.setupState()?.effectiveDisabled).toBe(true);
      release();
      await pendingClick;
      expect(w.setupState()?.pending).toBe(false);
    } finally {
      w.unmount();
    }
  });

  test('empty actionId does not hide (ungated)', async () => {
    const w = mountApp(ChoyAction as any, {
      props: { actionId: '  ', canAction: () => false, 'data-testid': 'act-empty-id' },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      expect(w.q('[data-testid="act-empty-id"]')).not.toBeNull();
    } finally {
      w.unmount();
    }
  });
});


describe('ChoyAction menu-item', () => {
  afterEach(() => {
    setActionAclChecker(undefined);
    try {
      useConnectivityStore().resetForTests();
    } catch {
      /* pinia may be absent */
    }
  });

  test('emits execute on select when allowed', async () => {
    let runs = 0;
    const w = mountApp(ChoyAction as any, {
      props: { as: 'menu-item', 'data-testid': 'ami' },
      on: {
        onExecute: () => {
          runs += 1;
        },
      },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const onSelect = w.setupState()?.onSelect as ((e: Event) => Promise<void>) | undefined;
      expect(typeof onSelect).toBe('function');
      await onSelect?.(new Event('select'));
      await flushPromises();
    } finally {
      w.unmount();
    }
    expect(runs).toBe(1);
  });

  test('inherits menu-item from ChoyActionAsKey provide', async () => {
    const w = mountApp(ChoyAction as any, {
      props: { 'data-testid': 'ami-inject' },
      provide: { [ChoyActionAsKey as any]: 'menu-item' },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      expect(String(w.setupState()?.resolvedAs)).toBe('menu-item');
      expect(w.q('[data-slot=dropdown-menu-item]')).not.toBeNull();
    } finally {
      w.unmount();
    }
  });

  test('explicit as=button wins over menu-item provide', async () => {
    const w = mountApp(ChoyAction as any, {
      props: { as: 'button', 'data-testid': 'ami-override' },
      provide: { [ChoyActionAsKey as any]: 'menu-item' },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      expect(String(w.setupState()?.resolvedAs)).toBe('button');
      expect(w.q('[data-slot=button]')).not.toBeNull();
      expect(w.q('[data-slot=dropdown-menu-item]')).toBeNull();
    } finally {
      w.unmount();
    }
  });

  test('confirm on menu-item does not preventDefault so the dropdown can close', async () => {
    let runs = 0;
    const w = mountApp(ChoyAction as any, {
      props: { as: 'menu-item', confirm: 'Sure?', 'data-testid': 'ami-conf' },
      on: {
        onExecute: () => {
          runs += 1;
        },
      },
      slots: { default: () => 'Deactivate' },
    });
    try {
      await flushPromises();
      const onSelect = w.setupState()?.onSelect as ((e: Event) => Promise<void>) | undefined;
      let prevented = false;
      const ev = {
        stopPropagation() {},
        preventDefault() {
          prevented = true;
        },
      } as unknown as Event;
      const pending = onSelect?.(ev);
      expect(prevented).toBe(false);
      expect(useConfirmChoyStore().open).toBe(true);
      resolveConfirmChoy('confirm');
      await pending;
      expect(runs).toBe(1);
    } finally {
      w.unmount();
    }
  });

  test('unmounted execute still invokes an array of vnode listeners', async () => {
    let runs = 0;
    const w = mountApp(ChoyAction as any, {
      props: { as: 'menu-item', confirm: 'Sure?', 'data-testid': 'ami-array-unmount' },
      on: {
        onExecute: [
          () => {
            runs += 1;
          },
          'skip',
          () => {
            runs += 1;
          },
        ],
      } as any,
      slots: { default: () => 'Deactivate' },
    });
    await flushPromises();
    const onSelect = w.setupState()?.onSelect as ((e: Event) => Promise<void>) | undefined;
    const pending = onSelect?.(new Event('select'));
    expect(useConfirmChoyStore().open).toBe(true);
    w.unmount();
    resolveConfirmChoy('confirm');
    await pending;
    expect(runs).toBe(2);
  });

  test('confirm on menu-item still executes after the item unmounts', async () => {
    let runs = 0;
    const w = mountApp(ChoyAction as any, {
      props: { as: 'menu-item', confirm: 'Sure?', 'data-testid': 'ami-conf-unmount' },
      on: {
        onExecute: () => {
          runs += 1;
        },
      },
      slots: { default: () => 'Deactivate' },
    });
    await flushPromises();
    const onSelect = w.setupState()?.onSelect as ((e: Event) => Promise<void>) | undefined;
    const pending = onSelect?.(new Event('select'));
    expect(useConfirmChoyStore().open).toBe(true);
    w.unmount();
    resolveConfirmChoy('confirm');
    await pending;
    expect(runs).toBe(1);
  });
});
