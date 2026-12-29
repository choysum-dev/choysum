<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyViewBase
    class="choy-list-view gap-2"
    chrome-anchor="choy.list.view-chrome"
    :show-header="showHeader"
    :show-actions="showActions || editable"
    :page-title="pageTitle"
    :page-title-id="pageTitleId"
    page-title-class="choy-list-view__page-title"
    :page-title-actions-io="pageTitleActionsIo"
    :show-title-overflow="showTitleOverflow"
    :store="store"
    :busy="listBusy"
    :mode="listBusyMode"
    :sheet-surface="true"
    sheet-pad="board"
    busy-host-class="flex min-h-0 min-w-0 flex-1 flex-col"
    :error="controller.vm.error"
    :has-frame="listHasFrame"
    :has-settled="!!controller.vm.hasAppliedOnce"
    :error-fallback-title="_t('Failed to load list')"
    @retry="onSurfaceRetry"
    @cancel="onSurfaceCancel"
  >
    <template v-if="showActions || editable" #primary-actions>
      <!-- Keep Save/Discard outside the overridable slot so custom toolbars cannot hide them. -->
      <ChoyAction
        v-if="editable && isEditing"
        type="button"
        :busy="inlineSaving"
        @execute="handleInlineSave"
      >
        <Check class="size-4" aria-hidden="true" />
        {{ _t('Save') }}
      </ChoyAction>

      <ChoyAction
        v-if="editable && isEditing"
        type="button"
        variant="ghost"
        :requires-connectivity="false"
        @execute="handleInlineDiscard"
      >
        <X class="size-4" aria-hidden="true" />
        {{ _t('Discard') }}
      </ChoyAction>

      <!-- Selection toolbar owns the actions cluster; Search hides while selected unless keepChromeOnSelection. -->
      <div
        v-if="showActions && hasSelection"
        data-anchor="choy.list.selection-bar"
        data-testid="list-selection-actions"
        class="flex min-w-0 flex-nowrap items-center gap-2 overflow-x-auto"
        role="toolbar"
        :aria-label="_t('Selection actions')"
      >
        <div class="flex min-w-0 items-center gap-1">
          <span class="truncate text-sm text-muted-foreground tabular-nums">
            {{ _t('%s selected', selectedItems.length) }}
          </span>
          <ChoyButton
            type="button"
            variant="ghost"
            size="icon"
            class="size-control shrink-0 text-muted-foreground"
            :aria-label="_t('Clear selection')"
            @click="clearSelection"
          >
            <X class="size-4" aria-hidden="true" />
          </ChoyButton>
        </div>

        <!-- Embedded tray: zone=selection → ghost; Delete keeps soft-destructive. -->
        <ChoyActionTray zone="selection" embedded>
          <ChoyAction
            v-if="deleteAction && canDelete"
            variant="soft-destructive"
            :busy="deleteLoading"
            :action-id="resolvedActionIds.delete"
            :can-action="canAction"
            @execute="handleDelete"
          >
            <Trash2 class="size-4" aria-hidden="true" />
            {{ _t('Delete') }}
          </ChoyAction>

          <ChoyAction
            v-if="canRestore"
            :busy="restoreLoading"
            :action-id="resolvedActionIds.restore"
            :can-action="canAction"
            data-testid="list-selection-restore"
            @execute="handleRestore"
          >
            <Undo2 class="size-4" aria-hidden="true" />
            {{ _t('Restore') }}
          </ChoyAction>

          <!-- Platform Delete/Restore | domain bulk (Mark Open / …). -->
          <Separator
            v-if="(deleteAction && canDelete || canRestore) && hasSelectionActionsSlot()"
            orientation="vertical"
            class="mx-0 !h-4 w-px shrink-0"
            data-testid="list-selection-actions-sep"
          />

          <slot
            name="selection-actions"
            :selected-items="selectedItems"
            :clear="clearSelection"
          />
        </ChoyActionTray>
      </div>

      <slot
        v-if="showActions && (!hasSelection || keepChromeOnSelection)"
        name="primary-actions"
        :selected-items="selectedItems"
        :is-editing="isEditing"
        :inline-saving="inlineSaving"
        :save="handleInlineSave"
        :discard="handleInlineDiscard"
      >
        <ChoyAction
          v-if="resolvedCreateTo && canCreate"
          type="button"
          :action-id="resolvedActionIds.create"
          :can-action="canAction"
          @execute="handleCreate"
        >
          <Plus class="size-4" aria-hidden="true" />
          {{ _t('New') }}
        </ChoyAction>
      </slot>
    </template>

    <template v-if="showRefreshInOverflow || !!slots['title-menu']" #title-menu>
      <ChoyViewOverflowRefreshItem
        v-if="showRefreshInOverflow"
        test-id="list-overflow-refresh"
        @select="handleRefresh"
      />
      <slot name="title-menu" :selected-items="selectedItems" />
    </template>

    <!-- Leading secondary (e.g. Load Demo); hide while selection owns the actions cluster. -->
    <template v-if="showActions && (!hasSelection || keepChromeOnSelection) && !!slots['secondary-actions']" #secondary-actions>
      <slot name="secondary-actions" :selected-items="selectedItems" />
    </template>

    <!-- Find zone: hide Search while selection owns the actions cluster unless keepChromeOnSelection. -->
    <template v-if="!hasSelection || keepChromeOnSelection" #center>
      <ChoySearchFit v-if="resolvedSearchView">
        <component :is="resolvedSearchView" class="min-w-0 w-full" :store="store" @query-update="onSearch" />
      </ChoySearchFit>
    </template>

    <template v-if="slots.nav" #nav>
      <slot name="nav" />
    </template>

    <template #trailing>
      <div v-if="showPaginate && canMountPagination">
        <ChoyPagination
          class="gap-2"
          :total="listPaginationEffective.total"
          :disabled="sessionUnreachable"
          v-model:page="listPageModel"
          v-model:page-size="listPageSizeModel"
        />
      </div>
      <Separator
        v-if="hasTrailingSlot() && showPaginate && canMountPagination"
        orientation="vertical"
        class="mx-0 !h-4 w-px shrink-0 max-md:hidden"
      />
      <div v-if="hasTrailingSlot()" class="flex items-center gap-1">
        <slot name="trailing" />
      </div>
    </template>

    <div
      ref="tableWrapRef"
      data-anchor="choy.list.table"
      class="choy-list-view__table flex min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden [&_.choy-field-base]:mb-0 [&_.choy-data-table]:h-full [&_.choy-data-table]:rounded-none [&_.choy-data-table]:border-0"
      :style="listTableWrapStyle"
    >
      <!-- form-root + edit view-mode only under the table so header search cannot touch the row draft -->
      <ListInlineEditScope
        class="flex min-h-0 flex-1 flex-col"
        :form-root="inlineFormRoot"
        :view-mode="inlineTableViewMode"
      >
        <ChoyTableHost
          class="min-h-0 flex-1"
          :data="tableItems"
          :row-key="computedRowKey"
          :row-height="effectiveRowHeight"
          :header-height="headerHeight"
          :table-height="pixelTableHeight"
          :selection-api="selection"
          :base-index="baseIndex"
          :store="store"
          :order-by="tableOrderBy"
          :enable-column-resize="true"
          :column-width-bucket="listColumnWidthBucket"
          :prefs-user-id="listPrefsUserId"
          @selection-change="onSelectionChange"
          @row-click="onRowClick"
          @sort-change="onTableSortChange"
        >
          <ChoyTableColumn v-if="showHandleColumn" type="handle" col-key="__handle__" :vColumnProps="{ width: 36, align: 'center' }" />
          <!-- Automatically inject the leading group column in grouped mode -->
          <ChoyTableColumn v-if="isGroupMode" col-key="__group_label" :sortable="false">
            <template #default="{ row }">
              <div v-if="row?.kind === 'group'" class="inline-flex min-w-0 items-center gap-1.5" :style="{ paddingInlineStart: `${row.depth * 16}px` }">
                <button
                  type="button"
                  class="inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
                  :aria-expanded="isExpanded(row.key)"
                  :aria-label="_t('Toggle group %s', String(row.label ?? ''))"
                  @click.stop="onToggleGroup(row.key)"
                >
                  <ChevronDown
                    v-if="isExpanded(row.key)"
                    class="size-3.5 transition-transform duration-100"
                    aria-hidden="true"
                  />
                  <ChevronRight
                    v-else
                    class="size-3.5 transition-transform duration-100 rtl:rotate-180"
                    aria-hidden="true"
                  />
                </button>
                <span class="max-w-full truncate font-medium text-foreground">{{ row.label }}</span>
                <span class="text-muted-foreground">({{ row.count ?? 0 }})</span>
              </div>
              <div v-else-if="row?.kind === 'more'" class="w-full cursor-pointer py-1.5 text-center text-foreground">{{ _t('Click to load more (%s remaining)', Math.max(0, Number(row.remain ?? 0))) }}</div>
              <span v-else></span>
            </template>
          </ChoyTableColumn>
          <slot />
          <template #empty>
            <!-- Gate empty until first apply settles so first paint is not「暂无数据」+ loading. -->
            <template v-if="showListEmpty">
              <slot name="empty">
                <ChoyEmpty class="w-full !gap-3 !p-4 md:!p-6" :description="_t('No data')">
                  <!-- Toolbar New covers the usual chrome; keep empty-state New only when header is hidden. -->
                  <template v-if="!showHeader && showActions && resolvedCreateTo && canCreate" #actions>
                    <ChoyAction
                      type="button"
                      size="default"
                      variant="soft-primary"
                      :action-id="resolvedActionIds.create"
                      :can-action="canAction"
                      @execute="handleCreate"
                    >
                      <Plus class="size-4" aria-hidden="true" />
                      {{ _t('New') }}
                    </ChoyAction>
                  </template>
                </ChoyEmpty>
              </slot>
            </template>
          </template>
        </ChoyTableHost>
      </ListInlineEditScope>
    </div>
  </ChoyViewBase>
