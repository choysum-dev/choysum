<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyViewBase
    :data-anchor="isSettingsPresentation ? 'choy.settings-view' : undefined"
    :data-testid="isSettingsPresentation ? 'choy-settings-view' : undefined"
    :chrome-anchor="isSettingsPresentation ? 'choy.settings.view-chrome' : 'choy.form.view-chrome'"
    :class="formViewBaseClass"
    :show-header="resolvedShowHeader"
    :show-actions="resolvedShowActions"
    :page-title="chromeTitle || undefined"
    :page-title-id="pageTitleId"
    :page-title-class="
      isSettingsPresentation ? 'choy-settings-view__page-title' : 'choy-form-view__page-title'
    "
    :page-title-actions-io="pageTitleActionsIo"
    :show-title-overflow="showTitleOverflow"
    :store="store"
    :busy="overlayBusy"
    :mode="formBusyMode"
    :sheet-surface="!isEmbedded"
    :sheet-pad="isEmbedded ? 'none' : 'form'"
    :scroll-regions="isEmbedded ? 'body' : 'body+footer'"
    :busy-host-class="formSheetHostClass"
    :busy-host-attrs="{
      'data-anchor': isSettingsPresentation ? 'choy.settings.sheet' : 'choy.form-view',
      'data-testid': isSettingsPresentation ? 'settings-sheet' : 'form-sheet',
    }"
    :error="formSurfaceError"
    :has-frame="formHasFrame"
    :has-settled="formHasSettled"
    :error-fallback-title="_t('Failed to load')"
    @retry="onFormSurfaceRetry"
    @cancel="onFormSurfaceCancel"
  >
    <!--
      Action Bar contract:
      [identity: title] [主 → 次 → ⋯] | [找] | [看]
      create/edit: platform Save/Cancel; Reset/New/Copy/Delete in ⋮;
        statusbar-buttons hidden; statusbar-status ribbon stays when present.
      display: platform Edit; domain flow → optional statusbar (#statusbar-buttons | #statusbar-status);
        low-frequency record actions may use #title-menu (shown in display only).
      settings: Save/Discard only (no CRUD / Reset overflow / statusbar).
    -->
    <template v-if="resolvedShowActions" #primary-actions>
      <!-- Settings chrome: Save/Discard; dirty gates enablement. -->
      <template v-if="isSettingsPresentation && resolvedShowActions">
        <ChoyAction
          type="button"
          data-testid="settings-save"
          :disabled="!settingsDirty"
          :busy="controlsLocked"
          @execute="onSettingsSaveGated"
        >
          <Check class="size-4" aria-hidden="true" />
          {{ settingsSaveLabel }}
        </ChoyAction>
        <ChoyAction
          type="button"
          variant="ghost"
          data-testid="settings-discard"
          :requires-connectivity="false"
          :disabled="!settingsDirty"
          :busy="controlsLocked"
          @execute="onSettingsDiscard"
        >
          <X class="size-4" aria-hidden="true" />
          {{ settingsDiscardLabel }}
        </ChoyAction>
      </template>
      <!-- Editing: Save/Cancel own the platform tray; domain tray is hidden. -->
      <template v-else-if="isEditing && resolvedShowActions">
        <ChoyAction type="button" :busy="controlsLocked" @execute="onSaveExecute">
          <Check class="size-4" aria-hidden="true" />
          {{ saveLabel }}
        </ChoyAction>
        <ChoyAction
          type="button"
          variant="ghost"
          :requires-connectivity="false"
          :busy="controlsLocked"
          @execute="handleCancel"
        >
          <X class="size-4" aria-hidden="true" />
          {{ _t('Cancel') }}
        </ChoyAction>
      </template>
      <!-- Display: platform Edit inherits primary soft-primary; domain CTAs use #statusbar-buttons. -->
      <template v-else-if="resolvedShowActions">
        <ChoyAction
          v-if="showPrimaryEdit"
          type="button"
          data-testid="form-primary-edit"
          :action-id="resolvedActionIds.edit"
          :can-action="canAction"
          @execute="handleEdit"
        >
          <Pencil class="size-4" aria-hidden="true" />
          {{ _t('Edit') }}
        </ChoyAction>
        <!-- Optional platform extras only — domain CTAs use #statusbar-buttons. -->
        <slot
          name="primary-actions"
          :form-data="exposedFormData"
          :record-id="effectiveRecordId"
          :view-mode="viewMode"
          :loading="loading"
        />
      </template>
    </template>

    <template
      v-if="
        showRefreshInOverflow ||
        showResetInOverflow ||
        showFormLifecycleInOverflow ||
        $slots['title-menu']
      "
      #title-menu
    >
      <!-- Lifecycle first; platform tools (Reset / Refresh) last — same as List IO then Refresh. -->
      <ChoyAction
        v-if="showOverflowNew"
        data-testid="form-overflow-new"
        :action-id="resolvedActionIds.create"
        :can-action="canAction"
        @execute="handleCreate"
      >
        <Plus class="size-4" aria-hidden="true" />
        {{ _t('New') }}
      </ChoyAction>
      <ChoyAction
        v-if="showOverflowCopy"
        data-testid="form-overflow-copy"
        :action-id="resolvedActionIds.copy"
        :can-action="canAction"
        @execute="handleCopy"
      >
        <Copy class="size-4" aria-hidden="true" />
        {{ _t('Copy') }}
      </ChoyAction>
      <ChoyAction
        v-if="showOverflowDelete"
        data-testid="form-overflow-delete"
        class="text-destructive focus:text-destructive"
        :action-id="resolvedActionIds.delete"
        :can-action="canAction"
        @execute="handleDelete"
      >
        <Trash2 class="size-4" aria-hidden="true" />
        {{ _t('Delete') }}
      </ChoyAction>
      <ChoyAction
        v-if="showOverflowRestore"
        data-testid="form-overflow-restore"
        :action-id="resolvedActionIds.restore"
        :can-action="canAction"
        @execute="handleRestore"
      >
        <Undo2 class="size-4" aria-hidden="true" />
        {{ _t('Restore') }}
      </ChoyAction>
      <!-- Domain extras sit after lifecycle and before Reset / Refresh. Display only. -->
      <DropdownMenuSeparator v-if="showFormTitleMenu() && showFormLifecycleInOverflow" />
      <slot
        v-if="showFormTitleMenu()"
        name="title-menu"
        :form-data="exposedFormData"
        :record-id="effectiveRecordId"
        :view-mode="viewMode"
        :loading="loading"
      />
      <!-- Match List: separator before platform tools (Reset / Refresh). -->
      <DropdownMenuSeparator
        v-if="
          (showResetInOverflow || showRefreshInOverflow) &&
          (showFormLifecycleInOverflow || showFormTitleMenu())
        "
      />
      <ChoyAction
        v-if="showResetInOverflow"
        data-testid="form-overflow-reset"
        :requires-connectivity="false"
        :disabled="controlsLocked"
        @execute="handleReset"
      >
        <RotateCcw class="size-4" aria-hidden="true" />
        {{ _t('Reset') }}
      </ChoyAction>
      <ChoyViewOverflowRefreshItem
        v-if="showRefreshInOverflow"
        test-id="form-overflow-refresh"
        @select="handleRefresh"
      />
    </template>

    <!-- Leading secondary (rare); stays beside platform via ViewBase. -->
    <template
      v-if="
        !isSettingsPresentation &&
        resolvedShowActions &&
        !isEditing &&
        !!slots['secondary-actions']
      "
      #secondary-actions
    >
      <slot
        name="secondary-actions"
        :form-data="exposedFormData"
        :record-id="effectiveRecordId"
        :view-mode="viewMode"
        :loading="loading"
      />
    </template>

    <!--
      Optional Form statusbar under Action Bar:
      statusbar = #statusbar-buttons | #statusbar-status.
      Buttons: display only (side-path workflow). Status ribbon: stays across
      display/edit/create when slotted (identity); Progress stays mounted for
      cancel/refresh beginDisplay browse selection.
      Slot omitted when editing with buttons only (no empty header-extra gap).
      Omitted when settings or both sides empty.
    -->
    <template
      v-if="!isSettingsPresentation && (hasStatusbarStatus() || (!isEditing && hasStatusbarButtons()))"
      #header-extra
    >
      <div
        data-anchor="choy.form.statusbar"
        data-testid="form-statusbar"
        class="flex min-h-control-sm min-w-0 w-full flex-nowrap items-center justify-between gap-3"
        role="region"
        :aria-label="_t('Status bar')"
      >
        <div
          v-if="!isEditing && hasStatusbarButtons()"
          data-anchor="choy.form.statusbar-buttons"
          data-testid="form-statusbar-buttons"
          class="flex min-w-0 flex-nowrap items-center gap-2 overflow-x-auto"
          role="toolbar"
          :aria-label="_t('Document actions')"
        >
          <ChoyActionTray zone="statusbar" embedded>
            <slot
              name="statusbar-buttons"
              :form-data="exposedFormData"
              :record-id="effectiveRecordId"
              :view-mode="viewMode"
              :loading="loading"
            />
          </ChoyActionTray>
        </div>
        <div
          v-if="hasStatusbarStatus()"
          data-anchor="choy.form.statusbar-status"
          data-testid="form-statusbar-status"
          class="ml-auto flex min-w-0 shrink-0 items-center justify-end overflow-x-auto"
        >
          <slot name="statusbar-status" />
        </div>
      </div>
    </template>

    <template #trailing>
      <template v-if="isSettingsPresentation && settingsViewSwitcherOptions.length > 1">
        <ChoyViewSwitcher
          :active="settingsActiveView"
          :options="settingsViewSwitcherOptions"
          :aria-label="_t('View switcher')"
          @select="onSettingsViewSelect"
        />
      </template>
      <ChoyFormPager
        v-if="!isSettingsPresentation && formRecordPager.visible.value"
        :current="formRecordPager.current.value"
        :total="formRecordPager.total.value"
        :can-prev="formRecordPager.canPrev.value"
        :can-next="formRecordPager.canNext.value"
        :busy="formRecordPager.busy.value || sessionUnreachable"
        @prev="formRecordPager.goPrev()"
        @next="formRecordPager.goNext()"
        @goto="formRecordPager.goTo($event)"
      />
      <slot name="trailing" />
    </template>

    <form
      ref="formRef"
      :autocomplete="autocomplete"
      :class="isSettingsPresentation ? 'choy-settings-view__sheet flex min-h-0 min-w-0 flex-1 flex-col gap-8' : undefined"
      :inert="(isSettingsPresentation ? overlayBusy : submitting) || undefined"
      @submit.self.prevent="isSettingsPresentation ? onSettingsSaveGated() : onNativeSubmitGated()"
    >
      <slot :form-data="exposedFormData" :view-mode="viewMode" :loading="loading" />
    </form>

    <!--
      Paper-outside collaboration (ChoyComments, future strips) uses #footer →
      view-footer. Keep fields / notebook / O2M in default only.
    -->
    <template v-if="slots.footer" #footer>
      <slot name="footer" />
    </template>
  </ChoyViewBase>
</template>

<style scoped>
/*
 * Settings rows often carry longer CJK labels than dense Form columns.
 * Keep the horizontal label ceiling at 12rem under settings presentation.
 */
.choy-settings-view__sheet {
  --choy-field-label-max: 12rem;
}
</style>

<script setup lang="ts" generic="T extends BaseModel">
// =============================
// Section 1: Imports
// =============================
import { ref, computed, provide, inject, watch, toRaw, onMounted, onBeforeUnmount, getCurrentInstance, useSlots, reactive } from 'vue';
import { useControlBusy } from '@/core/web/client/loadingRegistry';
import { FIELD_CLIENT_VALIDATORS_KEY } from '@/web/web/composables/fieldClientValidation';
import { FIELD_ERROR_SPACE_KEY } from '@/web/web/composables/fieldErrorSpace';
import { FORM_PANE_FORCE_MOUNT_KEY } from '@/web/web/composables/formPaneForceMount';
import type { ClientModel, BaseModel, Updateable, Insertable } from '@/core/rpc';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type { RouteLocationRaw } from 'vue-router';
import { useRoute, useRouter } from 'vue-router';
import {
  canShowAction,
  canShowDeclaredAction,
  type ActionIdMap,
} from '@/web/web/components/view/actionVisibility';
import {
  resolveViewActionIds,
  storeHasDeletedAtField,
} from '@/web/web/components/view/resolveViewActionIds';
import { isRecordSoftDeleted } from '@/web/web/query/utils/softDeleteScope';
import { resolvePageStore, useHostPageTitleInView, useRegisterPageActionTarget } from '@/web/web/composables/usePageContext';
import { useResolvedCreateTo } from '@/web/web/composables/useResolvedModelNav';
import {
  modelRouteKeyFromStore,
  type CreateToProp,
} from '@/web/web/navigation/modelRouteIndex';
import { getDraftField, setDraftField } from '@/web/web/composables/listRowEdit';
import { registerFieldPath, unregisterFieldPath } from '@/web/web/query/utils/registry/field';
import { normalizeFormTitleLabel, pickRowPageTitle } from '@/web/web/components/view/formTitleLabel';
import {
  clearOpenRecordPageTitle,
  peekOpenRecordPageTitle,
} from '@/web/web/navigation/prepareOpenRecordPage';
import { useBreadcrumbStore } from '@/web/web/stores/breadcrumbStore';

import { provideOnchange } from '@/web/web/composables/useOnchange';
import type { ViewMode } from '@/web/web/components/view/viewScopeKeys';
import { useProvideViewScope } from '@/web/web/components/view/viewScopeKeys';
import { createFormController } from '@/web/web/controllers/formController';
import { useCancelableEmit } from '@/web/web/composables/useCancelableEmit';
import { useOnchangeAggregation } from '@/web/web/composables/useOnchangeAggregation';
import { useFormViewLifecycle } from '@/web/web/composables/useFormViewLifecycle';
import { useFormRecordPager } from '@/web/web/composables/useFormRecordPager';
import { useFormViewSubmit } from '@/web/web/composables/useFormViewSubmit';
import { nextLocalToken } from '@/web/web/components/view/localToken';
import { createTranslate } from '@/web/web/i18n';
import { cn } from '@/web/web/lib/utils';
import type { UiModelStore } from '@/web/web/stores/uiModelStore';
import ChoyAction from '@/web/web/components/button/ChoyAction.vue';
import ChoyActionTray from '@/web/web/components/layout/ChoyActionTray.vue';
import { DropdownMenuSeparator } from '@/web/web/components/vendor/ui/dropdown-menu';
import ChoyViewBase from '@/web/web/components/view/ChoyViewBase.vue';
import { isConnectivityUnreachable } from '@/web/web/stores/connectivityStore';
import { runUnlessSessionUnreachable } from './formOfflineSaveGate';
import ChoyViewOverflowRefreshItem from '@/web/web/components/view/ChoyViewOverflowRefreshItem.vue';
import ChoyFormPager from '@/web/web/components/view/ChoyFormPager.vue';
import ChoyViewSwitcher, { type ChoyViewSwitcherOption } from '@/web/web/components/view/ChoyViewSwitcher.vue';
import { Plus, Pencil, Trash2, Check, X, Copy, RotateCcw, Undo2 } from 'lucide-vue-next';
import { useViewTitleOverflow } from '@/web/web/components/view/useViewTitleOverflow';
import type {
  FormSubmitHandler,
  FormChildSubmitApiRegistration,
  FormChildSubmitApiRegister,
} from '@/web/web/components/view/formViewTypes';

export type FormPresentation = 'record' | 'settings';

export type ChoyFormSettingsBag = {
  dirty?: boolean;
  contentLoading?: boolean;
  controlBusy?: boolean;
  pageTitle?: string;
  saveLabel?: string;
  discardLabel?: string;
  activeView?: string;
  viewSwitcherOptions?: ChoyViewSwitcherOption[];
};

defineOptions({ name: 'ChoyFormView' });

/**
 * Store-backed form engine. Requires :store or a page-provided store
 * (resolvePageStore). `presentation=settings` adds Settings chrome (Save/Discard,
 * ViewSwitcher) while reusing form-root / leave / BusyHost / control submit.
 */
const { _t, _lt } = createTranslate('web', { scope: 'web/components/view/FormView' });
const detailsTitle = _lt('Details');

const FORM_CHILD_SUBMIT_API_REGISTER_KEY = 'form-child-submit-api-register';
const FORM_EMBEDDED_CONTEXT_KEY = 'form-embedded-context';

// =============================
// Section 2: Router & basic utilities
// =============================
const router = useRouter();
const route = useRoute();

// =============================
// Section 3: Props & defaults
// =============================
const props = withDefaults(
  defineProps<{
    store?: ModelStore<T>;
    recordId?: string;
    initialValues?: Partial<T>;
    viewMode?: ViewMode;
    embedded?: boolean;
    showHeader?: boolean;
    showActions?: boolean;
    createTo?: CreateToProp;
    actionIds?: ActionIdMap;
    canAction?: (actionId: string | undefined) => boolean;
    showMessages?: boolean;
    onchangeSessionId?: string;
    onchangeDebounceMs?: number;
    onchangeImmediateFirst?: boolean;
    submitHandler?: FormSubmitHandler<T>;
    /**
     * Optional cancel override (after dirty confirm). Dialog / non-route embedded
     * hosts use this instead of create→router.back or edit→beginDisplay.
     */
    cancelHandler?: () => void | Promise<void>;
    resolveRecordIdFromRoute?: boolean;
    /** Opt out of page IO action-target registration (embedded views pass false). */
    registerActionTarget?: boolean;
    /** `settings` = Settings chrome on this Form engine (Save/Discard, no CRUD). */
    presentation?: FormPresentation;
    /**
     * Settings / wizard draft bag when fields bind via form-root without a UiModelStore.
     * Ignored for record presentation.
     */
    draft?: Record<string, unknown>;
    /**
     * Optional UiModelStore for settings form-root (curated keys as field names).
     * When set, takes precedence over `draft` for getField/setField.
     */
    localStore?: UiModelStore | null;
    /** Settings presentation chrome; prefer this bag over scattering flat props. */
    settings?: ChoyFormSettingsBag;
    /**
     * Explicit page chrome title (ActionBar + tip sync). Wins over settings.pageTitle
     * and titleProp when non-empty.
     */
    pageTitle?: string;
    /**
     * Root model field used as page chrome title (from the form draft).
     * Registered into Browse selection as a companion so it loads even when no
     * field widget binds the same prop.
     */
    titleProp?: Extract<keyof T, string>;
    /** Form-level autocomplete; default off. Individual controls may still override. */
    autocomplete?: string;
  }>(),
  {
    createTo: undefined,
    onchangeSessionId: undefined,
    onchangeDebounceMs: 150,
    onchangeImmediateFirst: false,
    submitHandler: undefined,
    cancelHandler: undefined,
    // Keep omitted as undefined (not false) so matching page-store views auto-register.
    registerActionTarget: undefined,
    presentation: 'record',
    localStore: null,
    pageTitle: undefined,
    titleProp: undefined,
    autocomplete: 'off',
  }
);

const store = resolvePageStore(props.store, 'ChoyFormView');

const rawPropKeys = new Set(Object.keys(((getCurrentInstance()?.vnode.props as Record<string, unknown> | null) || {}) as Record<string, unknown>));
const hasExplicitProp = (...keys: string[]) => keys.some(key => rawPropKeys.has(key));
const hasEmbeddedProp = hasExplicitProp('embedded');
const hasShowHeaderProp = hasExplicitProp('showHeader', 'show-header');
const hasShowActionsProp = hasExplicitProp('showActions', 'show-actions');
const hasShowMessagesProp = hasExplicitProp('showMessages', 'show-messages');
const hasResolveRecordIdFromRouteProp = hasExplicitProp('resolveRecordIdFromRoute', 'resolve-record-id-from-route');
const isSettingsPresentation = computed(() => props.presentation === 'settings');
const hasSettingsDirty = computed(
  () => props.settings != null && Object.prototype.hasOwnProperty.call(props.settings, 'dirty'),
);

// =============================
// Section 4: View layout notes
// =============================
// The shell fills the workspace. Sheet fields and #footer (e.g. Comments) share
// one page scroller under a fixed Action Bar.

// =============================
// Section 5: Slots declaration
// =============================
defineSlots<{
  /**
   * Optional platform extras after Edit (display). Prefer domain CTAs in #statusbar-buttons.
   * Hidden while create/edit (Save/Cancel own the primary tray).
   */
  'primary-actions'(props: {
    formData: Partial<ClientModel<T>>;
    recordId?: string;
    viewMode: ViewMode;
    loading: boolean;
  }): any;
  /**
   * Leading secondary (rare on Form). Stays in the left secondary tray via ViewBase.
   */
  'secondary-actions'(props: {
    formData: Partial<ClientModel<T>>;
    recordId?: string;
    viewMode: ViewMode;
    loading: boolean;
  }): any;
  /**
   * Domain workflow actions on the Form statusbar (left; display only).
   */
  'statusbar-buttons'(props: {
    formData: Partial<ClientModel<T>>;
    recordId?: string;
    viewMode: ViewMode;
    loading: boolean;
  }): any;
  /**
   * Status stage ribbon on the Form statusbar (right; stays in edit/create).
   */
  'statusbar-status'(): any;
  /** Trailing chrome (ViewSwitcher, pager companions, former button-box). */
  trailing(): any;
  /**
   * Extra items inside the title ⋮ menu after New/Copy/Delete/Restore.
   * Rendered in display only; create/edit keep platform Reset/Refresh.
   */
  'title-menu'(props: {
    formData: Partial<ClientModel<T>>;
    recordId?: string;
    viewMode: ViewMode;
    loading: boolean;
  }): any;
  /**
   * Paper-outside region (view-footer). Put ChoyComments and similar strips here,
   * not in default.
   */
  footer(): any;
  default(props: { formData: Partial<ClientModel<T>>; viewMode: ViewMode; loading: boolean }): any;
}>();

// =============================
// Section 6: Emits definition
// =============================
const emit = defineEmits<{
  (e: 'before-load', payload: { confirm: () => void; cancel: () => void }): void;
  (e: 'before-submit', payload: { mode: 'create' | 'edit'; data: Insertable<T> | Updateable<T>; confirm: () => void; cancel: () => void }): void;
  (e: 'before-delete', payload: { id: string; confirm: () => void; cancel: () => void }): void;
  (e: 'before-refresh', payload: { confirm: () => void; cancel: () => void }): void;
  (e: 'load-success', payload: { record: ClientModel<T> | null }): void;
  (e: 'create-success', payload: { record: ClientModel<T>; preventDefault: () => void }): void;
  (e: 'update-success', payload: { record: ClientModel<T> }): void;
  (e: 'delete-success', payload: { id: string; preventDefault: () => void }): void;
  (e: 'refresh-success', payload: { record: ClientModel<T> | null }): void;
  (e: 'mode-change', payload: { mode: ViewMode }): void;
  (e: 'change', payload: { formData: Partial<ClientModel<T>> }): void;
  (e: 'reset', payload: { formData: Partial<ClientModel<T>> }): void;
  (e: 'copy', payload: { formData: Partial<ClientModel<T>> }): void;
  (e: 'action-error', payload: { action: 'load' | 'create' | 'update' | 'delete' | 'refresh'; error: Error }): void;
  /** Settings presentation: Save clicked (host persists). */
  (e: 'save'): void;
  /** Settings presentation: Discard confirmed (host reloads baseline). */
  (e: 'discard'): void;
  /** Settings presentation: ViewSwitcher select after dirty confirm. */
  (e: 'view-select', value: string): void;
  /** Soft-fail overlay Cancel — embedded/dialog hosts typically close. */
  (e: 'surface-cancel'): void;
}>();

// =============================
// Section 7: Cancelable emit helper
// =============================
const { emitCancelable } = useCancelableEmit(emit as any);

// =============================
// Section 8: Controller & view context provisioning
// =============================
const formRef = ref<HTMLFormElement | null>(null);
const resolvedActionIds = computed(() =>
  resolveViewActionIds({
    actionIds: props.actionIds,
    modelQualifiedName: modelRouteKeyFromStore(store as { fullModelName?: string; modelName?: string }),
    hasDeletedAt: storeHasDeletedAtField(store as { metadata?: { fields?: Record<string, unknown> } }),
  })
);
// Mutating slots are opt-in (empty action id → hidden). Refresh stays ungated by default.
const canCreate = computed(() => canShowDeclaredAction(resolvedActionIds.value.create, props.canAction));
const canEdit = computed(() => canShowDeclaredAction(resolvedActionIds.value.edit, props.canAction));
const canDeleteByAcl = computed(() => canShowDeclaredAction(resolvedActionIds.value.delete, props.canAction));
const canCopy = computed(() => canShowDeclaredAction(resolvedActionIds.value.copy, props.canAction));
const canRefresh = computed(() => canShowAction(resolvedActionIds.value.refresh, props.canAction));
// Form controller.
const controller = createFormController(store as any);
const viewMode = computed<ViewMode>(() => {
  if (isSettingsPresentation.value) return 'edit';
  return controller.vm.mode as ViewMode;
});
const loading = computed<boolean>(() => !!controller.vm.loading);
/** Display-mode load failure for BusyHost; create/edit keep the draft frame (toast covers save errors). */
const formSurfaceError = computed(() =>
  viewMode.value === 'display' ? controller.vm.error ?? null : null,
);
const formHasFrame = computed(
  () => !!(controller.vm.draft || controller.vm.original),
);
const formHasSettled = computed(() => !!controller.vm.hasAppliedOnce);
useProvideViewScope({
  kind: computed(() => (isSettingsPresentation.value ? 'Settings' : 'Form')),
  mode: viewMode,
});

/** Mutable bag used when settings presentation passes a plain `draft` object. */
const settingsDraftBag = reactive<Record<string, unknown>>({});
watch(
  // Reference only: setField writes back into props.draft, so deep:true would loop.
  // Hosts that reload/reset baseline must replace the draft object (new reference),
  // not mutate the same object in place.
  () => props.draft,
  (next) => {
    if (!isSettingsPresentation.value) return;
    if (!next || typeof next !== 'object') return;
    for (const key of Object.keys(settingsDraftBag)) {
      if (!(key in next)) delete settingsDraftBag[key];
    }
    Object.assign(settingsDraftBag, next);
  },
  { immediate: true },
);

/**
 * Settings chrome / wizard localStore: form-root binds UiModelStore (or draft bag)
 * so curated fields share one write path. Record Form keeps controller.provideToChildren().
 */
if (isSettingsPresentation.value || props.localStore) {
  provide('form-root', {
    get mode() {
      return 'edit' as const;
    },
    get draft() {
      if (props.localStore) return props.localStore.getValues();
      if (props.draft && typeof props.draft === 'object') return settingsDraftBag;
      return controller.vm.draft;
    },
    getField(path: string) {
      if (props.localStore) return props.localStore.getField(path);
      if (props.draft && typeof props.draft === 'object') return getDraftField(settingsDraftBag, path);
      return controller.vm.draft ? (controller.vm.draft as any)[path] : undefined;
    },
    setField(path: string, value: unknown) {
      if (props.localStore) {
        props.localStore.setField(path, value);
        return;
      }
      if (props.draft && typeof props.draft === 'object') {
        setDraftField(settingsDraftBag, path, value);
        setDraftField(props.draft, path, value);
        return;
      }
      if (!controller.vm.draft) (controller.vm as any).draft = {};
      (controller.vm.draft as any)[path] = value;
    },
    onChange(_cb: (nextDraft: unknown) => void) {},
  });
} else {
  controller.provideToChildren();
}

const registerChildSubmitApi = inject<FormChildSubmitApiRegister | null>(FORM_CHILD_SUBMIT_API_REGISTER_KEY, null);
const embeddedFromHost = inject<boolean | null>(FORM_EMBEDDED_CONTEXT_KEY, null);
const childSubmitRegistrationToken = nextLocalToken('form-view');

const isEmbedded = computed<boolean>(() => {
  if (hasEmbeddedProp) return props.embedded === true;
  if (typeof embeddedFromHost === 'boolean') return embeddedFromHost;
  return false;
});
const resolvedShowHeader = computed<boolean>(() => (hasShowHeaderProp ? props.showHeader === true : !isEmbedded.value));
const resolvedShowActions = computed<boolean>(() => (hasShowActionsProp ? props.showActions === true : !isEmbedded.value));
const resolvedShowMessages = computed<boolean>(() => (hasShowMessagesProp ? props.showMessages === true : !isEmbedded.value));
const resolvedResolveRecordIdFromRoute = computed<boolean>(() =>
  hasResolveRecordIdFromRouteProp ? props.resolveRecordIdFromRoute === true : !isEmbedded.value
);
/**
 * Page Form: gap above the sheet matches sheet gutter (section-gap / gap-2).
 * Paper shell + in-paper pad come from ViewBase sheetSurface / sheetPad.
 * Embedded stays flat (no double-frame).
 */
const formViewBaseClass = computed(() =>
  !isEmbedded.value ? 'choy-form-view gap-2' : 'choy-form-view',
);
/**
 * Page Form scrolls sheet+footer as one column (ViewContainer body+footer).
 * Embedded keeps an inner body scroller (dialog / nested hosts).
 */
const formSheetHostClass = computed(() =>
  cn(
    isEmbedded.value
      ? 'min-h-0 flex-1 overflow-y-auto'
      : 'min-w-0 choy-form-view__sheet',
  ),
);
// Explicit createTo (incl. false) always wins. Embedded / settings / picker skip index fallback.
const resolvedCreateTo = useResolvedCreateTo(
  () => {
    if (props.createTo !== undefined && props.createTo !== null) return props.createTo;
    if (props.registerActionTarget === false) return false;
    if (isEmbedded.value || isSettingsPresentation.value) return false;
    return undefined;
  },
  () => modelRouteKeyFromStore(store as { fullModelName?: string; modelName?: string }),
);
const slots = useSlots();
const { pageTitle: hostedPageTitle, pageTitleId, pageTitleActionsIo } = useHostPageTitleInView(resolvedShowHeader);

/** Keep titleProp in Browse selection before beginDisplay (companion: not an export column). */
let registeredTitlePropKey = '';
let registeredTitlePropStoreId = '';
function syncTitlePropRegistration() {
  const nextKey = String(props.titleProp ?? '').trim();
  const nextStoreId = String((store as { storeId?: string } | undefined)?.storeId || '').trim();
  if (registeredTitlePropKey && registeredTitlePropStoreId) {
    if (registeredTitlePropKey === nextKey && registeredTitlePropStoreId === nextStoreId) return;
    unregisterFieldPath(registeredTitlePropStoreId, registeredTitlePropKey);
    registeredTitlePropKey = '';
    registeredTitlePropStoreId = '';
  }
  if (!nextKey || !nextStoreId) return;
  registerFieldPath(nextStoreId, nextKey, { companion: true });
  registeredTitlePropKey = nextKey;
  registeredTitlePropStoreId = nextStoreId;
}
syncTitlePropRegistration();
watch(
  () => [props.titleProp, (store as { storeId?: string } | undefined)?.storeId] as const,
  () => {
    syncTitlePropRegistration();
  }
);
onBeforeUnmount(() => {
  if (registeredTitlePropKey && registeredTitlePropStoreId) {
    unregisterFieldPath(registeredTitlePropStoreId, registeredTitlePropKey);
    registeredTitlePropKey = '';
    registeredTitlePropStoreId = '';
  }
});

const titleFromProp = computed(() => {
  const key = String(props.titleProp ?? '').trim();
  if (!key) return '';
  if (props.localStore) {
    return normalizeFormTitleLabel(props.localStore.getField(key));
  }
  if (isSettingsPresentation.value && props.draft && typeof props.draft === 'object') {
    return normalizeFormTitleLabel(getDraftField(settingsDraftBag, key));
  }
  const draft = controller.vm.draft as Record<string, unknown> | null | undefined;
  return normalizeFormTitleLabel(draft?.[key]);
});

const chromeRecordId = computed(() =>
  String(props.recordId ?? route.params?.id ?? route.params?.Id ?? '').trim()
);

/**
 * Record-sourced chrome title only (pageTitle / titleProp / draft / open-detail flash).
 * Excludes hosted route/menu fallback so tip sync does not overwrite a pending tip.
 */
const recordChromeTitle = computed(() => {
  const explicit = String(props.pageTitle || '').trim();
  if (explicit) return explicit;
  const override = String(props.settings?.pageTitle || '').trim();
  if (override) return override;
  const fromProp = titleFromProp.value;
  if (fromProp) return fromProp;
  const draft = controller.vm.draft as Record<string, unknown> | null | undefined;
  const picked = pickRowPageTitle(draft ?? undefined);
  if (picked) return picked;
  return peekOpenRecordPageTitle(chromeRecordId.value);
});

const chromeTitle = computed(() => {
  // Explicit overrides win over titleProp, including when the value equals the record id.
  const explicit = String(props.pageTitle || '').trim();
  if (explicit) return explicit;
  const settingsTitle = String(props.settings?.pageTitle || '').trim();
  if (settingsTitle) return settingsTitle;

  // Derived labels only (titleProp / draft / open-detail flash). Keep id-only values:
  // titleProp is an explicit chrome contract, and some models use the record id as DisplayName.
  const fromRecord = recordChromeTitle.value;
  if (fromRecord) return fromRecord;
  // titleProp means a record label is expected — avoid flashing route/menu title
  // on existing records. Create/new has no record id yet: keep hosted "New …".
  if (String(props.titleProp || '').trim()) {
    if (!chromeRecordId.value) return String(hostedPageTitle.value || '').trim();
    return '';
  }
  return String(hostedPageTitle.value || '').trim();
});

/**
 * Align tip with the resolved ActionBar title. immediate covers explicit pageTitle
 * before draft load; titleProp keeps tip blank until a real label arrives.
 * Only record/detail chrome (recordId or explicit pageTitle) may push a tip.
 */
watch(
  () =>
    ({
      title: chromeTitle.value,
      path: route.path,
      embedded: isEmbedded.value,
      settings: isSettingsPresentation.value,
      fromDraft: !!(titleFromProp.value || pickRowPageTitle(
        (controller.vm.draft as Record<string, unknown> | null | undefined) ?? undefined
      )),
      recordId: chromeRecordId.value,
      explicitTitle: !!(String(props.pageTitle || '').trim() || String(props.settings?.pageTitle || '').trim()),
      draftReady: !!(controller.vm.draft as Record<string, unknown> | null | undefined),
    }) as const,
  ({ title, path, embedded, settings, fromDraft, recordId, explicitTitle, draftReady }) => {
    if (embedded || settings) return;
    if (!recordId && !explicitTitle) return;
    const text = String(title || '').trim();
    if (text) {
      try {
        useBreadcrumbStore().ensureTipPageTitle(text, { path });
      } catch {
        // Pinia / breadcrumb store may be absent in isolated Form mounts.
      }
    }
    // Drop the open-detail flash once draft settled (with or without a usable label).
    if (recordId && (fromDraft || draftReady)) clearOpenRecordPageTitle(recordId);
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  const id = chromeRecordId.value;
  if (id) clearOpenRecordPageTitle(id);
});

// Guard the current submit channel from being captured by deeper nested FormView instances.
// Deeper nesting should re-provide its own registration entry from the nearest container.
provide<FormChildSubmitApiRegister>(FORM_CHILD_SUBMIT_API_REGISTER_KEY, (_registration: FormChildSubmitApiRegistration) => {});

// =============================
// Section 9: Onchange aggregation (field errors + messages)
// =============================
// Aggregate onchange field errors, candidate updates, and global messages.
const { lastOnchangeResult, fieldErrors, afterFlushHandler, reset: resetOnchangeAgg } = useOnchangeAggregation({ showMessages: resolvedShowMessages.value });

// =============================
// Section 10: Provide field errors / client validators
// =============================
provide('field-errors', fieldErrors);

// Client-side RuleItem validators registered by ChoyFieldBase.
const fieldClientValidators = new Map<string, () => Promise<string>>();
provide(FIELD_CLIENT_VALIDATORS_KEY, fieldClientValidators);
// Multi-column form + display/edit: absolute errors avoid row jump; fields may override.
provide(FIELD_ERROR_SPACE_KEY, 'overlay');
// Inactive tabs / collapsed panes stay mounted so field paths keep registering.
provide(FORM_PANE_FORCE_MOUNT_KEY, true);

// =============================
// Section 11: Onchange controller (session scoped)
// =============================
// Provide the session-scoped onchange controller.
const localSessionId = props.onchangeSessionId || nextLocalToken(`FormView:${props.recordId ?? 'new'}`);
const onchangeCtrl = provideOnchange(store, localSessionId, {
  debounceMs: props.onchangeDebounceMs,
  immediateFirst: props.onchangeImmediateFirst,
  // Same-component VIEW_SCOPE inject cannot see Form's own provide — pass mode explicitly.
  viewMode,
  // Inject root record access so the composable stays decoupled from store internals.
  getRoot: () => controller.vm.draft,
  onPatch: (value: any) => {
    const r = controller.vm.draft as any;
    if (r && typeof r === 'object' && value && typeof value === 'object') {
      Object.assign(r, value);
    }
  },
});

// =============================
// Section 12: Provide reactive data for child fields
// =============================
// Provide readonly onchange results to child field components.
provide('lastOnchangeResult', lastOnchangeResult);

// =============================
// Section 13: Computed exposed form data
// =============================
const exposedFormData = computed<Partial<ClientModel<T>>>(() => {
  if (props.localStore) {
    return props.localStore.getValues() as Partial<ClientModel<T>>;
  }
  if (isSettingsPresentation.value) {
    if (props.draft && typeof props.draft === 'object') {
      return settingsDraftBag as Partial<ClientModel<T>>;
    }
  }
  return (controller.vm.draft as any) || {};
});

const lifecycleDeps = {
  // Getters keep identity reactive when the host reuses the form without remounting.
  identity: {
    get recordId() {
      return props.recordId;
    },
    get viewMode() {
      return props.viewMode;
    },
    get initialValues() {
      return props.initialValues;
    },
    get onchangeSessionId() {
      return props.onchangeSessionId;
    },
  },
  route,
  router,
  controller,
  resolvedResolveRecordIdFromRoute,
  resolvedShowMessages,
  resolvedCreateTo,
  viewMode,
  exposedFormData,
  onchangeCtrl,
  resetOnchangeAgg,
  emitCancelable,
  emit: emit as (event: string, payload?: unknown) => void,
  _t,
  fieldsMetadata: () => (store as { metadata?: { fields?: Record<string, { isReadonly?: boolean }> } }).metadata?.fields,
};

const {
  effectiveRecordId,
  isFormDirty,
  confirmDiscardIfDirty,
  runWhileLeaving,
  handleEdit,
  handleCancel,
  handleReset,
  handleCreate,
  handleRefresh,
  handleCopy,
  handleDelete,
  handleRestore,
  watchFormIdentity,
} = useFormViewLifecycle({
  ...lifecycleDeps,
  formModel: () => modelRouteKeyFromStore(store as { fullModelName?: string; modelName?: string }) || undefined,
  allowEnterEdit: () => {
    const draft = exposedFormData.value as Record<string, unknown> | null;
    const original = controller.vm.original as Record<string, unknown> | null;
    return !isRecordSoftDeleted(draft) && !isRecordSoftDeleted(original);
  },
  get cancelHandler() {
    return props.cancelHandler;
  },
  externalDirty: () => (hasSettingsDirty.value ? props.settings?.dirty === true : undefined),
  leaveBlocked: () =>
    isSettingsPresentation.value && (props.settings?.controlBusy === true || submitting.value),
});

const formRecordPager = useFormRecordPager({
  model: () => modelRouteKeyFromStore(store as { fullModelName?: string; modelName?: string }) || undefined,
  recordId: () => effectiveRecordId.value,
  isCreate: () => viewMode.value === 'create',
  router,
  store: store as any,
  confirmDiscardIfDirty,
});

const { submitting, handleSubmit, onNativeSubmit } = useFormViewSubmit({
  controller,
  viewMode,
  loading,
  exposedFormData,
  fieldClientValidators,
  fieldErrors,
  resolvedShowMessages,
  get submitHandler() {
    return props.submitHandler;
  },
  onchangeCtrl,
  resetOnchangeAgg,
  emitCancelable,
  emit: emit as (event: string, payload?: unknown) => void,
  router,
  detailsTitle,
});

function onSaveExecute() {
  return runUnlessSessionUnreachable(() => handleSubmit());
}
function onNativeSubmitGated() {
  runUnlessSessionUnreachable(() => onNativeSubmit());
}
function onSettingsSaveGated() {
  return runUnlessSessionUnreachable(() => onSettingsSave());
}


/** Binary/Image fields use this to show Attachment state=uploading during Prepare/PUT/Finalize. */
provide('form-submitting', submitting);

const formBusyTarget = computed(() => `form:${String((store as any)?.storeId ?? (store as any)?.model ?? 'default')}`);
const formControlBusy = useControlBusy(formBusyTarget);
const settingsControlBusy = computed(
  () => props.settings?.controlBusy === true || submitting.value || formControlBusy.value.busy,
);
/** Surface load only — submit/delete/settings Save are control (no content spinner mask). */
const overlayBusy = computed<boolean>(() => {
  if (isSettingsPresentation.value) {
    return props.settings?.contentLoading === true;
  }
  return loading.value && !submitting.value && !formControlBusy.value.busy;
});
const formBusyMode = computed<'stale' | 'skeleton' | 'block'>(() => {
  // Prefer block (Loader2) for first paint; stale when a record frame already exists.
  if (isSettingsPresentation.value) return 'block';
  return controller.vm.draft || controller.vm.original ? 'stale' : 'block';
});
const controlsLocked = computed<boolean>(() => {
  if (isSettingsPresentation.value) return settingsControlBusy.value;
  return loading.value || submitting.value || formControlBusy.value.busy;
});
/** Pager host offline gate (D10); ActionButton gates Save/Edit itself. */
const sessionUnreachable = computed(() => isConnectivityUnreachable());
const saveLabel = computed(() => (submitting.value ? _t('Saving...') : _t('Save')));
// Explicit dirty=false stays false; omitted dirty falls back to controller draft dirty.
const settingsDirty = computed(() =>
  hasSettingsDirty.value ? props.settings?.dirty === true : isFormDirty(),
);
const settingsSaveLabel = computed(() => {
  if (props.settings?.saveLabel) return props.settings.saveLabel;
  return settingsControlBusy.value ? _t('Saving...') : _t('Save');
});
const settingsDiscardLabel = computed(() => props.settings?.discardLabel || _t('Discard'));
const settingsActiveView = computed(() => props.settings?.activeView || 'settings');
const settingsViewSwitcherOptions = computed(() => {
  const opts = props.settings?.viewSwitcherOptions || [];
  if (!controlsLocked.value) return opts;
  return opts.map((opt) => ({ ...opt, disabled: true }));
});

function onSettingsSave() {
  if (controlsLocked.value || !settingsDirty.value) return;
  emit('save');
}

async function onSettingsDiscard() {
  if (controlsLocked.value || !settingsDirty.value) return;
  // cancelHandler path (ChoySettingsView) emits discard itself — avoid a second emit.
  if (props.cancelHandler) {
    await handleCancel();
    return;
  }
  if (!(await confirmDiscardIfDirty())) return;
  emit('discard');
}

async function onSettingsViewSelect(value: string) {
  if (controlsLocked.value) return;
  // Same view: do not open leave-guard / 1s fallback for a no-op switch.
  if (value === settingsActiveView.value) return;
  if (!(await confirmDiscardIfDirty())) return;
  // Skip leave-guard while the host pushes the sibling view route.
  await runWhileLeaving(async () => {
    // No router: do not hold leaving for the 1s fallback with nothing to await.
    if (!router?.afterEach) {
      emit('view-select', value);
      return;
    }
    await new Promise<void>((resolve) => {
      let settled = false;
      let removeAfter: (() => void) | undefined;
      let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        if (settled) return;
        settled = true;
        removeAfter?.();
        if (fallbackTimer != null) clearTimeout(fallbackTimer);
        resolve();
      };
      // Attach before emit so a synchronous host navigation still settles leaving.
      // Ignore failed navigations so an abort does not clear leaving early.
      // Listener errors are handled by Vue (not rethrown here); the 1s fallback
      // still clears afterEach/timer if no navigation commits.
      removeAfter = router.afterEach((_to, _from, failure) => {
        if (failure) return;
        finish();
      });
      fallbackTimer = setTimeout(finish, 1000);
      emit('view-select', value);
    });
  });
}

