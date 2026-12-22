<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFieldBase
    v-bind="$attrs"
    :binding="binding"
    :label="label"
    :rules="rules"
    :formItemProps="formItemProps"
    :orientation="orientation"
    :hide-label="hideLabel"
    :required="required"
    :readonly="readonly"
    :visible="visible"
    :cellVisible="cellVisible"
    :renderMode="renderMode"
    :showInlineError="showInlineError"
    :inline-error-space="inlineErrorSpace"
    :label-for-control="false"
  >
    <template #edit="{ inputId, labelId, describedBy, invalid }">
      <span
        v-if="showCellSummary"
        class="truncate text-sm text-foreground"
        data-testid="choy-o2m-summary"
      >{{ cellSummaryText }}</span>
      <ChoyViewScope v-else :view-mode="listEditViewMode" :kind="'List'" :field-prefix="String(prop)">
        <div
          class="choy-o2m-list w-full min-w-0"
          :class="o2mListClass"
          :id="inputId || undefined"
          tabindex="-1"
          :aria-labelledby="labelId || undefined"
          :aria-describedby="describedBy || undefined"
          :aria-invalid="invalid ? 'true' : undefined"
        >
          <!-- Always mount Host (incl. 0 rows) so nested columns register before Browse. -->
          <ChoyTableHost
            ref="ovTableRef"
            :data="tableRows"
            :row-key="'__rowKey'"
            :row-height="rowHeightEditRes"
            :header-height="headerHeight"
            :footer-height="addLineFooterHeight"
            :table-height="tableHeightEdit"
            :store="store"
            :base-index="1"
            :virtualize="'auto'"
            :frameless="true"
            :enable-sorting="false"
            column-fill-mode="embed-auto"
            :enable-column-resize="true"
            :column-width-bucket="embedColumnWidthBucket"
            :prefs-user-id="embedPrefsUserId"
            @row-click="onTableRowClick"
          >
            <ChoyTableColumn
              v-if="showHandleColumn"
              type="handle"
              col-key="__handle__"
              :vColumnProps="{ width: 36, align: 'center' }"
            />
            <ChoyTableColumn v-if="showIndex" type="index" label="#" :vColumnProps="{ align: 'end' }" />
            <slot />
            <ChoyTableColumn :label="_t('Actions')" :width="44" :vColumnProps="{ align: 'center', width: 44 }">
              <template #default="{ $index }">
                <ChoyButton
                  type="button"
                  size="icon"
                  variant="ghost"
                  class="size-7 text-muted-foreground hover:text-destructive"
                  :aria-label="_t('Delete')"
                  data-testid="choy-o2m-row-remove"
                  @click="onRemoveVisible($index)"
                >
                  <Trash2 class="size-3.5" aria-hidden="true" />
                </ChoyButton>
              </template>
            </ChoyTableColumn>
            <template #footer>
              <div class="flex h-full items-center px-3">
                <ChoyButton
                  type="button"
                  size="sm"
                  variant="link"
                  class="h-auto px-0"
                  data-testid="choy-o2m-add-row"
                  @click="handleAddItem"
                >
                  {{ _t('Add a line…') }}
                </ChoyButton>
              </div>
            </template>
          </ChoyTableHost>
        </div>
      </ChoyViewScope>
    </template>

    <template #display>
      <span
        v-if="showCellSummary"
        class="truncate text-sm text-foreground"
        data-testid="choy-o2m-summary"
      >{{ cellSummaryText }}</span>
      <ChoyViewScope v-else view-mode="display" :kind="'List'" :field-prefix="String(prop)">
        <div
          class="choy-o2m-list w-full min-w-0"
          :class="o2mListClass"
        >
          <ChoyTableHost
            :data="tableRows"
            :row-key="'__rowKey'"
            :row-height="rowHeightDisplayRes"
            :header-height="headerHeight"
            :table-height="tableHeightDisplay"
            :store="store"
            :base-index="1"
            :virtualize="'auto'"
            :frameless="true"
            :enable-sorting="false"
            column-fill-mode="embed-auto"
            :enable-column-resize="true"
            :column-width-bucket="embedColumnWidthBucket"
            :prefs-user-id="embedPrefsUserId"
            @row-click="onTableRowClick"
          >
            <ChoyTableColumn v-if="showIndex" type="index" label="#" :vColumnProps="{ align: 'end' }" />
            <slot />
            <!-- Header-only empty: suppress host default "No data". -->
            <template #empty />
          </ChoyTableHost>
        </div>
      </ChoyViewScope>
    </template>
  </ChoyFieldBase>

  <ChoyDialog v-if="dialogEnabled" v-model:open="dialogVisible">
    <ChoyDialogContent
      class="choy-relation-picker-dialog flex max-h-[min(85vh,40rem)] w-[min(90vw,48rem)] max-w-[min(90vw,48rem)] flex-col gap-3 overflow-hidden"
      :style="{ width: typeof dialogWidth === 'number' ? dialogWidth + 'px' : dialogWidth }"
      data-testid="choy-o2m-dialog"
    >
      <ChoyDialogHeader class="shrink-0 text-start">
        <ChoyDialogTitle>{{ dialogTitleText }}</ChoyDialogTitle>
      </ChoyDialogHeader>
      <div class="min-h-0 flex-1 overflow-auto">
        <component
          v-if="formView"
          :is="formView"
          ref="dialogFormRef"
          :key="dialogFormKey"
          :store="dialogStore"
          :view-mode="dialogFormMode"
          :initial-values="dialogDraft"
          :submit-handler="dialogFormSubmitHandler"
          v-bind="dialogFormBind"
          :cancel-handler="cancelHandler"
        />
        <div
          v-else
          class="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground"
        >{{ _t('Provide a child record editor via the formView prop.') }}</div>
      </div>
      <div class="flex shrink-0 items-center justify-between gap-2">
        <div class="min-w-0">
          <ChoyAction
            v-if="dialogMode === 'edit'"
            type="button"
            variant="ghost"
            class="text-destructive hover:bg-destructive/10 hover:text-destructive"
            data-testid="choy-o2m-dialog-delete"
            :requires-connectivity="false"
            @execute="handleDialogRemove"
          >{{ _t('Delete') }}</ChoyAction>
        </div>
        <ChoyDialogFooter class="w-auto shrink-0 border-0 p-0">
          <ChoyButton type="button" variant="outline" @click="handleDialogFooterCancel">{{ _t('Cancel') }}</ChoyButton>
          <ChoyAction v-if="dialogMode !== 'display'" type="button" :requires-connectivity="false" @execute="handleDialogSubmit">{{ _t('Save') }}</ChoyAction>
        </ChoyDialogFooter>
      </div>
    </ChoyDialogContent>
  </ChoyDialog>