</template>

<script setup lang="ts" generic="T extends BaseModel">
import type { ConditionGroup, QueryUpdatePayload } from '@/web/web/query/types';
import { ChoyMessage } from '../../composables/useChoyMessage';
import {
  computed,
  getCurrentInstance,
  onMounted,
  onBeforeUnmount,
  provide,
  ref,
  nextTick,
  watch,
  markRaw,
  toRaw,
  useSlots,
} from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { ClientModel, BaseModel, QueryCondition, OrderBy } from '@/core/rpc';
import type { ModelStore } from '@/web/web/stores/modelStore';
import ChoyTableHost from '@/web/web/components/internal/ChoyTableHost.vue';
import ChoyPagination from './ChoyPagination.vue';
import ChoyEmpty from '../layout/ChoyEmpty.vue';
import {
  canMountListPagination,
  listPageSizeToPaginateState,
  listPageToPaginateState,
  resolveListPaginationEffective,
  sameListPaginateState,
} from './listPaginationAdapter';
import ChoyTableColumn from '@/web/web/components/table/ChoyTableColumn.vue';
import { LIST_SHOW_SELECTION_COLUMN_KEY, useTableSelection } from '@/web/web/composables/useTable';
import { CHOY_LIST_HEADER_HEIGHT, CHOY_LIST_ROW_HEIGHT } from '@/web/web/composables/listDensity';
// Search view type: must accept store and emit query-update
import type { Component } from 'vue';
import type { SearchViewComponent } from '@/web/web/query/types';
import type { Ref } from 'vue';
import type { ViewMode } from '@/web/web/components/view/viewScopeKeys';
import { useProvideViewScope } from '@/web/web/components/view/viewScopeKeys';
import { useListInlineEdit } from '@/web/web/composables/useListInlineEdit';
import { hasHandleField, isListRecordRow, listRecordId, unwrapListRecord } from '@/web/web/composables/listRowEdit';
import { LIST_HANDLE_API_KEY, useListHandleReorder } from '@/web/web/composables/useListHandleReorder';
import {
  buildHandleReorderWrites,
  persistHandleReorder,
  shouldDiscardInvisibleEdit,
  syncFlatRowsFromVisibleItems
} from '@/web/web/composables/listViewHandlePersist';
import ListInlineEditScope from '@/web/web/components/view/ListInlineEditScope.vue';
// Controller: unified loading with grouping-first handling
import { createListController } from '@/web/web/controllers/listController';
import type { OrderByState, PaginationState } from '@/web/web/query/state';
import {
  isHandleReorderSortAllowed,
  resolveTableOrderBy,
  syncControlledOrderByToQueryState,
  writeQueryStateOrderBy,
} from '@/web/web/query/orderBy';
import { useCancelableEmit } from '@/web/web/composables/useCancelableEmit';
import { useAdaptiveHeight } from '@/web/web/composables/useAdaptiveHeight';
import ChoyViewBase from '@/web/web/components/view/ChoyViewBase.vue';
import ChoySearchFit from '@/web/web/components/view/ChoySearchFit.vue';
import { useListViewActions } from '@/web/web/composables/useListViewActions';
import { useVirtualizationAdapter } from '@/web/web/composables/virtualizationAdapter';
import { awaitFieldSelection } from '@/web/web/query/utils/registry/fieldReady';
import ChoySearchView from '@/web/web/components/view/ChoySearchView.vue';
import { shouldDeferToSearchFirstFrame } from '@/web/web/components/view/viewFirstFrame';
import {
  reconcileListSelection,
  reconcileListSelectionKeys,
} from '@/web/web/components/view/listSelectionReconcile';
import { useSearchFirstFrameHost } from '@/web/web/components/view/search/searchFirstFrame';
import {
  canShowAction,
  canShowDeclaredAction,
  type ActionIdMap,
} from '@/web/web/components/view/actionVisibility';
import {
  resolveViewActionIds,
  storeHasDeletedAtField,
} from '@/web/web/components/view/resolveViewActionIds';
import { resolveListSoftDeleteActionFlags } from '@/web/web/components/view/listSoftDeleteActionFlags';
import { selectionIncludesSoftDeleted } from '@/web/web/query/utils/softDeleteScope';
import { createTranslate } from '@/web/web/i18n';
import { FIELD_ERROR_SPACE_KEY } from '@/web/web/composables/fieldErrorSpace';
import type { SelectionExpose, RowEventPayload, RowEventHandlerParams } from '@/web/web/components/view/listViewTypes';
import {
  resolvePageStore,
  useHostPageTitleInView,
  useRegisterPageActionTarget,
} from '@/web/web/composables/usePageContext';
import { useResolvedCreateTo, resolveDetailToForRow } from '@/web/web/composables/useResolvedModelNav';
import { canOpenDetailRow } from '@/web/web/navigation/detailPath';
import {
  modelRouteKeyFromStore,
  type CreateToProp,
  type DetailToProp,
} from '@/web/web/navigation/modelRouteIndex';
import { openRecordFromCollection } from '@/web/web/navigation/openRecordFromCollection';
import { prepareOpenRecordPage } from '@/web/web/navigation/prepareOpenRecordPage';
import { snapshotFromListStore } from '@/web/web/navigation/snapshotFromListStore';
import {
  resolveEffectiveForcedCondition,
  syncStoreForcedCondition,
  vnodeHasExplicitForcedConditionProp,
} from '@/web/web/composables/useRouteForcedCondition';
import { useRecordSetStore } from '@/web/web/stores/recordSetStore';
import ChoyButton from '@/web/web/components/button/ChoyButton.vue';
import ChoyAction from '@/web/web/components/button/ChoyAction.vue';
import ChoyActionTray from '@/web/web/components/layout/ChoyActionTray.vue';
import { isConnectivityUnreachable } from '@/web/web/stores/connectivityStore';
import { Separator } from '@/web/web/components/vendor/ui/separator';
import { Check, ChevronDown, ChevronRight, Plus, Trash2, Undo2, X } from 'lucide-vue-next';
import ChoyViewOverflowRefreshItem from '@/web/web/components/view/ChoyViewOverflowRefreshItem.vue';
import { useAuthStore } from '@/auth/web/stores/auth';
import {
  resolveListColumnPrefsUserId,
  type ListColumnWidthBucket,
} from '@/web/web/composables/listColumnWidthPrefs';
import { useViewTitleOverflow } from '@/web/web/components/view/useViewTitleOverflow';
import { useCollectionBusyMode } from '@/web/web/components/view/useCollectionBusyMode';
import { useControllerSoftFailSurface } from '@/web/web/components/view/useControllerSoftFailSurface';
import { useDetailPathRecordSetHygiene } from '@/web/web/components/view/useDetailPathRecordSetHygiene';
import { useDetailPathCollectionSoftRefresh } from '@/web/web/components/view/useDetailPathCollectionSoftRefresh';

