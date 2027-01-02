// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, defineComponent, h, reactive, ref } from 'vue';
import * as VueRouter from 'vue-router';
import { createPinia, setActivePinia } from 'pinia';

import {
  beginNavigationLoading,
  getLoadingRegistryDebugState,
  resetLoadingRegistryForTests,
} from '@/core/web/client/loadingRegistry';
import { flushPromises, fnRecorder, mountApp } from '@/web/web/__tests__/mountApp';
import { resolveConfirmChoy, useConfirmChoyStore } from '@/web/web/composables/confirmChoyAction';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import { useFormViewLifecycle } from '@/web/web/composables/useFormViewLifecycle';
import type { ViewMode } from '@/web/web/components/view/viewScopeKeys';
import { useBreadcrumbStore } from '@/web/web/stores/breadcrumbStore';
import { useConnectivityStore } from '@/web/web/stores/connectivityStore';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const origSuccess = ChoyMessage.success;
const origError = ChoyMessage.error;
const origWarn = console.warn;

/** QuickJS FE host has no DOM EventTarget; stub popstate registration for leave-back tests. */
function installPopstateCapture(): {
  fire: () => void;
  restore: () => void;
} {
  let popListener: ((ev?: unknown) => void) | null = null;
  const g = globalThis as any;
  const prevAdd = g.addEventListener;
  const prevRemove = g.removeEventListener;
  g.addEventListener = (type: string, listener: (ev?: unknown) => void) => {
    if (type === 'popstate') popListener = listener;
  };
  g.removeEventListener = (type: string, listener: (ev?: unknown) => void) => {
    if (type === 'popstate' && popListener === listener) popListener = null;
  };
  return {
    fire: () => {
      popListener?.({});
    },
    restore: () => {
      g.addEventListener = prevAdd;
      g.removeEventListener = prevRemove;
    },
  };
}

function makeController() {
  const ctrl = {
    vm: reactive({
      mode: 'display' as ViewMode,
      original: null as any,
      draft: null as any,
      error: null as unknown,
      hasAppliedOnce: false,
    }),
    beginDisplay: fnRecorder(async (_id: string) => {}),
    beginCreate: fnRecorder(async (_seed: any) => {}),
    beginEdit: fnRecorder(() => {
      ctrl.vm.mode = 'edit';
    }),
    reset: fnRecorder(() => {}),
    delete: fnRecorder(async () => {}),
    restore: fnRecorder(async () => {}),
  };
  return ctrl;
}

type MutableIdentity = {
  recordId?: string;
  viewMode?: ViewMode;
  initialValues?: Record<string, unknown>;
  onchangeSessionId?: string;
};

type MountOpts = {
  identity?: Partial<MutableIdentity>;
  route?: Record<string, unknown>;
  resolveRecordIdFromRoute?: boolean;
  createTo?: string;
  showMessages?: boolean;
  viewMode?: ViewMode;
  onAfterInit?: () => void;
  watchIdentity?: boolean;
  cancelHandler?: () => void | Promise<void>;
  /** When set, foreign route.meta.model must not trigger Browse. */
  formModel?: string;
  allowEnterEdit?: () => boolean;
};

function mountLifecycle(opts: MountOpts = {}) {
  const { router, route } = createFeStubRouter({
    route: {
      name: 'Detail',
      path: '/app/items/rec-1',
      fullPath: '/app/items/rec-1',
      params: { id: 'rec-1' },
      query: {},
      meta: {},
      ...(opts.route || {}),
    },
  });

  const identity = reactive<MutableIdentity>({
    recordId: undefined,
    viewMode: opts.viewMode ?? 'display',
    initialValues: { Name: 'seed' },
    onchangeSessionId: undefined,
    ...(opts.identity || {}),
  });

  const controller = makeController();
  const onchangeCtrl = {
    reset: fnRecorder(() => {}),
    pause: fnRecorder(() => {}),
    resume: fnRecorder(() => {}),
  };
  const resetOnchangeAgg = fnRecorder(() => {});
  const emitCancelable = fnRecorder(async () => true);
  const emit = fnRecorder((_event?: string, _payload?: any) => {});
  const exposedFormData = computed(() => ({ Name: 'draft' }));

  let api: ReturnType<typeof useFormViewLifecycle<any>> | null = null;

  const Host = defineComponent({
    setup() {
      api = useFormViewLifecycle({
        identity,
        route,
        router,
        controller: controller as any,
        resolvedResolveRecordIdFromRoute: computed(() => opts.resolveRecordIdFromRoute ?? true),
        resolvedShowMessages: computed(() => opts.showMessages ?? false),
        resolvedCreateTo: computed(() => opts.createTo),
        viewMode: computed(() => identity.viewMode ?? 'display'),
        exposedFormData: exposedFormData as any,
        onchangeCtrl: onchangeCtrl as any,
        resetOnchangeAgg,
        emitCancelable,
        emit,
        _t: (k: string) => k,
        cancelHandler: opts.cancelHandler,
        formModel: opts.formModel ? () => opts.formModel : undefined,
        allowEnterEdit: opts.allowEnterEdit,
      });
      if (opts.watchIdentity !== false) {
        api.watchFormIdentity(opts.onAfterInit);
      }
      return () => h('div');
    },
  });

  const mounted = mountApp(Host, { plugins: [createPinia(), router] });

  return {
    ...mounted,
    api: () => api!,
    identity,
    route,
    router,
    controller,
    onchangeCtrl,
    resetOnchangeAgg,
    emitCancelable,
    emit,
  };
}