</template>

<script setup lang="ts" generic="T extends BaseModel, P extends FieldPath<T, ClientModel<BaseModel>[]>, V = FieldPathType<T, P>">
import { computed, nextTick, ref, watch, onMounted, provide, type Component } from 'vue';
import type { RowEventHandlerParams } from '@/web/web/components/view/listViewTypes';
import { Trash2 } from 'lucide-vue-next';
import type { RuleItem } from 'async-validator';
import type { BaseModel, FieldPath, FieldPathType, ClientModel } from '@/core/rpc';
import type { ModelStore } from '@/web/web/stores/modelStore';
import ChoyButton from '@/web/web/components/button/ChoyButton.vue';
import ChoyAction from '@/web/web/components/button/ChoyAction.vue';
import ChoyFieldBase, { type FieldStateExpr, type FormItemProps } from './ChoyFieldBase.vue';
import ChoyTableHost from '@/web/web/components/internal/ChoyTableHost.vue';
import ChoyTableColumn from '@/web/web/components/table/ChoyTableColumn.vue';
import {
  ChoyDialog,
  ChoyDialogContent,
  ChoyDialogFooter,
  ChoyDialogHeader,
  ChoyDialogTitle,
} from '@/web/web/components/layout/choyDialog';
import { useField } from '@/web/web/composables/useField';
import type { UseField } from '@/web/web/composables/useField';
import ChoyViewScope from '@/web/web/components/view/ChoyViewScope.vue';
import { createTranslate } from '@/web/web/i18n';
import { confirmChoyAction } from '@/web/web/composables/confirmChoyAction';
import {
  useChoyFormDialogShell,
  type ChoyFormDialogViewApi,
} from '@/web/web/composables/useChoyFormDialogShell';
import { hasHandleField } from '@/web/web/composables/listRowEdit';
import { LIST_HANDLE_API_KEY, useListHandleReorder } from '@/web/web/composables/useListHandleReorder';
import { formatRelationCountSummary } from './relationCountSummary';
import { CHOY_LIST_HEADER_HEIGHT, CHOY_LIST_ROW_HEIGHT } from '@/web/web/composables/listDensity';
import { useAuthStore } from '@/auth/web/stores/auth';
import {
  resolveListColumnPrefsUserId,
  type ListColumnWidthBucket,
} from '@/web/web/composables/listColumnWidthPrefs';
import { deepClonePreserve } from '@/core/utils/clone';
import {
  type FormChildSubmitApi,
  type FormChildSubmitApiRegistration,
  type FormSubmitOutcome,
  type FormSubmitHandler,
  type FormSubmitHandlerContext,
} from '@/web/web/components/view/formViewTypes';
import { modelRouteKeyFromStore, type DetailToProp } from '@/web/web/navigation/modelRouteIndex';
import {
  relationTableRowRecord,
  useRelationTableDisplayOpen,
} from '@/web/web/composables/useRelationTableDisplayOpen';