defineOptions({ name: 'ChoyListView', inheritAttrs: false });

/**
 * Store-only list engine. Requires :store or a page-provided store
 * (resolvePageStore); there is no chrome-only dual-mode path.
 */
const { _t } = createTranslate('web', { scope: 'web/components/view/ListView' });

const props = withDefaults(
  defineProps<{
    store?: ModelStore<T>;
    keywordFields?: string[];
    showHeader?: boolean;
    showActions?: boolean;
    /* Render search only when a searchView component is provided */
    rowHeight?: number;
    headerHeight?: number;
    viewportGap?: number;
    /** false=off; omit=model-route index; string/route=override. */
    createTo?: CreateToProp;
    showRefresh?: boolean;
    deleteAction?: boolean;
    actionIds?: ActionIdMap;
    canAction?: (actionId: string | undefined) => boolean;
    selectionMode?: 'multiple' | 'single';
    clickToSelect?: boolean;
    /**
     * When false, do not host the page title / IO menu in the list chrome
     * (Search more dialogs still show search + pager).
     */
    hostPageTitle?: boolean;
    /** When false, skip registering type="selection" columns (click-to-select pickers). */
    showSelectionColumn?: boolean;
    /**
     * Keep Search, New, and secondary actions visible while rows are selected.
     * Default false: selection owns the actions cluster.
     */
    keepChromeOnSelection?: boolean;
    heightMode?: 'auto' | 'viewport' | 'container';
    containerSelector?: string;

    orderBy?: OrderBy<T> | Array<OrderBy<T>>;

    /* Collection search is host-wired via searchView (ChoySearchView); List does not dual-mount search. */
    searchView?: SearchViewComponent<T> | typeof ChoySearchView;

    /* Added: control Pagination visibility on the right side of the header */
    showPaginate?: boolean;

    /* Controlled forced condition: always AND with user search conditions, or act as the only condition; dynamic changes trigger re-apply */
    forcedCondition?: QueryCondition<T> | QueryCondition<T>[];

    /**
     * When set, List Search/Count And the source field's meta `condition`
     * (same option as NameSearch `relationConditionSource`).
     */
    relationConditionSource?: { model: string; field: string };

    /** Opt-in S2 row inline edit (click record row → draft → Save/Discard). */
    editable?: boolean;
    /** Sequence / order field for handle drag reorder; default Sequence. */
    handleField?: string;
    /** Show handle column when editable and metadata has handleField. */
    showHandle?: boolean;
    /** Opt out of page IO action-target registration (embedded lists). */
    registerActionTarget?: boolean;

    /**
     * When set, row open seeds the Form record pager and navigates.
     * String templates use `:id` / `{id}`; a factory may return a path or named route.
     */
    /** false=off; omit=model-route index; template/factory=override. */
    detailTo?: DetailToProp;
    /** Gate detailTo navigation (Partner-style ACL). Default true. */
    canOpenDetail?: boolean | ((row: Record<string, unknown>) => boolean);
  }>(),
  {
    showHeader: true,
    showActions: true,
    /* Removed: showHeaderRight: true, */
    rowHeight: CHOY_LIST_ROW_HEIGHT,
    headerHeight: CHOY_LIST_HEADER_HEIGHT,
    // Shell path uses footer.top; this only applies outside AppShell.
    viewportGap: 12,
    showRefresh: true,
    deleteAction: true,
    selectionMode: 'multiple',
    clickToSelect: false,
    hostPageTitle: true,
    showSelectionColumn: true,
    keepChromeOnSelection: false,
    heightMode: 'auto',
    containerSelector: '',
    orderBy: undefined,

    /* Added defaults */
    showPaginate: true,

    forcedCondition: undefined,
    relationConditionSource: undefined,
    editable: false,
    handleField: 'Sequence',
    showHandle: true,
    // Keep omitted as undefined (not false) so matching page-store views auto-register.
    registerActionTarget: undefined,
    // Vue Boolean cast would otherwise set an omitted createTo / detailTo to false.
    createTo: undefined,
    detailTo: undefined,
    // Vue Boolean cast would otherwise default a missing canOpenDetail to false and
    // silently block detailTo navigation.
    canOpenDetail: true,
  }
);