const isEditing = computed(() => viewMode.value === 'edit' || viewMode.value === 'create');

/**
 * Slot presence is read during render (not via computed) so production builds
 * re-evaluate when a parent adds/removes conditional named slots.
 */
function hasStatusbarButtons(): boolean {
  return !!slots['statusbar-buttons'];
}
function hasStatusbarStatus(): boolean {
  return !!slots['statusbar-status'];
}
function showFormTitleMenu(): boolean {
  return !!slots['title-menu'] && !isEditing.value;
}

/** Reset lives in ⋮ during create/edit so the left bar stays [Save][Cancel][title][⋮]. */
const showResetInOverflow = computed(
  () =>
    !isSettingsPresentation.value &&
    resolvedShowActions.value &&
    resolvedShowHeader.value &&
    isEditing.value,
);
const showOverflowNew = computed(
  () =>
    !isSettingsPresentation.value &&
    resolvedShowActions.value &&
    viewMode.value === 'display' &&
    !!resolvedCreateTo.value &&
    canCreate.value,
);
const showOverflowCopy = computed(
  () =>
    !isSettingsPresentation.value &&
    resolvedShowActions.value &&
    viewMode.value === 'display' &&
    !!effectiveRecordId.value &&
    canCopy.value,
);
/** Soft-deleted Form records are read-only until Restore (hide Edit/Delete). */
const formRecordSoftDeleted = computed(() => {
  const draft = exposedFormData.value as Record<string, unknown> | null;
  const original = controller.vm.original as Record<string, unknown> | null;
  return isRecordSoftDeleted(draft) || isRecordSoftDeleted(original);
});
const showPrimaryEdit = computed(
  () =>
    viewMode.value === 'display' &&
    !!effectiveRecordId.value &&
    canEdit.value &&
    !formRecordSoftDeleted.value,
);
const canDelete = computed(() => canDeleteByAcl.value && !formRecordSoftDeleted.value);
const canRestoreByAcl = computed(() =>
  canShowDeclaredAction(resolvedActionIds.value.restore, props.canAction)
);
const canRestore = computed(() => canRestoreByAcl.value && formRecordSoftDeleted.value);
const showOverflowDelete = computed(
  () =>
    !isSettingsPresentation.value &&
    resolvedShowActions.value &&
    viewMode.value === 'display' &&
    !!effectiveRecordId.value &&
    canDelete.value,
);
const showOverflowRestore = computed(
  () =>
    !isSettingsPresentation.value &&
    resolvedShowActions.value &&
    viewMode.value === 'display' &&
    !!effectiveRecordId.value &&
    canRestore.value,
);
const showFormLifecycleInOverflow = computed(
  () =>
    showOverflowNew.value ||
    showOverflowCopy.value ||
    showOverflowDelete.value ||
    showOverflowRestore.value,
);
const { showRefreshInOverflow, showTitleOverflow } = useViewTitleOverflow({
  pageTitleActionsIo,
  showRefresh: () =>
    !isSettingsPresentation.value &&
    resolvedShowActions.value &&
    resolvedShowHeader.value &&
    canRefresh.value &&
    viewMode.value === 'display' &&
    !!effectiveRecordId.value,
  showReset: showResetInOverflow,
  hasOverflowSlot: () => !!slots['title-menu'] || showFormLifecycleInOverflow.value,
  enabled: () => !isSettingsPresentation.value,
});