const { _t } = createTranslate('web', { scope: 'web/components/field/ChoyOneToManyField' });

defineOptions({ name: 'ChoyOneToManyField', inheritAttrs: false });

const emit = defineEmits<{
  (e: 'row-click', payload: RowEventHandlerParams): void;
}>();

type IsAny<T> = 0 extends 1 & T ? true : false;
type DialogMode = 'create' | 'edit' | 'display';
const FORM_CHILD_SUBMIT_API_REGISTER_KEY = 'form-child-submit-api-register';
const FORM_EMBEDDED_CONTEXT_KEY = 'form-embedded-context';

const props = withDefaults(
  defineProps<{
    store?: ModelStore<T>;
    prop?: P | (IsAny<T> extends true ? string : never);
    binding?: UseField<T, V>;
    label?: string;
    rules?: RuleItem[];
    formItemProps?: Partial<FormItemProps>;
    /** Subtable default: label above the list (full width). */
    orientation?: 'horizontal' | 'vertical';
    /** Hide label row when Section/Tab already titles the block. Prefer over `label=""`. */
    hideLabel?: boolean;
    showIndex?: boolean;
    defaultRecord?: Record<string, any> | (() => Record<string, any>);

    rowHeightEdit?: number;
    rowHeightDisplay?: number;
    headerHeight?: number;
    minTableHeight?: number;
    maxTableHeight?: number;

    required?: FieldStateExpr<T, V>;
    readonly?: FieldStateExpr<T, V>;
    visible?: FieldStateExpr<T, V>;
    cellVisible?: FieldStateExpr<T, V>;

    strategy?: 'live' | 'idle' | 'blur';
    idleDelay?: number;
    commitOnBlur?: boolean;
    /** Sequence field for drag handle; default Sequence. */
    handleField?: string;
    /** Show handle when relation metadata includes handleField. */
    showHandle?: boolean;
    /** Confirm before removing a row (aligned with O2M Kanban). */
    confirmOnRemove?: boolean;
    /**
     * Display-only predicate. Hidden rows stay in the Form collection and still
     * participate in Save. Add still appends to the full collection.
     */
    rowFilter?: (row: any, index: number) => boolean;
    renderMode?: 'auto' | 'form' | 'table' | 'inline';
    showInlineError?: boolean;
    /** collapse | reserve | overlay; forwarded to ChoyFieldBase. */
    inlineErrorSpace?: 'collapse' | 'reserve' | 'overlay';
    /** When set, Add and row click open this child FormView in a dialog. */
    formView?: Component;
    formViewProps?: Record<string, unknown>;
    dialogWidth?: string | number;
    createDialogTitle?: string;
    editDialogTitle?: string;
    displayDialogTitle?: string;
    /** Display-mode row click opens a readonly preview dialog. */
    previewInDisplay?: boolean;
    /**
     * Display-mode row open target. false=off; omit=relation model-route index;
     * template/factory=override. formView dialogs win. A host `@row-click` takes over.
     */
    detailTo?: DetailToProp;
  }>(),
  {
    rules: () => [],
    formItemProps: () => ({}),
    orientation: 'vertical',
    hideLabel: false,
    showIndex: true,

    rowHeightEdit: CHOY_LIST_ROW_HEIGHT,
    rowHeightDisplay: CHOY_LIST_ROW_HEIGHT,
    headerHeight: CHOY_LIST_HEADER_HEIGHT,
    /** Floor only when set; default 0 = height follows row count (no empty padding). */
    minTableHeight: 0,
    maxTableHeight: 360,

    defaultRecord: () => ({}),
    required: false,
    readonly: false,
    visible: true,
    cellVisible: true,
    strategy: 'live',
    idleDelay: 200,
    commitOnBlur: true,
    handleField: 'Sequence',
    showHandle: true,
    confirmOnRemove: true,
    rowFilter: undefined,
    renderMode: 'auto',
    showInlineError: false,
    formView: undefined,
    formViewProps: () => ({}),
    dialogWidth: '760px',
    createDialogTitle: '',
    editDialogTitle: '',
    displayDialogTitle: '',
    previewInDisplay: true,
    // Vue Boolean cast would otherwise set an omitted detailTo to false.
    detailTo: undefined,
  }
);