const store = resolvePageStore(props.store, 'ListView');
// Chrome / standalone unit mounts may omit vue-router; keep setup resilient.
let router: ReturnType<typeof useRouter> | null = null;
let route: ReturnType<typeof useRoute> | null = null;
try {
  router = useRouter();
  route = useRoute();
} catch {
  router = null;
  route = null;
}

/** Explicit forcedCondition prop wins; otherwise adopt platform route.query.condition. */
const hasExplicitForcedConditionProp = vnodeHasExplicitForcedConditionProp(
  (getCurrentInstance()?.vnode.props as Record<string, unknown> | null) || null,
);
const effectiveForcedCondition = computed(() =>
  resolveEffectiveForcedCondition({
    hasExplicitProp: hasExplicitForcedConditionProp,
    explicitProp: props.forcedCondition as any,
    routeQuery: route ? (route.query as Record<string, unknown>) : null,
  }),
);
watch(
  effectiveForcedCondition,
  (fc) => {
    syncStoreForcedCondition(store as any, Array.isArray(fc) ? (fc as any) : fc);
  },
  { immediate: true },
);

const authStore = useAuthStore();

const listPrefsUserId = computed(() =>
  resolveListColumnPrefsUserId({
    identity: authStore.identity as { userId?: unknown } | null,
    currentUser: authStore.currentUser as { Id?: unknown } | null,
  }),
);

const listColumnWidthBucket = computed<ListColumnWidthBucket>(() => ({
  kind: 'list',
  application: String((store as { application?: string }).application || '').trim(),
  modelName: String((store as { modelName?: string }).modelName || '').trim(),
  scopePath: String(route?.path || ''),
}));

useDetailPathRecordSetHygiene({
  detailTo: () => props.detailTo,
  modelName: () => modelRouteKeyFromStore(store as { fullModelName?: string; modelName?: string }),
  canOpenDetail: () => props.canOpenDetail,
});
// Explicit createTo wins; pickers (registerActionTarget=false) skip index fallback.
const resolvedCreateTo = useResolvedCreateTo(
  () => {
    if (props.createTo !== undefined && props.createTo !== null) return props.createTo;
    if (props.registerActionTarget === false) return false;
    return undefined;
  },
  () => modelRouteKeyFromStore(store as { fullModelName?: string; modelName?: string }),
);
const { pageTitle, pageTitleId, pageTitleActionsIo } = useHostPageTitleInView(
  () => Boolean(props.showHeader && props.hostPageTitle),
);
provide(
  LIST_SHOW_SELECTION_COLUMN_KEY,
  computed(() => props.showSelectionColumn !== false),
);
// Editable row cells: overlay keeps row height stable when a field errors.
provide(FIELD_ERROR_SPACE_KEY, 'overlay');
const slots = useSlots();

/** True when the product view fills domain bulk after Delete. */
function hasSelectionActionsSlot(): boolean {
  return !!slots['selection-actions'];
}

/** Render-time slot check (same pattern as selection-actions; not a reactive `slots` read). */
function hasTrailingSlot(): boolean {
  return !!slots.trailing;
}

const emit = defineEmits<{
  (e: 'before-load', payload: { query: QueryCondition<T>; page: number; pageSize: number; confirm: () => void; cancel: () => void }): void;
  (e: 'before-refresh', payload: { confirm: () => void; cancel: () => void }): void;
  (e: 'before-delete', payload: { ids: string[]; confirm: () => void; cancel: () => void }): void;

  (e: 'load-success', payload: { items: ClientModel<T>[]; total: number }): void;
  (e: 'refresh-success', payload: { items: ClientModel<T>[]; total: number }): void;
  (e: 'delete-success', payload: { ids: string[] }): void;
  (e: 'selection-change', payload: { rows: ClientModel<T>[]; ids: string[] }): void;
  (e: 'row-click', payload: RowEventPayload<T>): void;
  (e: 'search-change'): void;
  (e: 'paginate', payload: { page: number; pageSize: number }): void;
  (e: 'sort-change', payload: { orderBy: OrderBy<T> | Array<OrderBy<T>> | undefined }): void;

  (e: 'action-error', payload: { action: 'load' | 'delete' | 'refresh' | 'search' | 'sort' | 'paginate' | 'create'; error: Error }): void;
}>();
const { emitCancelable } = useCancelableEmit(emit as any);

// =============================
// Section 5: View context provisioning
// =============================
// List root stays display so header/search fields never inherit S2 edit mode.
const listViewMode = ref<ViewMode>('display');
useProvideViewScope({ kind: 'List', mode: listViewMode });

// Avoid Vue "component made reactive" warn when a Component is passed as searchView prop.
const resolvedSearchView = computed(() => {
  const view = props.searchView;
  return view ? markRaw(toRaw(view as object)) : null;
});
const firstFrame = useSearchFirstFrameHost(store, {
  expectFirstFrame: () =>
    !!props.showHeader &&
    shouldDeferToSearchFirstFrame({
      searchView: resolvedSearchView.value,
      canonicalSearchView: ChoySearchView,
    }),
});
/** Soft-delete Restore is auto-filled when delete is declared and model has DeletedAt. */
const resolvedActionIds = computed(() =>
  resolveViewActionIds({
    actionIds: props.actionIds,
    modelQualifiedName: modelRouteKeyFromStore(store as { fullModelName?: string; modelName?: string }),
    hasDeletedAt: storeHasDeletedAtField(store as { metadata?: { fields?: Record<string, unknown> } }),
  })
);
// Mutating slots are opt-in (empty action id → hidden). Refresh stays ungated by default.
const canCreate = computed(() => canShowDeclaredAction(resolvedActionIds.value.create, props.canAction));
const canRefresh = computed(() => canShowAction(resolvedActionIds.value.refresh, props.canAction));
const canDeleteByAcl = computed(() => canShowDeclaredAction(resolvedActionIds.value.delete, props.canAction));
const sessionUnreachable = computed(() => isConnectivityUnreachable());
const { showRefreshInOverflow, showTitleOverflow } = useViewTitleOverflow({
  pageTitleActionsIo,
  showRefresh: () => props.showActions && props.showRefresh && canRefresh.value,
  hasOverflowSlot: () => !!slots['title-menu'],
});
// List controller
const controller = createListController(store as any);
const listBusy = computed(() => !!controller.vm.loading);
/** True when the list already has a successful content frame (rows or group nodes). */
const listHasFrame = computed(() => {
  const nodes = controller.vm.visibleNodes;
  if (Array.isArray(nodes) && nodes.length > 0) return true;
  const rows = (controller.vm.result as { rows?: unknown[] } | null)?.rows;
  return Array.isArray(rows) && rows.length > 0;
});
/** With prior rows → stale (keep content); first empty load → block (Loader2). */
const listBusyMode = useCollectionBusyMode({ hasContent: listHasFrame });
/** Empty copy only after a successful settle with no rows — not when apply failed. */
const showListEmpty = computed(
  () => !!controller.vm.hasAppliedOnce && !listBusy.value && controller.vm.error == null,
);