describe('useFormViewLifecycle', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    ChoyMessage.success = fnRecorder(() => {}) as any;
    ChoyMessage.error = fnRecorder(() => {}) as any;
    console.warn = fnRecorder(() => {}) as any;
  });

  afterEach(() => {
    ChoyMessage.success = origSuccess;
    ChoyMessage.error = origError;
    console.warn = origWarn;
  });

  test('effectiveRecordId normalizes blank and literal null/undefined strings', () => {
    const m = mountLifecycle({
      watchIdentity: false,
      resolveRecordIdFromRoute: false,
      identity: { recordId: ' undefined ' },
    });
    expect(m.api().effectiveRecordId.value).toBeUndefined();
    m.identity.recordId = 'null';
    expect(m.api().effectiveRecordId.value).toBeUndefined();
    m.unmount();
  });

  test('effectiveRecordId prefers identity then route params', async () => {
    const m = mountLifecycle({ resolveRecordIdFromRoute: true, watchIdentity: false });
    expect(m.api().effectiveRecordId.value).toBe('rec-1');
    m.identity.recordId = 'prop-id';
    expect(m.api().effectiveRecordId.value).toBe('prop-id');
    m.unmount();
  });

  test('skips route reload when active route meta.model differs from formModel', async () => {
    const m = mountLifecycle({
      resolveRecordIdFromRoute: true,
      formModel: 'auth.User',
      route: {
        name: 'UserDetail',
        path: '/web/auth/users/u1',
        fullPath: '/web/auth/users/u1',
        params: { id: 'u1' },
        query: {},
        meta: { model: 'auth.User', pageKind: 'record' },
      },
    });
    await flushPromises();
    expect(m.controller.beginDisplay.calls.map((c: any[]) => c[0])).toContain('u1');
    const afterUser = m.controller.beginDisplay.calls.length;

    m.route.name = 'CompanyDetail';
    m.route.params = { id: 'c1' };
    m.route.path = '/web/base/companies/c1';
    m.route.fullPath = '/web/base/companies/c1';
    m.route.meta = { model: 'base.Company', pageKind: 'record' };
    await flushPromises();

    expect(m.controller.beginDisplay.calls.length).toBe(afterUser);
    expect(m.api().effectiveRecordId.value).toBeUndefined();
    m.unmount();
  });

  test('still loads explicit recordId on a foreign model route', async () => {
    const m = mountLifecycle({
      resolveRecordIdFromRoute: true,
      formModel: 'auth.User',
      identity: { recordId: 'u1' },
      route: {
        name: 'CompanyDetail',
        path: '/web/base/companies/c1',
        fullPath: '/web/base/companies/c1',
        params: { id: 'c1' },
        query: {},
        meta: { model: 'base.Company', pageKind: 'record' },
      },
    });
    await flushPromises();
    expect(m.controller.beginDisplay.calls.map((c: any[]) => c[0])).toContain('u1');
    expect(m.controller.beginDisplay.calls.map((c: any[]) => c[0])).not.toContain('c1');
    m.unmount();
  });

  test('still reloads when same-model create route drops the id', async () => {
    const m = mountLifecycle({
      resolveRecordIdFromRoute: true,
      formModel: 'demo.Widget',
      route: {
        name: 'WidgetDetail',
        path: '/demo/widgets/1',
        fullPath: '/demo/widgets/1',
        params: { id: '1' },
        query: {},
        meta: { model: 'demo.Widget', pageKind: 'record' },
      },
    });
    await flushPromises();
    expect(m.controller.beginDisplay.calls.map((c: any[]) => c[0])).toContain('1');

    m.route.name = 'WidgetCreate';
    m.route.params = {};
    m.route.path = '/demo/widgets/new';
    m.route.fullPath = '/demo/widgets/new';
    m.route.meta = { model: 'demo.Widget', pageKind: 'create' };
    await flushPromises();

    expect(m.controller.beginCreate.calls.length).toBeGreaterThan(0);
    m.unmount();
  });

  test('effectiveRecordId reads route.params.recordId and query fallbacks', () => {
    const m = mountLifecycle({
      resolveRecordIdFromRoute: true,
      watchIdentity: false,
      route: { params: { recordId: 'from-param' }, query: {} },
    });
    expect(m.api().effectiveRecordId.value).toBe('from-param');
    m.unmount();

    const m2 = mountLifecycle({
      resolveRecordIdFromRoute: true,
      watchIdentity: false,
      route: { params: {}, query: { Id: 'from-query' } },
    });
    expect(m2.api().effectiveRecordId.value).toBe('from-query');
    m2.unmount();
  });

  test('handleRefresh without id emits refresh-success null', async () => {
    const m = mountLifecycle({
      watchIdentity: false,
      resolveRecordIdFromRoute: false,
      identity: { recordId: undefined },
    });
    await m.api().handleRefresh();
    expect(m.emit.calls.some(c => c[0] === 'refresh-success' && (c[1] as any)?.record == null)).toBe(true);
    m.unmount();
  });

  test('handleCreate no-op without createTo; pushes when set', async () => {
    const m = mountLifecycle({ watchIdentity: false, createTo: undefined });
    await m.api().handleCreate();
    m.unmount();

    const m2 = mountLifecycle({ watchIdentity: false, createTo: '/new' });
    const push = fnRecorder(async () => {});
    m2.router.push = push as any;
    await m2.api().handleCreate();
    expect(push.calls[0]?.[0]).toBe('/new');
    m2.unmount();
  });

  test('handleDelete with empty path segments skips navigation', async () => {
    const m = mountLifecycle({
      watchIdentity: false,
      route: { path: '/', fullPath: '/', params: {}, query: {} },
    });
    m.controller.vm.original = { Id: 'x1' };
    const replace = fnRecorder(async () => {});
    m.router.replace = replace as any;
    const pending = m.api().handleDelete();
    resolveConfirmChoy('confirm');
    await pending;
    await flushPromises();
    expect(replace.calls.length).toBe(0);
    m.unmount();
  });

  test('initializeForm loads record when id present', async () => {
    const m = mountLifecycle();
    await flushPromises();
    expect(m.controller.beginDisplay.calls.length).toBeGreaterThan(0);
    expect(m.emit.calls.some(c => c[0] === 'load-success')).toBe(true);
    m.unmount();
  });

  test('initializeForm create path and display viewMode on create', async () => {
    const m = mountLifecycle({
      identity: { recordId: undefined, viewMode: 'display' },
      route: { params: {}, path: '/app/items/new', fullPath: '/app/items/new' },
    });
    await flushPromises();
    expect(m.controller.beginCreate.calls.length).toBe(1);
    expect(m.controller.vm.mode).toBe('display');
    m.unmount();
  });

  test('initializeForm skips when before-load canceled', async () => {
    const m = mountLifecycle();
    m.emitCancelable.mockImplementation(async () => false);
    await m.api().initializeForm();
    await flushPromises();
    const displayAfter = m.controller.beginDisplay.calls.length;
    await m.api().initializeForm();
    await flushPromises();
    expect(m.controller.beginDisplay.calls.length).toBe(displayAfter);
    m.unmount();
  });

  test('initializeForm ignores stale completion after bumpInitializeSeq', async () => {
    const m = mountLifecycle({ watchIdentity: false });
    let release: (() => void) | undefined;
    m.controller.beginDisplay.mockImplementation(
      () =>
        new Promise<void>(resolve => {
          release = resolve;
        })
    );
    const pending = m.api().initializeForm();
    await flushPromises();
    m.api().bumpInitializeSeq();
    release?.();
    await pending;
    await flushPromises();
    expect(m.emit.calls.some(c => c[0] === 'change')).toBe(false);
    m.unmount();
  });

  test('initializeForm emits action-error on load failure', async () => {
    const m = mountLifecycle({ watchIdentity: false });
    m.controller.beginDisplay.mockImplementation(async () => {
      throw 'boom';
    });
    await m.api().initializeForm();
    await flushPromises();
    const errCall = m.emit.calls.find(c => c[0] === 'action-error');
    expect((errCall?.[1] as any)?.action).toBe('load');
    expect((errCall?.[1] as any)?.error?.message).toBe('boom');
    m.unmount();
  });

  test('initializeForm edit load failure seeds soft-fail frame from initialValues', async () => {
    const m = mountLifecycle({
      watchIdentity: false,
      identity: {
        recordId: 'u1',
        viewMode: 'edit',
        initialValues: { Id: 'u1', Theme: 'light' },
      },
    });
    m.controller.beginDisplay.mockImplementation(async () => {
      throw new Error('offline');
    });
    await m.api().initializeForm();
    await flushPromises();
    expect(m.controller.vm.mode).toBe('edit');
    expect(m.controller.vm.hasAppliedOnce).toBe(true);
    expect(m.controller.vm.error instanceof Error && m.controller.vm.error.message).toBe('offline');
    expect((m.controller.vm.draft as any)?.Theme).toBe('light');
    expect((m.controller.vm.original as any)?.Theme).toBe('light');
    expect(m.onchangeCtrl.reset.calls.length).toBeGreaterThan(0);
    expect(m.resetOnchangeAgg.calls.length).toBeGreaterThan(0);
    m.unmount();
  });

  test('watchFormIdentity re-inits and beginEdit when viewMode is edit', async () => {
    const afterInit = fnRecorder(() => {});
    const m = mountLifecycle({ onAfterInit: afterInit, identity: { viewMode: 'edit' } });
    await flushPromises();
    expect(m.controller.beginEdit.calls.length).toBeGreaterThan(0);
    expect(afterInit.calls.length).toBeGreaterThan(0);
    const before = m.controller.beginDisplay.calls.length;
    m.route.params = { id: 'rec-2' };
    m.route.path = '/app/items/rec-2';
    await flushPromises();
    expect(m.controller.beginDisplay.calls.length).toBeGreaterThan(before);
    m.unmount();
  });

  test('handleEdit resets onchange and emits mode-change', () => {
    const m = mountLifecycle({ watchIdentity: false });
    m.api().handleEdit();
    expect(m.onchangeCtrl.reset.calls.length).toBe(1);
    expect(m.emit.calls.some(c => c[0] === 'mode-change' && (c[1] as any)?.mode === 'edit')).toBe(true);
    m.unmount();
  });

  test('handleEdit and identity edit no-op when allowEnterEdit is false', async () => {
    const m = mountLifecycle({
      watchIdentity: false,
      allowEnterEdit: () => false,
    });
    m.api().handleEdit();
    expect(m.controller.beginEdit.calls.length).toBe(0);
    m.unmount();

    const blocked = mountLifecycle({
      onAfterInit: () => {},
      identity: { viewMode: 'edit' },
      allowEnterEdit: () => false,
    });
    await flushPromises();
    expect(blocked.controller.beginEdit.calls.length).toBe(0);
    blocked.unmount();
  });

  test('handleRestore no-ops without original Id', async () => {
    const m = mountLifecycle({ watchIdentity: false });
    m.controller.vm.original = null;
    m.api().handleRestore();
    expect(m.controller.restore.calls.length).toBe(0);
    m.unmount();
  });

  test('handleRestore confirms, restores, and emits restore-success', async () => {
    const m = mountLifecycle({ watchIdentity: false });
    m.controller.vm.original = { Id: 'rec-9', DeletedAt: '2024-01-01T00:00:00.000Z' };
    m.api().handleRestore();
    resolveConfirmChoy('confirm');
    await flushPromises();
    expect(m.emitCancelable.calls.some(c => c[0] === 'before-restore')).toBe(true);
    expect(m.controller.restore.calls.length).toBe(1);
    expect(m.resetOnchangeAgg.calls.length).toBeGreaterThan(0);
    expect(m.emit.calls.some(c => c[0] === 'restore-success')).toBe(true);
    expect((ChoyMessage.success as any).calls.length).toBeGreaterThan(0);
    m.unmount();
  });

  test('handleRestore respects before-restore cancel and restore failure', async () => {
    const blocked = mountLifecycle({ watchIdentity: false });
    blocked.controller.vm.original = { Id: 'rec-b' };
    blocked.emitCancelable.mockImplementation(async () => false);
    blocked.api().handleRestore();
    resolveConfirmChoy('confirm');
    await flushPromises();
    expect(blocked.controller.restore.calls.length).toBe(0);
    blocked.unmount();

    const failed = mountLifecycle({ watchIdentity: false });
    failed.controller.vm.original = { Id: 'rec-f' };
    failed.controller.restore = fnRecorder(async () => {
      throw new Error('restore failed');
    }) as any;
    failed.api().handleRestore();
    resolveConfirmChoy('confirm');
    await flushPromises();
    expect(
      failed.emit.calls.some(c => c[0] === 'action-error' && (c[1] as any)?.action === 'restore')
    ).toBe(true);
    expect((ChoyMessage.error as any).calls.length).toBeGreaterThan(0);
    failed.unmount();
  });

  test('handleRestore dismiss/cancel is silent', async () => {
    const m = mountLifecycle({ watchIdentity: false });
    m.controller.vm.original = { Id: 'rec-d' };
    m.api().handleRestore();
    resolveConfirmChoy('dismiss');
    await flushPromises();
    expect(m.controller.restore.calls.length).toBe(0);
    m.unmount();
  });

  test('handleCancel prefers cancelHandler over router.back', async () => {
    const cancelHandler = fnRecorder(async () => {});
    const m = mountLifecycle({
      watchIdentity: false,
      resolveRecordIdFromRoute: false,
      viewMode: 'create',
      identity: { viewMode: 'create', recordId: undefined },
      cancelHandler,
    });
    const back = fnRecorder(async () => {});
    m.router.back = back as any;
    await m.api().handleCancel();
    expect(cancelHandler.calls.length).toBe(1);
    expect(back.calls.length).toBe(0);
    m.unmount();
  });

  test('handleCancel in create mode calls router.back', async () => {
    const m = mountLifecycle({
      viewMode: 'create',
      watchIdentity: false,
      route: {
        name: 'New',
        path: '/app/items/new',
        fullPath: '/app/items/new',
        params: {},
        query: {},
        meta: { pageKind: 'create' },
      },
    });
    const back = fnRecorder(() => {});
    m.router.back = back;
    await m.api().handleCancel();
    expect(back.calls.length).toBe(1);
    m.unmount();
  });

  test('handleCancel after in-place copy restores display without history back', async () => {
    const m = mountLifecycle({
      viewMode: 'create',
      watchIdentity: false,
      route: {
        name: 'Detail',
        path: '/app/items/rec-1',
        fullPath: '/app/items/rec-1',
        params: { id: 'rec-1' },
        query: {},
        meta: { pageKind: 'record' },
      },
    });
    const back = fnRecorder(() => {});
    m.router.back = back;
    m.controller.vm.mode = 'create';
    m.controller.beginDisplay.mockImplementation(async (id: string) => {
      m.controller.vm.original = { Id: id, Name: 'orig' };
      m.controller.vm.mode = 'display';
    });
    await m.api().handleCancel();
    await flushPromises();
    expect(back.calls.length).toBe(0);
    expect(m.controller.beginDisplay.calls.length).toBe(1);
    expect(m.controller.beginDisplay.calls[0]?.[0]).toBe('rec-1');
    expect(m.emit.calls.some(c => c[0] === 'mode-change' && (c[1] as any)?.mode === 'display')).toBe(true);
    m.unmount();
  });

  test('handleCancel create back suppresses a second dirty-leave prompt', async () => {
    const m = mountLifecycle({
      viewMode: 'create',
      watchIdentity: false,
      route: {
        name: 'New',
        path: '/app/items/new',
        fullPath: '/app/items/new',
        params: {},
        query: {},
        meta: { pageKind: 'create' },
      },
    });
    await m.api().initializeForm();
    await flushPromises();
    m.controller.vm.draft = { Name: 'edited-away' };
    // Real back() is void; drive the leave guard via push like a delayed popstate.
    m.router.back = () => {
      void m.router.push('/app/items');
    };
    queueMicrotask(() => resolveConfirmChoy('confirm'));
    await m.api().handleCancel();
    await flushPromises();
    // `leaving` stays true across back() so the leave guard does not open a second confirm.
    expect(useConfirmChoyStore().open).toBe(false);
    m.unmount();
  });

  test('handleCancel create back keeps leaving through a delayed history commit', async () => {
    const m = mountLifecycle({
      viewMode: 'create',
      watchIdentity: false,
      route: {
        name: 'New',
        path: '/app/items/new',
        fullPath: '/app/items/new',
        params: {},
        query: {},
        meta: {},
      },
    });
    m.controller.beginCreate.mockImplementation(async (seed: any) => {
      m.controller.vm.draft = { ...(seed || {}) };
      m.controller.vm.mode = 'create';
    });
    await m.api().initializeForm();
    await flushPromises();
    m.controller.vm.draft = { Name: 'edited-away' };

    // history.go(-1) often commits after the next macrotask; leaving must still
    // cover the leave guard so discard confirm does not reopen.
    m.router.back = () => {
      setTimeout(() => {
        void m.router.push('/app/items');
      }, 20);
    };
    const cancelPending = m.api().handleCancel();
    await flushPromises();
    resolveConfirmChoy('confirm');
    await cancelPending;
    await flushPromises();
    expect(useConfirmChoyStore().open).toBe(false);
    expect(m.router.currentRoute.value.fullPath).toBe('/app/items');
    m.unmount();
  });

  test('handleCancel create back with popstate still suppresses the leave prompt', async () => {
    const m = mountLifecycle({
      viewMode: 'create',
      watchIdentity: false,
      route: {
        name: 'New',
        path: '/app/items/new',
        fullPath: '/app/items/new',
        params: {},
        query: {},
        meta: {},
      },
    });
    m.controller.beginCreate.mockImplementation(async (seed: any) => {
      m.controller.vm.draft = { ...(seed || {}) };
      m.controller.vm.mode = 'create';
    });
    await m.api().initializeForm();
    await flushPromises();
    m.controller.vm.draft = { Name: 'edited-away' };

    const pop = installPopstateCapture();
    try {
      m.router.back = () => {
        pop.fire();
        void m.router.push('/app/items');
      };
      const cancelPending = m.api().handleCancel();
      await flushPromises();
      resolveConfirmChoy('confirm');
      await cancelPending;
      await flushPromises();
      expect(useConfirmChoyStore().open).toBe(false);
      expect(m.router.currentRoute.value.fullPath).toBe('/app/items');
    } finally {
      pop.restore();
      m.unmount();
    }
  });

  test('handleCancel create back releases leaving when popstate never commits', async () => {
    const m = mountLifecycle({
      viewMode: 'create',
      watchIdentity: false,
      route: {
        name: 'New',
        path: '/app/items/new',
        fullPath: '/app/items/new',
        params: {},
        query: {},
        meta: {},
      },
    });
    m.controller.beginCreate.mockImplementation(async (seed: any) => {
      m.controller.vm.draft = { ...(seed || {}) };
      m.controller.vm.mode = 'create';
    });
    await m.api().initializeForm();
    await flushPromises();
    m.controller.vm.draft = { Name: 'edited-away' };

    const pop = installPopstateCapture();
    try {
      // popstate without a committed navigation — bounded fallback must release leaving.
      m.router.back = () => {
        pop.fire();
      };
      const cancelPending = m.api().handleCancel();
      await flushPromises();
      resolveConfirmChoy('confirm');
      await new Promise<void>((resolve) => setTimeout(resolve, 300));
      await cancelPending;
      expect(m.router.currentRoute.value.fullPath).toBe('/app/items/new');
      expect(m.api().isFormDirty()).toBe(true);
      const pending = m.router.push('/app/elsewhere');
      await flushPromises();
      expect(useConfirmChoyStore().open).toBe(true);
      resolveConfirmChoy('dismiss');
      await pending;
    } finally {
      pop.restore();
      m.unmount();
    }
  });

  test('handleCancel create no-op back still prompts on a later dirty leave', async () => {
    const m = mountLifecycle({
      viewMode: 'create',
      watchIdentity: false,
      route: {
        name: 'New',
        path: '/app/items/new',
        fullPath: '/app/items/new',
        params: {},
        query: {},
        meta: {},
      },
    });
    m.controller.beginCreate.mockImplementation(async (seed: any) => {
      m.controller.vm.draft = { ...(seed || {}) };
      m.controller.vm.mode = 'create';
    });
    await m.api().initializeForm();
    await flushPromises();
    m.controller.vm.draft = { Name: 'edited-away' };
    expect(m.api().isFormDirty()).toBe(true);
    // First history entry: back() does not navigate; leaving must clear after the no-op.
    m.router.back = () => {};
    const cancelPending = m.api().handleCancel();
    await flushPromises();
    resolveConfirmChoy('confirm');
    await cancelPending;
    await flushPromises();
    expect(m.router.currentRoute.value.fullPath).toBe('/app/items/new');
    expect(m.api().isFormDirty()).toBe(true);
    const pending = m.router.push('/app/elsewhere');
    await flushPromises();
    expect(useConfirmChoyStore().open).toBe(true);
    resolveConfirmChoy('dismiss');
    await pending;
    m.unmount();
  });

  test('handleCancel reloads display and handles beginDisplay error', async () => {
    const m = mountLifecycle({ watchIdentity: false });
    m.controller.beginDisplay.mockImplementation(async () => {
      throw new Error('reload fail');
    });
    await m.api().handleCancel();
    await flushPromises();
    expect(m.emit.calls.some(c => c[0] === 'action-error' && (c[1] as any)?.action === 'load')).toBe(true);
    expect(m.emit.calls.some(c => c[0] === 'mode-change' && (c[1] as any)?.mode === 'display')).toBe(true);
    m.unmount();
  });

  test('handleReset emits reset with form data', () => {
    const m = mountLifecycle({ watchIdentity: false });
    m.api().handleReset();
    expect(m.controller.reset.calls.length).toBe(1);
    expect(m.emit.calls.some(c => c[0] === 'reset')).toBe(true);
    m.unmount();
  });

  test('handleCreate no-op without createTo; push emits action-error on failure', async () => {
    const m = mountLifecycle({ watchIdentity: false, createTo: undefined });
    await m.api().handleCreate();
    expect(m.router.push).toBeDefined();

    const m2 = mountLifecycle({ watchIdentity: false, createTo: '/new' });
    const push = fnRecorder(async (_to: any) => {});
    m2.router.push = push as any;
    await m2.api().handleCreate();
    expect(push.calls.length).toBe(1);

    m2.router.push = fnRecorder(async () => {
      throw new Error('nav fail');
    }) as any;
    await m2.api().handleCreate();
    expect(m2.emit.calls.some(c => c[0] === 'action-error' && (c[1] as any)?.action === 'create')).toBe(true);
    m.unmount();
    m2.unmount();
  });

  test('handleCancel without record id still emits display mode', async () => {
    const m = mountLifecycle({
      watchIdentity: false,
      resolveRecordIdFromRoute: false,
      identity: { recordId: undefined },
    });
    await m.api().handleCancel();
    expect(m.controller.beginDisplay.calls.length).toBe(0);
    expect(m.emit.calls.some(c => c[0] === 'mode-change' && (c[1] as any)?.mode === 'display')).toBe(true);
    m.unmount();
  });

  test('handleRefresh respects before-refresh and no-id success', async () => {
    const m = mountLifecycle({
      watchIdentity: false,
      identity: { recordId: undefined },
      route: { params: {}, path: '/x', fullPath: '/x' },
    });
    m.emitCancelable.mockImplementation(async () => false);
    await m.api().handleRefresh();
    expect(m.controller.beginDisplay.calls.length).toBe(0);

    m.emitCancelable.mockImplementation(async () => true);
    await m.api().handleRefresh();
    expect(m.emit.calls.some(c => c[0] === 'refresh-success' && (c[1] as any)?.record === null)).toBe(true);
    m.unmount();
  });

  test('handleRefresh success and failure messages', async () => {
    const m = mountLifecycle({ watchIdentity: false, showMessages: true });
    m.controller.vm.original = { Id: 'rec-1' };
    m.controller.beginDisplay.mockImplementation(async () => {
      m.controller.vm.original = { Id: 'rec-1', Name: 'ok' };
    });
    await m.api().handleRefresh();
    await flushPromises();
    expect((ChoyMessage.success as any).calls.length).toBe(1);

    m.controller.beginDisplay.mockImplementation(async () => {
      throw new Error('refresh err');
    });
    await m.api().handleRefresh();
    await flushPromises();
    expect((ChoyMessage.error as any).calls.length).toBe(1);
    expect(m.emit.calls.some(c => c[0] === 'action-error' && (c[1] as any)?.action === 'refresh')).toBe(true);
    m.unmount();
  });

  test('handleCopy no-op without original; otherwise beginCreate', async () => {
    const m = mountLifecycle({ watchIdentity: false });
    await m.api().handleCopy();
    expect(m.controller.beginCreate.calls.length).toBe(0);

    m.controller.vm.original = { Id: '1', Name: 'A' };
    await m.api().handleCopy();
    await flushPromises();
    expect(m.controller.beginCreate.calls.length).toBe(1);
    expect(m.emit.calls.some(c => c[0] === 'copy')).toBe(true);
    m.unmount();
  });

  test('handleDelete confirm cancel/dismiss, before-delete, success navigation', async () => {
    const m = mountLifecycle({ watchIdentity: false });
    m.controller.vm.original = null;
    m.api().handleDelete();
    await flushPromises();

    m.controller.vm.original = { Id: 'del-1' };
    m.api().handleDelete();
    resolveConfirmChoy('dismiss');
    await flushPromises();

    m.api().handleDelete();
    resolveConfirmChoy('cancel');
    await flushPromises();

    m.emitCancelable.mockImplementation(async () => false);
    m.api().handleDelete();
    resolveConfirmChoy('confirm');
    await flushPromises();
    expect(m.controller.delete.calls.length).toBe(0);

    m.emitCancelable.mockImplementation(async () => true);
    const replace = fnRecorder(async (_to: any) => {});
    m.router.replace = replace as any;
    const store = useBreadcrumbStore();
    store.breadcrumbStack.push({
      title: 'Item',
      path: '/app/items/del-1',
      clickable: true,
      timestamp: 1,
      kind: 'page',
    });
    m.api().handleDelete();
    resolveConfirmChoy('confirm');
    await flushPromises();
    expect(m.controller.delete.calls.length).toBe(1);
    expect(replace.calls.length).toBe(1);

    m.unmount();
  });

  test('handleDelete delete-success preventDefault skips list navigation', async () => {
    const m = mountLifecycle({ watchIdentity: false });
    m.controller.vm.original = { Id: 'del-pd' };
    const replace = fnRecorder(async (_to: any) => {});
    m.router.replace = replace as any;
    m.emit.mockImplementation((event: string, payload?: any) => {
      if (event === 'delete-success') payload?.preventDefault?.();
    });
    m.api().handleDelete();
    resolveConfirmChoy('confirm');
    await flushPromises();
    expect(replace.calls.length).toBe(0);
    m.unmount();
  });

  test('handleDelete failure emits action-error', async () => {
    const m = mountLifecycle({ watchIdentity: false });
    m.controller.vm.original = { Id: 'x' };
    m.controller.delete.mockImplementation(async () => {
      throw new Error('del fail');
    });
    m.api().handleDelete();
    resolveConfirmChoy('confirm');
    await flushPromises();
    expect(m.emit.calls.some(c => c[0] === 'action-error' && (c[1] as any)?.action === 'delete')).toBe(true);
    expect((ChoyMessage.error as any).calls.length).toBeGreaterThan(0);
    m.unmount();
  });

  test('handleDelete pops matching breadcrumb entry', async () => {
    const m = mountLifecycle({
      watchIdentity: false,
      resolveRecordIdFromRoute: false,
      identity: { recordId: 'rec-1' },
    });
    const breadcrumbStore = useBreadcrumbStore();
    const stack = breadcrumbStore.breadcrumbStack as any[];
    stack.length = 0;
    stack.push({ path: m.route.path, title: 'Detail' });
    m.controller.vm.original = { Id: 'rec-1' };
    const pending = m.api().handleDelete();
    resolveConfirmChoy('confirm');
    await pending;
    await flushPromises();
    expect(stack.some((e: any) => e.path === m.route.path)).toBe(false);
    m.unmount();
  });

  test('handleDelete breadcrumb update failure is warned', async () => {
    setActivePinia(undefined as any);
    try {
      const { router, route } = createFeStubRouter({
        route: {
          name: 'Detail',
          path: '/app/items/warn-1',
          fullPath: '/app/items/warn-1',
          params: { id: 'warn-1' },
          query: {},
          meta: {},
        },
      });
      const identity = reactive<MutableIdentity>({ viewMode: 'display' });
      const controller = makeController();
      controller.vm.original = { Id: 'warn-1' };
      const emitCancelable = fnRecorder(async () => true);
      const emit = fnRecorder(() => {});
      let api: ReturnType<typeof useFormViewLifecycle<any>> | null = null;
      const Host = defineComponent({
        setup() {
          api = useFormViewLifecycle({
            identity,
            route,
            router,
            controller: controller as any,
            resolvedResolveRecordIdFromRoute: computed(() => false),
            resolvedShowMessages: computed(() => false),
            resolvedCreateTo: computed(() => undefined),
            viewMode: computed(() => 'display'),
            exposedFormData: computed(() => ({})),
            onchangeCtrl: { reset: () => {} } as any,
            resetOnchangeAgg: () => {},
            emitCancelable,
            emit,
            _t: (k: string) => k,
          });
          return () => h('div');
        },
      });
      mountApp(Host, { plugins: [router] });
      api!.handleDelete();
      resolveConfirmChoy('confirm');
      await flushPromises();
      expect((console.warn as any).calls.some((c: any[]) => String(c[0]).includes('breadcrumb'))).toBe(true);
    } finally {
      setActivePinia(createPinia());
    }
  });

  test('dirty edit cancel and refresh wait for discard confirmation', async () => {
    const m = mountLifecycle({ watchIdentity: false, viewMode: 'edit' });
    m.controller.vm.original = { Id: 'rec-1', Name: 'a' };
    m.controller.vm.draft = { Id: 'rec-1', Name: 'b' };
    expect(m.api().isFormDirty()).toBe(true);

    const pendingCancel = m.api().handleCancel();
    await flushPromises();
    resolveConfirmChoy('cancel');
    await pendingCancel;
    expect(m.controller.beginDisplay.calls.length).toBe(0);

    const pendingRefresh = m.api().handleRefresh();
    await flushPromises();
    resolveConfirmChoy('confirm');
    await pendingRefresh;
    expect(m.controller.beginDisplay.calls.length).toBe(1);
    m.unmount();
  });

  test('route leave asks before discarding a dirty edit', async () => {
    const m = mountLifecycle({ watchIdentity: false, viewMode: 'edit' });
    m.controller.vm.original = { Id: 'rec-1', Name: 'a' };
    m.controller.vm.draft = { Id: 'rec-1', Name: 'b' };
    const pending = m.router.push('/elsewhere');
    await flushPromises();
    expect(useConfirmChoyStore().open).toBe(true);
    resolveConfirmChoy('dismiss');
    await pending;
    m.unmount();
  });

  test('dirty leave settles a premature nav ticket while the discard dialog is open', async () => {
    resetLoadingRegistryForTests();
    const m = mountLifecycle({ watchIdentity: false, viewMode: 'edit' });
    m.controller.vm.original = { Id: 'rec-1', Name: 'a' };
    m.controller.vm.draft = { Id: 'rec-1', Name: 'b' };
    // Mimic app-router ordering: nav ticket already open when the leave guard runs.
    beginNavigationLoading();
    expect(getLoadingRegistryDebugState().navTicketActive).toBe(true);
    const pending = m.router.push('/elsewhere-while-dirty');
    await flushPromises();
    expect(useConfirmChoyStore().open).toBe(true);
    expect(getLoadingRegistryDebugState().navTicketActive).toBe(false);
    resolveConfirmChoy('dismiss');
    await pending;
    m.unmount();
    resetLoadingRegistryForTests();
  });

  test('dirty leave does not re-arm nav chrome after discard while unreachable', async () => {
    resetLoadingRegistryForTests();
    const m = mountLifecycle({ watchIdentity: false, viewMode: 'edit' });
    // mountLifecycle installs its own Pinia — mark unreachable on that active store.
    useConnectivityStore().markUnreachable();
    m.controller.vm.original = { Id: 'rec-1', Name: 'a' };
    m.controller.vm.draft = { Id: 'rec-1', Name: 'b' };
    beginNavigationLoading();
    const pending = m.router.push('/elsewhere-unreachable');
    await flushPromises();
    expect(useConfirmChoyStore().open).toBe(true);
    resolveConfirmChoy('confirm');
    await pending;
    await flushPromises();
    expect(getLoadingRegistryDebugState().navTicketActive).toBe(false);
    useConnectivityStore().resetForTests();
    m.unmount();
    resetLoadingRegistryForTests();
  });

  test('dirty leave re-arms nav chrome after discard while reachable', async () => {
    resetLoadingRegistryForTests();
    const m = mountLifecycle({ watchIdentity: false, viewMode: 'edit' });
    m.controller.vm.original = { Id: 'rec-1', Name: 'a' };
    m.controller.vm.draft = { Id: 'rec-1', Name: 'b' };
    beginNavigationLoading();
    const pending = m.router.push('/elsewhere-reachable');
    await flushPromises();
    expect(useConfirmChoyStore().open).toBe(true);
    expect(getLoadingRegistryDebugState().navTicketActive).toBe(false);
    resolveConfirmChoy('confirm');
    await pending;
    await flushPromises();
    expect(getLoadingRegistryDebugState().navTicketActive).toBe(true);
    m.unmount();
    resetLoadingRegistryForTests();
  });

  test('route leave skips discard prompt when navigating to login', async () => {
    const m = mountLifecycle({ watchIdentity: false, viewMode: 'edit' });
    m.controller.vm.original = { Id: 'rec-1', Name: 'a' };
    m.controller.vm.draft = { Id: 'rec-1', Name: 'b' };
    const pending = m.router.push({ name: 'login', path: '/login' });
    await flushPromises();
    expect(useConfirmChoyStore().open).toBe(false);
    await pending;
    m.unmount();
  });

  test('route leave skips discard prompt when leaving login', async () => {
    const m = mountLifecycle({
      watchIdentity: false,
      viewMode: 'edit',
      route: { name: 'login', path: '/login', fullPath: '/login' },
    });
    m.controller.vm.original = { Id: 'rec-1', Name: 'a' };
    m.controller.vm.draft = { Id: 'rec-1', Name: 'b' };
    const pending = m.router.push('/home');
    await flushPromises();
    expect(useConfirmChoyStore().open).toBe(false);
    await pending;
    m.unmount();
  });

  test('auth exit dismisses an in-flight leave confirm', async () => {
    const m = mountLifecycle({ watchIdentity: false, viewMode: 'edit' });
    m.controller.vm.original = { Id: 'rec-1', Name: 'a' };
    m.controller.vm.draft = { Id: 'rec-1', Name: 'b' };
    void m.router.push('/elsewhere');
    await flushPromises();
    expect(useConfirmChoyStore().open).toBe(true);
    const toLogin = m.router.push({ name: 'login', path: '/login' });
    await flushPromises();
    expect(useConfirmChoyStore().open).toBe(false);
    await toLogin;
    m.unmount();
  });
});