/** Footer strip for Add a line inside the table frame (edit mode). */
const addLineFooterHeight = 36;

const binding = (props.binding ?? useField<T, P, V>({ store: props.store as ModelStore<T>, prop: props.prop as P })) as UseField<T, V>;
binding.registerFields(`${binding.prop}.DisplayName`);

const { getItems, insertItem, removeItemAt } = binding.asMutableArray<any>();
const store = props.store;
const dialogEnabled = computed(() => Boolean(props.formView));
const listEditViewMode = computed(() => (dialogEnabled.value ? 'display' : binding.env.viewMode));
const relationTargetModel = computed(
  () =>
    modelRouteKeyFromStore(binding.relationStore as { fullModelName?: string; modelName?: string } | undefined) ||
    String((binding.meta as { relationModel?: string } | undefined)?.relationModel || '').trim(),
);
const displayOpen = useRelationTableDisplayOpen({
  detailTo: () => props.detailTo,
  targetModel: relationTargetModel,
  enabled: () => !binding.env.isEditMode && !dialogEnabled.value,
});
const o2mListClass = computed(() => {
  if (dialogEnabled.value) return 'choy-o2m-list--dialog';
  if (displayOpen.isOpenable.value) return 'choy-o2m-list--openable';
  return undefined;
});
const dialogStore = computed<ModelStore<any>>(
  () => (binding.relationStore as ModelStore<any>) || (props.store as ModelStore<any>),
);
const effectiveCreateDialogTitle = computed(() => props.createDialogTitle || _t('New record'));
const effectiveEditDialogTitle = computed(() => props.editDialogTitle || _t('Edit record'));
const effectiveDisplayDialogTitle = computed(() => props.displayDialogTitle || _t('View record'));