const { onSurfaceRetry, onSurfaceCancel } = useControllerSoftFailSurface({
  getController: () => controller as any,
  reload: () => loadData(),
  onCancelExtra: () => {
    // Drop canceled search chrome so forcedCondition/relation watchers do not re-apply it.
    const qs = ((store.state as any)?.queryState || {}) as Record<string, unknown>;
    lastSearchPayload.value = {
      keyword: (qs.keyword as string | undefined) ?? '',
      appliedFilters: (qs.appliedFilters as any) || [],
      appliedGroups: (qs.appliedGroups as any) || [],
    };
  },
});

// Whether grouped mode is active, based on the controller result
const isGroupMode = computed(() => controller.vm.result?.kind === 'group');

const flatRows = ref<any[]>([]);

// items must be declared before syncFlatRowsFromItems (hoisted via function body at call time).
function syncFlatRowsFromItems() {
  flatRows.value = syncFlatRowsFromVisibleItems(items.value, isGroupMode.value);
}

const editableEnabled = computed(() => props.editable === true);
const inlineEdit = useListInlineEdit<T>({
  store,
  enabled: editableEnabled,
  translateScope: 'web/components/view/ListView',
  onSaved: async () => {
    await controller.apply();
    syncFlatRowsFromItems();
  },
});
const isEditing = inlineEdit.isEditing;
const inlineSaving = inlineEdit.saving;
// Top-level bindings so the template auto-unwraps refs (inlineEdit itself is a plain object).
const inlineFormRoot = inlineEdit.formRoot;
const inlineTableViewMode = inlineEdit.tableViewMode;

// Always use the unified key field from DataSetSnapshot RecordRow/GroupRow, aligned with controller output
const computedRowKey = computed(() => 'key');

// The view no longer handles legacy wrappers and relies on controller visible nodes
const items = computed<any[]>(() => controller.vm.visibleNodes || []);

watch(
  items,
  async () => {
    if (inlineEdit.isEditing.value) {
      const { discard, warn } = shouldDiscardInvisibleEdit(
        inlineEdit.isEditing.value,
        inlineEdit.editingRowId.value,
        items.value,
        inlineEdit.isDirty()
      );
      if (discard) {
        if (warn) {
          ChoyMessage.warning(_t('Editing was discarded because the row is no longer visible.'));
        }
        await inlineEdit.discard();
      }
    }
    // Always resync flatRows so pagination/sort/refresh do not leave a stale table.
    // mapItemsWithDraft still overlays the active draft onto the matching row id.
    syncFlatRowsFromItems();
  },
  { immediate: true }
);

const showHandleColumn = computed(
  () =>
    props.showHandle !== false &&
    props.editable === true &&
    !isGroupMode.value &&
    hasHandleField(store, props.handleField)
);

const isReordering = ref(false);
const tableOrderBy = computed(() =>
  resolveTableOrderBy((store.state as any)?.queryState as Record<string, unknown> | undefined, props.orderBy)
);

const handleEnabled = computed(() => {
  if (!showHandleColumn.value || inlineEdit.isEditing.value || isReordering.value) return false;
  return isHandleReorderSortAllowed(tableOrderBy.value, props.handleField);
});

const handleReorder = useListHandleReorder({
  rows: () => flatRows.value,
  enabled: handleEnabled,
  handleField: props.handleField,
  sequenceStart: () => (effectivePagination.value.offset ?? 0) + 1,
  getRecord: row => unwrapListRecord(row),
  onReorder: async (rows, changed) => {
    const writes = buildHandleReorderWrites(changed);
    // Do not apply an optimistic order when there is nothing to persist; otherwise the
    // table stays reordered until the next items sync snaps it back.
    if (!writes.length) return;

    const previousFlat = flatRows.value;
    flatRows.value = rows.map(row => ({
      ...row,
      payload: { ...unwrapListRecord(row) },
    }));

    const field = props.handleField;
    isReordering.value = true;
    try {
      await persistHandleReorder({
        writes,
        handleField: field,
        updateById: async (id, payload) => {
          await store.UpdateById(id, payload as any);
        },
        refresh: async () => {
          await controller.apply();
          syncFlatRowsFromItems();
        },
        rollbackFlat: () => {
          flatRows.value = previousFlat;
        },
        onError: reason => {
          ChoyMessage.error(
            reason === 'refresh' ? _t('Failed to refresh after reorder') : _t('Failed to reorder rows')
          );
        },
      });
    } finally {
      isReordering.value = false;
    }
  },
});

provide(LIST_HANDLE_API_KEY, handleReorder);

const tableItems = computed(() => {
  if (isGroupMode.value) return inlineEdit.mapItemsWithDraft(items.value);
  return inlineEdit.mapItemsWithDraft(flatRows.value);
});

async function handleInlineSave() {
  try {
    await inlineEdit.save();
  } catch {
    /* error surfaced in composable */
  }
}

async function handleInlineDiscard() {
  await inlineEdit.discard();
  syncFlatRowsFromItems();
}

// =============================
// Section 8: Selection management
// =============================
// Prefer the new wrapped key first, then __rowKey / Id.
function selectionRowKey(row: any): string | number | undefined {
  return (
    row?.key ??
    row?.__rowKey ??
    row?.Id ??
    (typeof row === 'object' ? ((row as any)?.payload?.Id) : undefined)
  );
}

const selection = useTableSelection(selectionRowKey, props.selectionMode);

// Selected items; bulk actions live in the actions cluster (Search hides while selected).
const selectedItems = ref<any[]>([]);
const hasSelection = computed(() => selectedItems.value.length > 0);
const listDeletedSideQuery = computed(() => {
  const qs = ((store.state as any)?.queryState || {}) as { deletedSideQuery?: boolean };
  return !!qs.deletedSideQuery;
});
const canRestoreByAcl = computed(() =>
  canShowDeclaredAction(resolvedActionIds.value.restore, props.canAction)
);
/** ACL + deleted-side query + mixed soft-deleted selection. */
const listSoftDeleteActionFlags = computed(() =>
  resolveListSoftDeleteActionFlags({
    canDeleteByAcl: canDeleteByAcl.value,
    canRestoreByAcl: canRestoreByAcl.value,
    deletedSideQuery: listDeletedSideQuery.value,
    selectionIncludesSoftDeleted: selectionIncludesSoftDeleted(selectedItems.value as unknown[]),
  })
);
const canDelete = computed(() => listSoftDeleteActionFlags.value.canDelete);
const canRestore = computed(() => listSoftDeleteActionFlags.value.canRestore);

function clearSelection() {
  selection.clear();
  selectedItems.value = [];
  emit('selection-change', { rows: [], ids: [] });
}

function reconcileSelectionToFreshRows(): void {
  // Prefer controller nodes (post-apply); fall back to flattened table rows.
  const rows = ((items.value?.length ? items.value : tableItems.value) || []) as any[];
  selectedItems.value = reconcileListSelection(selectedItems.value as any[], rows) as ClientModel<T[]>;
  // Keep checkbox selection keys in sync — softRefresh skips the items watcher that normally clears.
  selection.selected.value = reconcileListSelectionKeys(
    selection.selected.value,
    rows,
    selectionRowKey,
  );
  // Notify parents when softRefresh pruned or replaced selected rows.
  onSelectionChange(selectedItems.value as any[]);
}