useRegisterPageActionTarget({
  store,
  enabled: () => (isEmbedded.value ? false : props.registerActionTarget),
  target: {
    get selectedItems() {
      const id = effectiveRecordId.value || (controller.vm.original as { Id?: string } | null)?.Id;
      return id ? [{ Id: String(id) }] : [];
    },
    refresh: () => handleRefresh(),
  },
});

watch(exposedFormData, v => emit('change', { formData: toRaw(v) as any }), { deep: true, flush: 'post' });

watchFormIdentity();

onMounted(() => {
  onchangeCtrl.registerAfterFlush(afterFlushHandler);
  registerChildSubmitApi?.({
    token: childSubmitRegistrationToken,
    api: {
      submit: handleSubmit as () => Promise<unknown>,
      getFormData: () => toRaw(exposedFormData.value) as any,
      isDirty: isFormDirty,
    },
  });
});
onBeforeUnmount(() => {
  onchangeCtrl.unregisterAfterFlush(afterFlushHandler);
  registerChildSubmitApi?.({
    token: childSubmitRegistrationToken,
    api: null,
  });
});

/**
 * Runs every mounted field's client rules (revealing their messages) without submitting.
 * Resolves false when any rule fails or a server field error is still shown.
 */
async function validate(): Promise<boolean> {
  let ok = fieldErrors.value.size === 0;
  for (const run of fieldClientValidators.values()) {
    if (await run()) ok = false;
  }
  return ok;
}