const authStore = useAuthStore();
const embedPrefsUserId = computed(() =>
  resolveListColumnPrefsUserId({
    identity: authStore.identity as { userId?: unknown } | null,
    currentUser: authStore.currentUser as { Id?: unknown } | null,
  }),
);
const embedColumnWidthBucket = computed<ListColumnWidthBucket>(() => {
  // Prefer props.store; fall back to binding.store when only binding is passed.
  const parent = (store ?? binding.store) as
    | { application?: string; modelName?: string }
    | undefined;
  return {
    kind: 'embed',
    application: String(parent?.application || '').trim(),
    parentModel: String(parent?.modelName || '').trim(),
    fieldProp: String(binding.prop || '').trim(),
    relation: 'o2m',
  };
});

const itemCount = computed(() => getItems()?.length ?? 0);
const hasRowFilter = computed(() => typeof props.rowFilter === 'function');

function rowMatchesFilter(row: any, index: number): boolean {
  if (!hasRowFilter.value) return true;
  try {
    return props.rowFilter!(row, index) !== false;
  } catch {
    return true;
  }
}

/** Map a visible table index back to the full Form collection index. */
function sourceIndexOfVisible(visibleIndex: number): number {
  const items = getItems() || [];
  if (!hasRowFilter.value) return visibleIndex;
  let seen = 0;
  for (let i = 0; i < items.length; i++) {
    if (!rowMatchesFilter(items[i], i)) continue;
    if (seen === visibleIndex) return i;
    seen += 1;
  }
  return -1;
}

/** Explicit length dep so the embedded table refreshes when the collection is replaced. */
const tableRows = computed(() => {
  const items = getItems() || [];
  void items.length;
  if (!hasRowFilter.value) return items;
  return items.filter((row, index) => rowMatchesFilter(row, index));
});
const visibleCount = computed(() => tableRows.value.length);

// List/Kanban cells: count summary instead of embedding a full nested table.
const showCellSummary = computed(() => binding.env?.isForm === false);
const cellSummaryText = computed(() => formatRelationCountSummary(itemCount.value, _t));

const showHandleColumn = computed(
  () =>
    !hasRowFilter.value &&
    props.showHandle !== false &&
    hasHandleField(binding.relationStore, props.handleField),
);

const o2mHandleEnabled = computed(() => showHandleColumn.value && binding.env.isEditMode);

const o2mHandleReorder = useListHandleReorder({
  rows: () => getItems(),
  enabled: o2mHandleEnabled,
  handleField: props.handleField,
  onReorder: rows => {
    (binding.fieldRef() as { value: any }).value = rows.slice();
  },
});

provide('list-editing-row-id', ref(null));
provide(LIST_HANDLE_API_KEY, o2mHandleReorder);

const rowHeightEditRes = computed(() => props.rowHeightEdit!);
const rowHeightDisplayRes = computed(() => props.rowHeightDisplay!);

/**
 * Cap height only when content would exceed maxTableHeight.
 * Returning undefined lets the host size to content (no one-row scrollbar).
 */
function computeTableHeight(
  rowCount: number,
  rowHeight: number,
  headerHeight: number,
  footerHeight = 0,
): number | undefined {
  const rows = Math.max(0, rowCount);
  const rh = rowHeight || CHOY_LIST_ROW_HEIGHT;
  const hh = headerHeight || CHOY_LIST_HEADER_HEIGHT;
  const fh = Math.max(0, footerHeight);
  const total = hh + rows * rh + fh;
  const floor = Number(props.minTableHeight || 0);
  const max = props.maxTableHeight!;
  if (floor > 0 && rows > 0) return Math.max(floor, Math.min(max, total));
  if (total <= max) return undefined;
  return max;
}

const tableHeightEdit = computed(() =>
  computeTableHeight(visibleCount.value, rowHeightEditRes.value, props.headerHeight!, addLineFooterHeight)
);
const tableHeightDisplay = computed(() =>
  computeTableHeight(visibleCount.value, rowHeightDisplayRes.value, props.headerHeight!)
);

const ovTableRef = ref<InstanceType<typeof ChoyTableHost> | null>(null);

function readRowKeySeed(row: unknown): string | number | undefined {
  if (!row || typeof row !== 'object') return undefined;
  const r = row as Record<string, any>;
  return r.__rowKey ?? r.Id;
}

