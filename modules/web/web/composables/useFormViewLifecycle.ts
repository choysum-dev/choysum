// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, nextTick, onBeforeUnmount, ref, toRaw, watch, type ComputedRef } from 'vue';
import type { RouteLocationNormalizedLoaded, RouteLocationRaw, Router } from 'vue-router';
import {
  beginNavigationLoading,
  settleNavigationIfActive,
} from '@/core/web/client/loadingRegistry';
import { deepClonePreserve } from '@/core/utils/clone';
import type { ClientModel, BaseModel } from '@/core/rpc';
import type { ViewMode } from '@/web/web/components/view/viewScopeKeys';
import { createTranslate } from '@/web/web/i18n';
import { resolveNavLoadingPolicy } from '@/web/web/router/navLoadingPolicy';
import { useBreadcrumbStore } from '@/web/web/stores/breadcrumbStore';
import { isConnectivityUnreachable } from '@/web/web/stores/connectivityStore';
import type { createFormController } from '@/web/web/controllers/formController';
import type { provideOnchange } from '@/web/web/composables/useOnchange';
import type { useOnchangeAggregation } from '@/web/web/composables/useOnchangeAggregation';
import { ChoyMessage } from './useChoyMessage';
import { confirmChoyAction, resolveConfirmChoy } from './confirmChoyAction';
import { shouldSkipFormDirtyLeavePrompt } from './formDirtyLeaveGuard';
import { isRowDraftDirty } from './listRowEdit';

/** Matches zh_CN msgctxt for discard confirm (not FormView's toolbar scope). */
const { _t: _tConfirmDiscard } = createTranslate('web', {
  path: 'web/composables/useFormViewLifecycle',
  location: 'confirmDiscardIfDirty',
});

/** Same scope as ChoyFormView so delete/restore/refresh strings extract into FormView msgctxt. */
const { _t: _tFormRefresh } = createTranslate('web', { scope: 'web/components/view/FormView' });

type FormController = ReturnType<typeof createFormController>;
type OnchangeCtrl = ReturnType<typeof provideOnchange>;
type OnchangeAgg = ReturnType<typeof useOnchangeAggregation>;

export type FormViewIdentityProps<T extends BaseModel> = Readonly<{
  recordId?: string;
  viewMode?: ViewMode;
  initialValues?: Partial<T>;
  onchangeSessionId?: string;
}>;

export type UseFormViewLifecycleOpts<T extends BaseModel> = {
  identity: FormViewIdentityProps<T>;
  route: RouteLocationNormalizedLoaded;
  router: Router;
  controller: FormController;
  resolvedResolveRecordIdFromRoute: ComputedRef<boolean>;
  resolvedShowMessages: ComputedRef<boolean>;
  resolvedCreateTo: ComputedRef<RouteLocationRaw | string | undefined>;
  viewMode: ComputedRef<ViewMode>;
  exposedFormData: ComputedRef<Partial<ClientModel<T>>>;
  onchangeCtrl: OnchangeCtrl;
  resetOnchangeAgg: OnchangeAgg['reset'];
  emitCancelable: (event: string, payload?: any) => Promise<boolean>;
  emit: (event: string, payload?: any) => void;
  _t: (key: string, ...args: any[]) => string;
  fieldsMetadata?: () => Record<string, { isReadonly?: boolean } | undefined> | undefined;
  /**
   * When set (e.g. dialog hosts), runs after dirty confirm instead of create-route
   * history back or in-place beginDisplay. Used by embedded FormViews that are not route-backed.
   */
  cancelHandler?: () => void | Promise<void>;
  /**
   * When this returns a boolean, leave/Cancel dirty checks use it instead of controller draft
   * vs original (Settings chrome passes page-level dirty).
   */
  externalDirty?: () => boolean | undefined;
  /** When true, block non-auth navigation (e.g. Settings Save in flight). */
  leaveBlocked?: () => boolean;
  /**
   * Form model key (e.g. auth.User). When set and the active route meta.model differs,
   * route-backed identity peeks and reloads are skipped so M2O navigation to another
   * model's detail does not Browse the foreign id on this store.
   */
  formModel?: () => string | undefined;
  /** When false, Edit / auto-enter-edit are no-ops (e.g. soft-deleted display). */
  allowEnterEdit?: () => boolean;
};