function onSelectionChange(rows: any[]) {
  // In group-tree mode, keep only the actual record Ids of detail rows
  const ids = (rows || [])
    .map((r: any) => {
      if (r?.type === 'record') return r?.record?.Id;
      if (r?.kind === 'record') return r?.payload?.Id;
      const rec = r?.payload ?? r?.record ?? r;
      return rec?.Id;
    })
    .filter((x: any) => x != null) as string[];
  selectedItems.value = rows as ClientModel<T[]>;
  emit('selection-change', { rows: rows as any, ids });
}

// Convenience accessor for single selection; unwrap record rows to their record
const selectedItem = computed<ClientModel<T> | null>(() => {
  const arr = selectedItems.value as unknown as any[];
  if (!arr || arr.length === 0) return null;
  const r = arr[0];
  return (r?.type === 'record' ? r?.record : r?.kind === 'record' ? r?.payload : r) || null;
});

// Unified first-frame flag: run the initial apply only once, from either the search component or the view itself
const firstApplied = ref(false);

// =============================
// Section 9: Effective pagination & total
// =============================
// Effective pagination based on whether the result is search or group shaped
const effectivePagination = computed<PaginationState>(() => {
  const qs: any = (store.state as any)?.queryState;
  return qs && qs.pagination ? (qs.pagination as PaginationState) : { limit: 20, offset: 0 };
});

const effectiveTotal = computed<number>(() => {
  const t = Number(((store.state as any).result?.total ?? controller.vm.result?.total ?? 0) as any);
  return Number.isFinite(t) ? t : 0;
});

const listPaginationEffective = computed(() =>
  resolveListPaginationEffective({
    total: effectiveTotal.value,
    limit: effectivePagination.value.limit,
    offset: effectivePagination.value.offset,
  }),
);
const canMountPagination = computed(() => canMountListPagination(listPaginationEffective.value));
// ChoyPagination resets page→1 after a pageSize change; suppress that follow-up so it
// cannot emit a second paginate with the stale limit before the store catches up.
let suppressListPageModel = false;
const listPageModel = computed({
  get: () => listPaginationEffective.value.currentPage,
  set: (page: number) => {
    if (suppressListPageModel) return;
    const current = listPaginationEffective.value;
    const next = listPageToPaginateState(page, current);
    if (sameListPaginateState(next, { limit: current.limit, offset: current.offset })) return;
    onPaginateState(next);
  },
});
const listPageSizeModel = computed({
  get: () => listPaginationEffective.value.pageSize,
  set: (size: number) => {
    const next = listPageSizeToPaginateState(size, listPaginationEffective.value);
    if (!next) return;
    suppressListPageModel = true;
    onPaginateState(next);
    queueMicrotask(() => {
      suppressListPageModel = false;
    });
  },
});

// ChoySearchView owns controlled search display and event forwarding; the view no longer passes controlled filters or groups

// =============================
// Section 11: Base index (1-based row numbering)
// =============================
// Base row index derived from offset
const baseIndex = computed(() => (effectivePagination.value.offset ?? 0) + 1);

// =============================
// Section 12: Side-effects on data change (reset selection)
// =============================
/** When true, items watch skips clearing selection (domain softRefresh). */
let suppressSelectionResetOnItems = false;
// Clear selection after page changes or data refreshes (not softRefresh).
watch(items, () => {
  if (suppressSelectionResetOnItems) return;
  selection.clear();
  selectedItems.value = [];
});

// =============================
// Section 13: Height — workspace flex fill vs dialog pixel height
// =============================
// auto (default): CSS flex-1 fill under AppShell workspace (no shell scroll).
// viewport | container: pixel height for relation pickers / dialog embeds.
const usePixelHeight = computed(
  () => props.heightMode === 'viewport' || props.heightMode === 'container',
);
const adaptiveMode = computed(() => {
  if (props.heightMode === 'container') return 'container' as const;
  if (props.heightMode === 'viewport') return 'viewport' as const;
  return 'none' as const;
});

const tableWrapRef = ref<HTMLElement | null>(null);
const {
  height: adaptiveTableHeight,
  recompute: recomputeTableHeight,
} = useAdaptiveHeight(tableWrapRef as Ref<Element | null>, {
  // Snapshot at setup: workspace lists use auto→none; pickers pass viewport/container.
  mode: adaptiveMode.value,
  containerSelector: props.containerSelector,
  viewportGap: props.viewportGap,
  minContainerHeight: 160,
  minViewportHeight: 240,
  containerPadding: 8,
});

// =============================
// Section 14: Virtualization adapter (row height tuning)
// =============================
// Future rowHeight and overscan tuning can be driven here by column config or density
const virtualization = useVirtualizationAdapter({ rowHeight: props.rowHeight });
const effectiveRowHeight = computed(
  () => virtualization.config.value.rowHeight || props.rowHeight || CHOY_LIST_ROW_HEIGHT,
);

/** Pixel height only for viewport/container embeds; workspace lists leave this undefined. */
const pixelTableHeight = computed(() => {
  if (!usePixelHeight.value) return undefined;
  const h = adaptiveTableHeight.value;
  return h > 0 ? h : undefined;
});
const listTableWrapStyle = computed(() => {
  const h = pixelTableHeight.value;
  if (h == null) return undefined;
  const px = `${h}px`;
  return { height: px, maxHeight: px };
});
watch(
  () => props.rowHeight,
  v => {
    if (v && v !== virtualization.config.value.rowHeight) {
      virtualization.config.value.rowHeight = v;
    }
  }
);

// Utility: recompute pixel height after layout changes (embed modes only).
function afterLayoutRecompute() {
  if (!usePixelHeight.value) return nextTick();
  return nextTick().then(recomputeTableHeight);
}

async function softRefreshDetailPathCollection(): Promise<void> {
  await controller.apply({ forcedCondition: effectiveForcedCondition.value as any });
  await afterLayoutRecompute();
}

// KeepAlive return from Form: silent re-apply (stale busy); skips mount activate.
useDetailPathCollectionSoftRefresh({
  detailTo: () => props.detailTo,
  hasSettled: () => !!controller.vm.hasAppliedOnce || !!firstApplied.value,
  refresh: softRefreshDetailPathCollection,
});

// =============================
// Section 15: Lifecycle - onMounted (initial load)
// =============================
onMounted(async () => {
  await nextTick();

  // Sync controlled props.orderBy into queryState (Search/RPC + header chevrons).
  syncControlledOrderByToQueryState((store.state as any), props.orderBy);

  // Initial height sync
  recomputeTableHeight();

  // ChoySearchView first-frame owns the initial apply (search first-frame protocol).
  // Custom SearchViewComponent implementations may never emit; keep the mount apply.
  if (shouldDeferToSearchFirstFrame({ gate: firstFrame })) {
    return;
  }

  // Wait for field registration; if the search component already triggered the initial apply, do not repeat it
  await awaitFieldSelection(store, { requireNonEmpty: true });
  if (!firstApplied.value) {
    firstApplied.value = true;
    await controller.apply({
      // Single entry point: pass only forcedCondition and let the controller merge the rest
      forcedCondition: effectiveForcedCondition.value as any,
    });
  }
  await afterLayoutRecompute();
});