function defineHiddenRowKey(obj: any, key: string, val?: any) {
  if (!obj || typeof obj !== 'object') return;
  try {
    const hasOwn = Object.prototype.hasOwnProperty.call(obj, key);
    const enumerable = hasOwn ? Object.prototype.propertyIsEnumerable.call(obj, key) : false;
    if (!hasOwn) {
      Object.defineProperty(obj, key, {
        value: String(val ?? Math.random().toString(36).slice(2)),
        enumerable: false,
        configurable: false,
        writable: true,
      });
      return;
    }
    if (enumerable) {
      const v = val ?? obj[key];
      delete obj[key];
      Object.defineProperty(obj, key, {
        value: String(v ?? Math.random().toString(36).slice(2)),
        enumerable: false,
        configurable: false,
        writable: true,
      });
    }
  } catch {}
}

function hydrateRowKeys() {
  const arr = getItems() || [];
  for (const row of arr) {
    if (!row) continue;
    const seed = readRowKeySeed(row);
    defineHiddenRowKey(row, '__rowKey', seed);
  }
}

function ensureArrayInitialized() {
  const refVal = binding.fieldRef() as any;
  if (!Array.isArray(refVal.value)) {
    refVal.value = [];
  }
}

async function onRemove(i: number): Promise<boolean> {
  if (i < 0) return false;
  if (!props.confirmOnRemove) {
    removeItemAt(i);
    return true;
  }
  try {
    await confirmChoyAction(
      _t('Are you sure you want to delete this record? This action cannot be undone.'),
      _t('Confirm delete'),
      {
        confirmText: _t('Delete'),
        cancelText: _t('Cancel'),
        destructive: true,
      }
    );
    removeItemAt(i);
    return true;
  } catch {
    return false;
  }
}

/** Table Actions pass the visible row index; remove the matching Form collection row. */
async function onRemoveVisible(visibleIndex: number) {
  await onRemove(sourceIndexOfVisible(visibleIndex));
}

async function handleAddItem() {
  ensureArrayInitialized();
  if (dialogEnabled.value) {
    openDialog('create', -1, makeDefaultItem());
    return;
  }
  const sourceIndex = getItems().length;
  insertItem(makeDefaultItem());
  await nextTick();
  const items = getItems() || [];
  const added = items[sourceIndex] ?? items[items.length - 1];
  const visibleIndex = tableRows.value.indexOf(added);
  ovTableRef.value?.scrollToRow?.(visibleIndex >= 0 ? visibleIndex : sourceIndex, 'end');
}

function makeDefaultItem(): Record<string, any> {
  const rec = typeof props.defaultRecord === 'function' ? (props.defaultRecord as any)() : props.defaultRecord;
  const row = { ...(rec || {}) };
  const seed = readRowKeySeed(row) ?? Math.random().toString(36).slice(2);
  defineHiddenRowKey(row, '__rowKey', seed);
  return row;
}

/** Open the child dialog, forward row-click, or in display mode open the related record. */
function onTableRowClick(payload: { rowIndex?: number; rowData?: unknown }) {
  emit('row-click', payload as RowEventHandlerParams);
  if (dialogEnabled.value) {
    const visibleIndex = Number(payload?.rowIndex);
    if (!Number.isFinite(visibleIndex) || visibleIndex < 0) return;
    const sourceIndex = sourceIndexOfVisible(visibleIndex);
    const item = getItems()?.[sourceIndex];
    if (!item) return;
    const displayTrigger = !binding.env.isEditMode;
    const mode: DialogMode = displayTrigger ? 'display' : 'edit';
    if (mode === 'display' && !props.previewInDisplay) return;
    openDialog(mode, sourceIndex, item);
    return;
  }
  if (binding.env.isEditMode) return;
  const visibleIndex = Number(payload?.rowIndex);
  const fromIndex =
    Number.isFinite(visibleIndex) && visibleIndex >= 0 ? tableRows.value[visibleIndex] : undefined;
  const row = (fromIndex as Record<string, unknown> | undefined) ?? relationTableRowRecord(payload);
  displayOpen.tryOpenRow(row ?? null);
}