function normalizeRecordId(raw: unknown): string | undefined {
  const s = String(raw ?? '').trim();
  if (!s || s === 'undefined' || s === 'null') return undefined;
  return s;
}

export function useFormViewLifecycle<T extends BaseModel>(opts: UseFormViewLifecycleOpts<T>) {
  /** Create pages leave via history; copy stays on the record route and restores display. */
  function isCreateRouteCancel(): boolean {
    const kind = String(
      opts.route.meta && typeof opts.route.meta === 'object'
        ? (opts.route.meta as { pageKind?: unknown }).pageKind ?? ''
        : '',
    ).trim();
    if (kind === 'create') return true;
    if (kind === 'record' || kind === 'collection') return false;
    return !effectiveRecordId.value;
  }

  /** True when the active route still belongs to this form's model (or meta.model is unset). */
  function routeBelongsToForm(): boolean {
    const routeModel = String(
      opts.route.meta && typeof opts.route.meta === 'object'
        ? (opts.route.meta as { model?: unknown }).model ?? ''
        : '',
    ).trim();
    const formModel = String(opts.formModel?.() ?? '').trim();
    if (!routeModel || !formModel) return true;
    return routeModel === formModel;
  }

  function peekRouteRecordId(): string | undefined {
    if (!opts.resolvedResolveRecordIdFromRoute.value) {
      return undefined;
    }
    if (!routeBelongsToForm()) return undefined;
    const route = opts.route;
    return normalizeRecordId(
      route.params.recordId ?? route.params.id ?? route.params.Id ?? route.query.recordId ?? route.query.id ?? route.query.Id
    );
  }

  const effectiveRecordId = computed(() => normalizeRecordId(opts.identity.recordId) ?? peekRouteRecordId());

  const createBaseline = ref<Record<string, unknown> | null>(null);
  let leaving = false;

  function snapshotCreateBaseline() {
    const draft = opts.controller.vm.draft as Record<string, unknown> | null | undefined;
    createBaseline.value = draft ? (deepClonePreserve(draft) as Record<string, unknown>) : null;
  }

  function isFormDirty(): boolean {
    const override = opts.externalDirty?.();
    if (typeof override === 'boolean') return override;
    const draft = opts.controller.vm.draft as Record<string, unknown> | null | undefined;
    const meta = opts.fieldsMetadata?.();
    if (opts.viewMode.value === 'edit') {
      return isRowDraftDirty(opts.controller.vm.original as Record<string, unknown> | null, draft, meta as any);
    }
    if (opts.viewMode.value === 'create') {
      return isRowDraftDirty(createBaseline.value, draft, meta as any);
    }
    return false;
  }

  let leaveConfirmPending = false;

  async function confirmDiscardIfDirty(): Promise<boolean> {
    if (leaving || !isFormDirty()) return true;
    // One dialog at a time: a second Cancel click must not stack confirms.
    if (leaveConfirmPending) return false;
    leaveConfirmPending = true;
    try {
      await confirmChoyAction(
        _tConfirmDiscard('You have unsaved changes. Discard them?'),
        _tConfirmDiscard('Unsaved changes'),
        {
          confirmText: _tConfirmDiscard('Discard'),
          cancelText: _tConfirmDiscard('Cancel'),
          destructive: true,
        }
      );
      return true;
    } catch {
      return false;
    } finally {
      leaveConfirmPending = false;
    }
  }

  function dismissLeaveConfirmIfPending() {
    if (!leaveConfirmPending) return;
    resolveConfirmChoy('dismiss');
    leaveConfirmPending = false;
  }

  // Skip when entering or leaving login/logout/register — credential shells are
  // not durable drafts, and a pending leave dialog must not overlay the auth page.
  //
  // App router registers beginNavigationLoading before this leave guard, so a
  // dirty leave opens a nav ticket first. Settle that ticket while the discard
  // dialog is open (avoids handoff spinner behind the confirm); re-arm after
  // confirm when the session is still reachable.
  const removeLeaveGuard = opts.router.beforeEach?.((to, from) => {
    if (leaving) return true;
    if (shouldSkipFormDirtyLeavePrompt(to, from)) {
      dismissLeaveConfirmIfPending();
      return true;
    }
    // Settings Save (and similar control busy): do not leave or switch views mid-flight.
    if (opts.leaveBlocked?.()) return false;
    if (!isFormDirty()) return true;
    return (async () => {
      settleNavigationIfActive();
      if (!(await confirmDiscardIfDirty())) return false;
      if (resolveNavLoadingPolicy(to) === 'none' || isConnectivityUnreachable()) {
        delete (to.meta as { __navLoadingGen?: number }).__navLoadingGen;
        return true;
      }
      const generation = beginNavigationLoading();
      (to.meta as { __navLoadingGen?: number }).__navLoadingGen = generation;
      return true;
    })();
  });
  onBeforeUnmount(() => {
    removeLeaveGuard?.();
    dismissLeaveConfirmIfPending();
  });

  let initializeSeq = 0;

  async function initializeForm() {
    const seq = ++initializeSeq;
    const isStale = () => seq !== initializeSeq;
    const normId = effectiveRecordId.value;
    try {
      const ok = await opts.emitCancelable('before-load');
      if (!ok || isStale()) return;
      opts.onchangeCtrl.reset();
      opts.resetOnchangeAgg();
      if (normId) {
        await opts.controller.beginDisplay(normId);
        if (isStale()) return;
        createBaseline.value = null;
        opts.emit('mode-change', { mode: opts.controller.vm.mode as ViewMode });
        opts.emit('load-success', { record: (opts.controller.vm.original as any) || null });
      } else {
        await opts.controller.beginCreate(deepClonePreserve((opts.identity.initialValues || {}) as any));
        if (isStale()) return;
        snapshotCreateBaseline();
        if ((opts.identity.viewMode as any) === 'display') {
          (opts.controller.vm as any).mode = 'display';
        }
        opts.emit('mode-change', { mode: opts.controller.vm.mode as ViewMode });
        opts.emit('load-success', { record: null as any });
      }
      if (isStale()) return;
      opts.emit('change', { formData: toRaw(opts.exposedFormData.value) as any });
    } catch (e: any) {
      if (isStale()) return;
      const err = e instanceof Error ? e : new Error(String(e));
      // Edit intent with seed values: keep a soft-fail frame so BusyHost can show
      // Retry/Cancel instead of an empty hard-fail (e.g. Preferences offline).
      if ((opts.identity.viewMode as any) === 'edit' && normId) {
        const seed = deepClonePreserve((opts.identity.initialValues || {}) as Record<string, unknown>);
        if (seed && typeof seed === 'object' && Object.keys(seed).length > 0) {
          // beginDisplay may have partially armed onchange before failing — reset for the seed frame.
          opts.onchangeCtrl.reset();
          opts.resetOnchangeAgg();
          (opts.controller.vm as any).original = seed;
          (opts.controller.vm as any).draft = deepClonePreserve(seed);
          (opts.controller.vm as any).mode = 'edit';
          (opts.controller.vm as any).error = err;
          (opts.controller.vm as any).hasAppliedOnce = true;
          opts.emit('mode-change', { mode: 'edit' });
          opts.emit('action-error', { action: 'load', error: err });
          return;
        }
      }
      opts.emit('action-error', { action: 'load', error: err });
    }
  }

  function bumpInitializeSeq() {
    initializeSeq += 1;
  }

  function canEnterEdit(): boolean {
    return opts.allowEnterEdit?.() !== false;
  }

  function handleEdit() {
    if (!canEnterEdit()) return;
    opts.controller.beginEdit();
    opts.onchangeCtrl.reset();
    opts.resetOnchangeAgg();
    opts.emit('mode-change', { mode: 'edit' });
  }

  /**
   * Keep `leaving` true across create-cancel back() so the dirty leave guard does
   * not open a second confirm. Resolves when navigation finishes (afterEach) or
   * after a bounded fallback if back() is a no-op / never commits.
   *
   * Do not finish on a zero-delay "still on fromPath" check: real history.go(-1)
   * often commits after that macrotask, and clearing `leaving` early lets the
   * leave guard reopen the discard dialog (seen when Connection lost slows nav).
   */
  function awaitCreateCancelBack(): Promise<void> {
    return new Promise((resolve) => {
      let done = false;
      let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        if (done) return;
        done = true;
        if (fallbackTimer != null) clearTimeout(fallbackTimer);
        removeAfter?.();
        resolve();
      };
      const removeAfter = opts.router.afterEach?.(() => {
        finish();
      });
      // Absolute release so `leaving` cannot stick if afterEach never runs.
      fallbackTimer = setTimeout(() => {
        finish();
      }, 250);
      opts.router.back();
    });
  }

  async function handleCancel() {
    if (!(await confirmDiscardIfDirty())) return;
    leaving = true;
    try {
      opts.onchangeCtrl.reset();
      opts.resetOnchangeAgg();
      if (opts.cancelHandler) {
        createBaseline.value = null;
        await opts.cancelHandler();
        return;
      }
      if (opts.viewMode.value === 'create' && isCreateRouteCancel()) {
        await awaitCreateCancelBack();
        return;
      }
      const id = effectiveRecordId.value;
      if (id) {
        try {
          await opts.controller.beginDisplay(id);
        } catch (e: any) {
          const err = e instanceof Error ? e : new Error(String(e));
          opts.emit('action-error', { action: 'load', error: err });
        }
      }
      createBaseline.value = null;
      opts.emit('mode-change', { mode: 'display' });
    } finally {
      leaving = false;
    }
  }

  function handleReset() {
    opts.resetOnchangeAgg();
    opts.controller.reset();
    opts.onchangeCtrl.reset();
    opts.emit('reset', { formData: toRaw(opts.exposedFormData.value) as any });
  }

  async function handleCreate() {
    if (!opts.resolvedCreateTo.value) return;
    try {
      await opts.router.push(opts.resolvedCreateTo.value);
    } catch (e: unknown) {
      const err = e instanceof Error ? e : new Error(String(e));
      opts.emit('action-error', { action: 'create', error: err });
    }
  }

  async function handleRefresh() {
    if (!(await confirmDiscardIfDirty())) return;
    const ok = await opts.emitCancelable('before-refresh');
    if (!ok) return;

    const id = effectiveRecordId.value;
    if (!id) {
      opts.emit('refresh-success', { record: null });
      return;
    }
    try {
      await opts.controller.beginDisplay(id);
      if (opts.resolvedShowMessages.value) ChoyMessage.success(_tFormRefresh('Refreshed'));
      opts.emit('refresh-success', { record: (opts.controller.vm.original || null) as any });
    } catch (e: any) {
      if (opts.resolvedShowMessages.value) ChoyMessage.error(_tFormRefresh('Refresh failed'));
      const err = e instanceof Error ? e : new Error(String(e));
      opts.emit('action-error', { action: 'refresh', error: err });
    }
  }

  async function handleCopy() {
    if (!(opts.controller.vm.original as any)) return;
    const cp = deepClonePreserve(opts.controller.vm.original as any);
    delete (cp as any).Id;
    await opts.controller.beginCreate(cp);
    snapshotCreateBaseline();
    opts.resetOnchangeAgg();
    opts.emit('mode-change', { mode: 'create' });
    opts.onchangeCtrl.reset();
    opts.emit('copy', { formData: toRaw(opts.exposedFormData.value) as any });
  }

  function handleDelete() {
    const currId = (opts.controller.vm.original as any)?.Id;
    if (!currId) return;
    confirmChoyAction(
      _tFormRefresh('Are you sure you want to delete the current record? This action cannot be undone.'),
      _tFormRefresh('Confirm delete'),
      {
        confirmText: _tFormRefresh('Delete'),
        cancelText: _tFormRefresh('Cancel'),
        destructive: true,
      },
    )
      .then(async () => {
        const id = String(currId);
        const ok = await opts.emitCancelable('before-delete', { id });
        if (!ok) return;
        await opts.controller.delete();
        opts.resetOnchangeAgg();
        opts.emit('mode-change', { mode: 'display' });
        ChoyMessage.success(_tFormRefresh('Record deleted'));
        let defaultPrevented = false;
        opts.emit('delete-success', {
          id,
          preventDefault: () => {
            defaultPrevented = true;
          },
        });

        if (!defaultPrevented) {
          const currentRoute = opts.router.currentRoute.value;
          const pathSegments = currentRoute.path.split('/').filter(Boolean);
          if (pathSegments.length > 0) {
            const listPath = '/' + pathSegments.slice(0, -1).join('/');
            try {
              const breadcrumbStore = useBreadcrumbStore();
              const stack = breadcrumbStore.breadcrumbStack;
              if (stack.length > 0 && stack[stack.length - 1].path === currentRoute.path) {
                stack.pop();
              }
            } catch (e) {
              console.warn('Failed to update breadcrumb', e);
            }
            opts.router.replace(listPath);
          }
        }
      })
      .catch((e: unknown) => {
        if (e === 'cancel' || e === 'dismiss') return;
        ChoyMessage.error(_tFormRefresh('Delete failed'));
        const err = e instanceof Error ? e : new Error(String(e));
        opts.emit('action-error', { action: 'delete', error: err });
      });
  }

  function handleRestore() {
    const currId = (opts.controller.vm.original as any)?.Id;
    if (!currId) return;
    const restoreConfirmBody = _tFormRefresh('Are you sure you want to restore the current record?');
    const restoreConfirmTitle = _tFormRefresh('Confirm restore');
    const restoreConfirmOpts = {
      confirmText: _tFormRefresh('Restore'),
      cancelText: _tFormRefresh('Cancel'),
    };
    confirmChoyAction(restoreConfirmBody, restoreConfirmTitle, restoreConfirmOpts)
      .then(async () => {
        const id = String(currId);
        const ok = await opts.emitCancelable('before-restore', { id });
        if (!ok) return;
        await opts.controller.restore();
        opts.resetOnchangeAgg();
        ChoyMessage.success(_tFormRefresh('Record restored'));
        opts.emit('restore-success', { id });
      })
      .catch((e: unknown) => {
        if (e === 'cancel' || e === 'dismiss') return;
        ChoyMessage.error(_tFormRefresh('Restore failed'));
        const err = e instanceof Error ? e : new Error(String(e));
        opts.emit('action-error', { action: 'restore', error: err });
      });
  }

  /** Route-owned identity only: explicit recordId must still load on a foreign route. */
  function shouldSkipForeignRouteReload(): boolean {
    if (!opts.resolvedResolveRecordIdFromRoute.value) return false;
    if (normalizeRecordId(opts.identity.recordId)) return false;
    return !routeBelongsToForm();
  }

  function watchFormIdentity(onAfterInit?: () => void) {
    watch(
      () =>
        [
          opts.identity.recordId,
          opts.identity.viewMode,
          opts.identity.onchangeSessionId,
          opts.resolvedResolveRecordIdFromRoute.value ? String(opts.route.name ?? '') : '',
          opts.resolvedResolveRecordIdFromRoute.value
            ? String(
                opts.route.meta && typeof opts.route.meta === 'object'
                  ? (opts.route.meta as { model?: unknown }).model ?? ''
                  : '',
              )
            : '',
          opts.resolvedResolveRecordIdFromRoute.value ? peekRouteRecordId() ?? '' : '',
        ] as const,
      async () => {
        bumpInitializeSeq();
        // Leaving for another model's route with route-derived id: cancel; do not Browse foreign id.
        if (shouldSkipForeignRouteReload()) {
          return;
        }
        await nextTick();
        // Re-check after await: a queued continuation must not init on a newly foreign route.
        if (shouldSkipForeignRouteReload()) {
          return;
        }
        await initializeForm();
        const shouldAutoEdit =
          (opts.identity.viewMode as any) === 'edit' && canEnterEdit();
        if (shouldAutoEdit) {
          opts.controller.beginEdit();
        }
        onAfterInit?.();
      },
      { immediate: true, flush: 'sync' }
    );
  }

  async function runWhileLeaving<T>(fn: () => Promise<T> | T): Promise<T> {
    leaving = true;
    try {
      return await fn();
    } finally {
      leaving = false;
    }
  }

  return {
    effectiveRecordId,
    isFormDirty,
    confirmDiscardIfDirty,
    runWhileLeaving,
    initializeForm,
    bumpInitializeSeq,
    handleEdit,
    handleCancel,
    handleReset,
    handleCreate,
    handleRefresh,
    handleCopy,
    handleDelete,
    handleRestore,
    watchFormIdentity,
  };
}