/** Reload display draft from the server without the overflow-refresh success toast. */
async function reloadDisplay(): Promise<void> {
  const id = effectiveRecordId.value;
  if (!id) return;
  // Do not replace an in-progress edit/create draft (e.g. Activate completed while editing).
  if (viewMode.value === 'edit' || viewMode.value === 'create') return;
  await controller.beginDisplay(id);
}

async function onFormSurfaceRetry(): Promise<void> {
  const id = effectiveRecordId.value;
  if (!id || viewMode.value === 'create') return;
  // Soft-stale Retry after a failed save must not wipe the draft silently.
  if (!(await confirmDiscardIfDirty())) return;
  try {
    await controller.beginDisplay(id);
  } catch {
    // beginDisplay sets vm.error; Host keeps surface failure UI.
  }
  // Only re-enter edit when reload failed (successful beginDisplay already owns mode/draft).
  if (
    (props.viewMode as any) === 'edit' &&
    controller.vm.error != null &&
    controller.vm.original &&
    !formRecordSoftDeleted.value
  ) {
    controller.beginEdit();
  }
}

function onFormSurfaceCancel(): void {
  // Keep draft/original; clear the failure overlay.
  controller.vm.error = null;
  if (isEmbedded.value) {
    emit('surface-cancel');
  }
}