const dialogVisible = ref(false);
const dialogMode = ref<DialogMode>('create');
const dialogIndex = ref(-1);
const dialogDraft = ref<Record<string, any>>({});
const dialogFormKey = ref(0);
/** Keep Cancel confirming after rejected-discard remount (dirty values become create baseline). */
const dialogForceDirty = ref(false);
const dialogFormRef = ref<(ChoyFormDialogViewApi & { getFormData?: () => unknown }) | null>(null);
const dialogRegisteredFormApis = new Map<string, FormChildSubmitApi>();
const activeDialogFormToken = ref<string | null>(null);
const dialogFormMode = computed(() => (dialogMode.value === 'display' ? 'display' : 'create'));
const dialogTitleText = computed(() => {
  if (dialogMode.value === 'create') return effectiveCreateDialogTitle.value;
  if (dialogMode.value === 'edit') return effectiveEditDialogTitle.value;
  return effectiveDisplayDialogTitle.value;
});

const { embeddedFormChrome, cancelHandler } = useChoyFormDialogShell({
  onClose: () => {
    dialogVisible.value = false;
  },
  formViewRef: dialogFormRef,
  skipFormCancel: () => dialogMode.value === 'display',
});

/**
 * Footer Cancel: close the edit Dialog before discard confirm when dirty
 * (same stacking rule as Delete). Clean drafts close without a prompt.
 */
async function handleDialogFooterCancel() {
  if (dialogMode.value === 'display') {
    dialogVisible.value = false;
    return;
  }

  const formRef = dialogFormRef.value;
  const registered = getRegisteredDialogFormApi();
  const safeIsDirty = (api: { isDirty?: () => boolean } | null | undefined): boolean => {
    if (typeof api?.isDirty !== 'function') return false;
    try {
      return api.isDirty();
    } catch {
      return true;
    }
  };
  const dirty = dialogForceDirty.value || safeIsDirty(registered) || safeIsDirty(formRef);

  if (!dirty) {
    if (
      typeof registered?.isDirty !== 'function' &&
      typeof formRef?.isDirty !== 'function' &&
      formRef?.cancel
    ) {
      await formRef.cancel();
      return;
    }
    dialogVisible.value = false;
    return;
  }

  const mode = dialogMode.value;
  const index = dialogIndex.value;
  const reopenDraft = deepClonePreserve(
    ((registered?.getFormData?.() ?? formRef?.getFormData?.()) as Record<string, any>) ||
      dialogDraft.value ||
      {},
  );
  dialogVisible.value = false;
  await nextTick();

  try {
    await confirmChoyAction(
      _t('You have unsaved changes. Discard them?'),
      _t('Unsaved changes'),
      {
        confirmText: _t('Discard'),
        cancelText: _t('Cancel'),
        destructive: true,
      },
    );
  } catch {
    openDialog(mode, index, reopenDraft);
    dialogForceDirty.value = true;
  }
}

/** Merge dialog chrome with host formViewProps (host wins on key clash). */
const dialogFormBind = computed(() => ({
  ...embeddedFormChrome,
  ...(props.formViewProps || {}),
  ...(dialogForceDirty.value ? { dirty: true as const } : {}),
}));

provide(FORM_CHILD_SUBMIT_API_REGISTER_KEY, (registration: FormChildSubmitApiRegistration) => {
  const token = String(registration?.token || '').trim();
  if (!token) return;

  if (registration.api) {
    dialogRegisteredFormApis.set(token, registration.api);
    activeDialogFormToken.value = token;
    return;
  }

  const isActive = activeDialogFormToken.value === token;
  dialogRegisteredFormApis.delete(token);
  if (isActive) {
    const lastToken = Array.from(dialogRegisteredFormApis.keys()).pop() || null;
    activeDialogFormToken.value = lastToken;
  }
});
provide<boolean>(FORM_EMBEDDED_CONTEXT_KEY, true);