// =============================
// Section 16: Lifecycle - onBeforeUnmount cleanup
// =============================
onBeforeUnmount(() => {
  /* useAdaptiveHeight already handles cleanup */
  window.removeEventListener('visibilitychange', visibilityHandler);
  window.removeEventListener('pageshow', pageShowHandler);
});

// =============================
// Section 17: External imperative load API
// =============================
// Load data through the controller
async function loadData() {
  selection.clear();
  selectedItems.value = [];
  try {
    const totalBefore = Number(((store.state as any).result?.total ?? 0) as any);
    await controller.apply({ forcedCondition: effectiveForcedCondition.value as any });
    const totalAfter = Number(((store.state as any).result?.total ?? 0) as any);
    emit('load-success', { items: (items.value as any) || [], total: totalAfter || totalBefore || 0 });
    afterLayoutRecompute();
  } catch (e: any) {
    const err = e instanceof Error ? e : new Error(String(e));
    emit('action-error', { action: 'load', error: err });
    ChoyMessage.error(_t('Failed to load list'));
  }
}

/** Nested softRefresh must not clear suppress while an outer apply is in flight. */
let softRefreshDepth = 0;

/** Silent re-apply for domain workflow CTAs; keeps selection (unlike loadData). */
async function softRefresh() {
  softRefreshDepth += 1;
  suppressSelectionResetOnItems = true;
  try {
    await controller.apply({ forcedCondition: effectiveForcedCondition.value as any });
    await afterLayoutRecompute();
    // Let items watch from apply flush while still suppressed.
    await nextTick();
    reconcileSelectionToFreshRows();
  } catch (e: unknown) {
    const err = e instanceof Error ? e : new Error(String(e));
    emit('action-error', { action: 'refresh', error: err });
    throw err;
  } finally {
    softRefreshDepth = Math.max(0, softRefreshDepth - 1);
    if (softRefreshDepth === 0) {
      suppressSelectionResetOnItems = false;
    }
  }
}

// Sync props.orderBy into queryState when the host changes controlled sorting.
watch(
  () => props.orderBy,
  v => {
    writeQueryStateOrderBy((store.state as any), v);
    if (!firstApplied.value) return;
    controller
      .apply({ forcedCondition: effectiveForcedCondition.value as any })
      .then(afterLayoutRecompute)
      .catch((e: unknown) => {
        emit('action-error', { action: 'sort', error: e instanceof Error ? e : new Error(String(e)) });
      });
  },
  { deep: true }
);

// Unified note: resetToFirstPageOrLoad was removed because it was unused; all refresh logic now goes through controller.apply()

// =============================
// Section 18: Search handler
// =============================
// Accept a structured payload and hand it off to controller.apply
function onSearch(payload: QueryUpdatePayload<T>) {
  emit('search-change');
  // Store the latest search context for forcedCondition-driven refreshes
  lastSearchPayload.value = payload;
  if (payload) {
    // Ensure registered fields participate in the first query
    // When Search fires onMounted on the first frame, table columns and fields may not have finished registering yet
    // Proactively wait for one registration cycle, up to a few nextTick turns
    if (!firstApplied.value) firstApplied.value = true;
    awaitFieldSelection(store, { requireNonEmpty: true })
      .then(() =>
        controller.apply({
          // The view layer passes only the external forced condition; the UI tag tree can use payload.appliedFilters directly
          forcedCondition: effectiveForcedCondition.value as any,
          appliedFilters: payload.appliedFilters as any,
          keyword: payload.keyword,
          keywordFields: props.keywordFields || undefined,
          appliedGroups: payload.appliedGroups as any,
        }),
      )
      .then(afterLayoutRecompute)
      .catch((e: unknown) => {
        emit('action-error', { action: 'search', error: e instanceof Error ? e : new Error(String(e)) });
      });
  }
}

// =============================
// Section 19: Pagination handler
// =============================
// Pagination only updates state and emits events
function onPaginateState({ limit, offset }: { limit: number; offset: number }) {
  clearSelection();
  // Still emit paginate externally for legacy listeners
  const page = Math.floor(offset / Math.max(1, limit)) + 1;
  const pageSize = limit;
  emit('paginate', { page, pageSize });
  const p: PaginationState = { limit, offset };
  controller
    .paginate(p)
    .then(afterLayoutRecompute)
    .catch((e: unknown) => {
      emit('action-error', { action: 'paginate', error: e instanceof Error ? e : new Error(String(e)) });
    });
}

// =============================
// Section 20: Sort handler
// =============================
function onTableSortChange(payload: { field: string; direction?: 'asc' | 'desc' }) {
  const orderBy: OrderByState[] = payload.direction ? [{ field: payload.field, direction: payload.direction }] : [];
  emit('sort-change', { orderBy: orderBy as any });
  controller
    .sort(orderBy)
    .then(afterLayoutRecompute)
    .catch((e: unknown) => {
      emit('action-error', { action: 'sort', error: e instanceof Error ? e : new Error(String(e)) });
    });
}

const { deleteLoading, restoreLoading, handleRefresh, handleCreate, handleDelete, handleRestore } =
  useListViewActions({
    store,
    controller,
    router,
    resolvedCreateTo,
    selectedItems,
    items,
    selection,
    emitCancelable,
    emit: emit as (event: string, payload?: unknown) => void,
    loadData,
    afterLayoutRecompute,
  });

// =============================
// Section 22: Row click interactions (groups & records)
// =============================
// In tree mode, handle expand, load-more, and detail-row clicks; keep default behavior otherwise
async function onRowClick(p: RowEventHandlerParams) {
  const row = p.rowData as any;

  if (isGroupMode.value) {
    if (row?.kind === 'group') {
      const key = row?.key as string;
      const expanded = isExpanded(key);
      controller.expandGroup(key, !expanded);
      return;
    }
    if (row?.kind === 'more') {
      const gk = (row as any)?.groupKey || String((row as any)?.key || '').replace(/^more(-g)?:/, '');
      const target = (row as any)?.target || 'records';
      if (gk) {
        if (target === 'groups') {
          await (controller as any).loadMoreGroupChildren(gk);
        } else {
          await (controller as any).loadMoreGroupRecords(gk);
        }
      }
      return;
    }
    // Detail-row click inside a group
    if (row?.kind === 'record') {
      if (props.editable) {
        const entered = await inlineEdit.enterEdit(row);
        if (entered) return;
      }
      if (props.clickToSelect) {
        const nextChecked = !selection.isSelected?.(row);
        selection.toggleRow?.(row, nextChecked);
        return;
      }
      openDetailOrEmitRowClick({
        row: row.payload as ClientModel<T>,
        rowIndex: p.rowIndex,
        rowKey: p.rowKey as RowEventHandlerParams['rowKey'],
        event: p.event as MouseEvent,
      });
      return;
    }
    return;
  }

  // S2 inline edit takes precedence over click-to-select for record rows.
  if (props.editable && isListRecordRow(row)) {
    const entered = await inlineEdit.enterEdit(row);
    if (entered) return;
  }

  if (props.clickToSelect) {
    const nextChecked = !selection.isSelected?.(row);
    selection.toggleRow?.(row, nextChecked);
    return;
  }

  // In non-grouped mode, unwrap wrapped RecordRow objects to the actual record
  const record = row?.type === 'record' ? row?.record : row?.kind === 'record' ? row?.payload : row;
  openDetailOrEmitRowClick({
    row: record as ClientModel<T>,
    rowIndex: p.rowIndex,
    rowKey: p.rowKey as RowEventHandlerParams['rowKey'],
    event: p.event as MouseEvent,
  });
}