defineExpose({
  submit: handleSubmit,
  validate,
  /** Runs dirty confirmation, then cancelHandler / route back / display reload. */
  cancel: handleCancel,
  refresh: handleRefresh,
  /** Silent beginDisplay — for post-action sheet sync (e.g. Activate). */
  reloadDisplay,
  /** Reload display after a host-owned write that skipped defaultSubmit. */
  syncAfterExternalSave: async (id?: string, saved?: Record<string, unknown> | null) => {
    const recordId = String(id || effectiveRecordId.value || saved?.Id || '').trim();
    if (saved && typeof saved === 'object') {
      const cloned = JSON.parse(JSON.stringify(saved));
      controller.vm.original = cloned;
      controller.vm.draft = JSON.parse(JSON.stringify(saved));
    }
    const creating = viewMode.value === 'create';
    if (creating) {
      (controller.vm as { mode: string }).mode = 'display';
    }
    if (!recordId) return;
    if (!creating) {
      await controller.beginDisplay(recordId);
    }
  },
  /** BusyHost surface Retry — display-mode reload after optional dirty discard. */
  retrySurface: onFormSurfaceRetry,
  /** BusyHost soft-fail Cancel — clears error; embedded also emits surface-cancel. */
  cancelSurface: onFormSurfaceCancel,
  reset: handleReset,
  copy: handleCopy,
  getFormData: () => toRaw(exposedFormData.value) as any,
  /** Whether the draft differs from the create/edit baseline. */
  isDirty: isFormDirty,
  /** Effective record id (prop, else route peek). */
  getRecordId: () => effectiveRecordId.value,
  getViewMode: () => viewMode.value,
  isLoading: () => loading.value,
});
</script>