function getRegisteredDialogFormApi(): FormChildSubmitApi | null {
  const token = activeDialogFormToken.value;
  if (!token) return null;
  return dialogRegisteredFormApis.get(token) || null;
}

function openDialog(mode: DialogMode, index: number, item: any) {
  dialogForceDirty.value = false;
  dialogMode.value = mode;
  dialogIndex.value = index;
  dialogDraft.value = deepClonePreserve((item || {}) as any);
  dialogRegisteredFormApis.clear();
  activeDialogFormToken.value = null;
  dialogFormKey.value += 1;
  dialogVisible.value = true;
}

async function handleDialogRemove() {
  if (dialogMode.value !== 'edit') return;
  const index = dialogIndex.value;
  if (index < 0) return;
  const item = getItems()[index];
  if (!item) return;

  const formRef = dialogFormRef.value;
  const registered = getRegisteredDialogFormApi();
  const reopenDraft = deepClonePreserve(
    ((registered?.getFormData?.() ?? formRef?.getFormData?.()) as Record<string, any>) ||
      dialogDraft.value ||
      item,
  );
  dialogVisible.value = false;
  await nextTick();

  const removed = await onRemove(index);
  if (!removed) {
    openDialog('edit', index, reopenDraft);
    dialogForceDirty.value = true;
  }
}

const dialogFormSubmitHandler: FormSubmitHandler<any> = async (ctx: FormSubmitHandlerContext<any>) => {
  return {
    handled: true,
    record: deepClonePreserve((ctx.formData || {}) as any),
    skipSuccessMessage: true,
  };
};

async function handleDialogSubmit() {
  if (dialogMode.value === 'display') {
    dialogVisible.value = false;
    return;
  }

  const formRef = getRegisteredDialogFormApi() || dialogFormRef.value;
  if (!formRef?.submit) {
    const payload = (formRef?.getFormData?.() as Record<string, any>) || dialogDraft.value;
    handleDialogSave(payload);
    return;
  }

  const submitResult = await formRef.submit();
  if (submitResult && typeof submitResult === 'object' && 'ok' in submitResult) {
    const outcome = submitResult as FormSubmitOutcome<any>;
    if (!outcome.ok) return;
    const payload = (outcome.record || outcome.formData || dialogDraft.value || {}) as Record<string, any>;
    handleDialogSave(payload);
    return;
  }

  if (submitResult === false) return;
  const payload = (formRef.getFormData?.() as Record<string, any>) || dialogDraft.value;
  handleDialogSave(payload);
}

function handleDialogSave(payload?: Record<string, any>) {
  if (dialogMode.value === 'display') {
    dialogVisible.value = false;
    return;
  }

  // Overlay edited fields onto the draft so unshown keys such as tree-leaf scope ids survive.
  const nextItem = deepClonePreserve({
    ...((dialogDraft.value || {}) as Record<string, any>),
    ...(((payload || dialogDraft.value || {}) as any) || {}),
  });
  const existingRowKey = readRowKeySeed(nextItem) ?? readRowKeySeed(dialogDraft.value);
  defineHiddenRowKey(nextItem, '__rowKey', existingRowKey ?? Math.random().toString(36).slice(2));

  if (dialogMode.value === 'create') {
    ensureArrayInitialized();
    insertItem(nextItem);
  } else if (dialogMode.value === 'edit' && dialogIndex.value >= 0) {
    const arr = [...(getItems() || [])];
    arr.splice(dialogIndex.value, 1, nextItem);
    (binding.fieldRef() as any).value = arr as any;
  }

  dialogVisible.value = false;
}

onMounted(() => {
  hydrateRowKeys();
});
watch(
  () => getItems().length,
  () => {
    hydrateRowKeys();
  },
);
</script>

<style scoped>
.choy-o2m-list--dialog :deep([role='row']),
.choy-o2m-list--openable :deep([role='row']) {
  cursor: pointer;
}
</style>