function openDetailOrEmitRowClick(payload: RowEventPayload<T>) {
  if (props.detailTo === false) {
    emit('row-click', payload);
    return;
  }
  if (!router) {
    emit('row-click', payload);
    return;
  }
  const row = (payload.row || {}) as Record<string, unknown>;
  const model = modelRouteKeyFromStore(store as { fullModelName?: string; modelName?: string });
  let to: ReturnType<typeof resolveDetailToForRow> = null;
  try {
    if (!canOpenDetailRow(props.canOpenDetail as any, row)) {
      emit('row-click', payload);
      return;
    }
    to = resolveDetailToForRow(props.detailTo, model, row, {
      meta: route?.meta,
      routeParams: route?.params as Record<string, unknown> | undefined,
      router,
    });
  } catch {
    emit('row-click', payload);
    return;
  }
  if (to == null) {
    emit('row-click', payload);
    return;
  }
  const id = String(row.Id ?? row.id ?? '').trim();
  if (!id) {
    emit('row-click', payload);
    return;
  }
  // Grouped visible windows are not Search offsets — open without a pager session.
  if (isGroupMode.value) {
    try {
      useRecordSetStore().clear();
    } catch {
      // Pinia may be unavailable in unit mounts without an app shell.
    }
    prepareOpenRecordPage({ recordId: id, record: row });
    void router.push(to as any);
    return;
  }
  let entry = null as ReturnType<typeof snapshotFromListStore>;
  try {
    entry = snapshotFromListStore(store as any, {
      model: model || 'unknown',
      key: `${model || 'unknown'}|${String(route?.path || 'list')}`,
      rowIndex: payload.rowIndex,
      recordId: id,
    });
  } catch {
    entry = null;
  }
  // Seed only when the opened id is in the known Search window.
  if (entry && entry.ids.length > 0 && entry.ids.includes(id)) {
    openRecordFromCollection({ router, to, entry, record: row });
  } else {
    try {
      useRecordSetStore().clear();
    } catch {
      // Pinia may be unavailable in unit mounts without an app shell.
    }
    // Still open the record when snapshot is unavailable (no pager session).
    prepareOpenRecordPage({ recordId: id, record: row });
    void router.push(to as any);
  }
}

// =============================
// Section 23: Group cell helpers (expand/toggle)
// =============================
// Read grouped expansion state with a type-safe fallback
const isExpanded = (key: string) => (controller as any)?.vm?.expandedKeys?.has?.(key);
const onToggleGroup = async (key: string) => {
  controller.expandGroup(key, !isExpanded(key));
};

// =============================
// Section 24: Exposed public API (selection & load)
// =============================
defineExpose<
  SelectionExpose<ClientModel<T>> & {
    load: () => Promise<void>;
    softRefresh: () => Promise<void>;
    retrySurface: () => Promise<void>;
    inlineEdit: typeof inlineEdit;
    flatRows: typeof flatRows;
    listPageModel: typeof listPageModel;
    listPageSizeModel: typeof listPageSizeModel;
    canMountPagination: typeof canMountPagination;
    clearSelection: typeof clearSelection;
    onSelectionChange: typeof onSelectionChange;
  }
>({
  selectedItems: selectedItems as any,
  selectedItem: selectedItem as any,
  load: loadData,
  softRefresh,
  /** BusyHost surface Retry — same entry as load (keeps forcedCondition). */
  retrySurface: onSurfaceRetry,
  inlineEdit,
  flatRows,
  listPageModel,
  listPageSizeModel,
  canMountPagination,
  clearSelection,
  onSelectionChange,
});

useRegisterPageActionTarget({
  store,
  enabled: () => props.registerActionTarget,
  target: {
    get selectedItems() {
      return selectedItems.value;
    },
    refresh: () => loadData(),
  },
});

// =============================
// Section 25: Visibility & pageshow handlers (layout recovery)
// =============================
function visibilityHandler() {
  if (document.visibilityState === 'visible') {
    // Retry recompute on the next macro or micro task to avoid layout jitter after page restore
    setTimeout(() => afterLayoutRecompute(), 32);
  }
}
function pageShowHandler() {
  // Fallback recompute after bfcache restores or history navigation
  setTimeout(() => afterLayoutRecompute(), 32);
}
window.addEventListener('visibilitychange', visibilityHandler);
window.addEventListener('pageshow', pageShowHandler);

// =============================
// Section 26: Forced condition watcher (single apply entry point)
// =============================
// Latest search payload (keyword / appliedFilters / appliedGroups)
const lastSearchPayload = ref<QueryUpdatePayload<T> | null>(null);

// Persist relationConditionSource so listController can pass it on Search/Count.
watch(
  () => props.relationConditionSource,
  v => {
    (store.state as any).queryState = {
      ...(store.state as any).queryState,
      relationConditionSource: v,
    };
  },
  { immediate: true }
);

// Watch dynamic forcedCondition changes (explicit prop or route.query.condition).
watch(
  effectiveForcedCondition,
  () => {
    if (!firstApplied.value) return;
    const base = lastSearchPayload.value;
    controller
      .apply({
        forcedCondition: effectiveForcedCondition.value as any,
        appliedFilters: (base?.appliedFilters || []) as any,
        keyword: base?.keyword,
        keywordFields: props.keywordFields || undefined,
        appliedGroups: base?.appliedGroups as any,
      })
      .then(afterLayoutRecompute)
      .catch(() => {});
  },
  { flush: 'post' }
);

// Re-apply when relationConditionSource changes after the first load.
watch(
  () => props.relationConditionSource,
  (next, prev) => {
    if (!firstApplied.value) return;
    if (next === prev) return;
    const same =
      next?.model === prev?.model && next?.field === prev?.field;
    if (same) return;
    const base = lastSearchPayload.value;
    controller
      .apply({
        forcedCondition: effectiveForcedCondition.value as any,
        appliedFilters: (base?.appliedFilters || []) as any,
        keyword: base?.keyword,
        keywordFields: props.keywordFields || undefined,
        appliedGroups: base?.appliedGroups as any,
      })
      .then(afterLayoutRecompute)
      .catch(() => {});
  },
  { flush: 'post' }
);

// In views without a search bar, inject forcedCondition during the initial onMounted apply
</script>

