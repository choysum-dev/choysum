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
    :vColumnProps="vColumnProps"
    :toView="toView"
    :fromView="fromView"
    :required="required"
    :readonly="readonly"
    :visible="visible"
    :cellVisible="cellVisible"
    :renderMode="renderMode"
    :showInlineError="showInlineError"
    :inline-error-space="inlineErrorSpace"
    :label-for-control="showRelationPicker"
  >
    <template #edit="{ fieldValue, record, inputId, inputName, labelId, describedBy, invalid}">
      <div
        class="w-full"
        :style="{ width: width || '100%' }"
        :aria-labelledby="showRelationPicker ? undefined : labelId"
      >
        <RelationCombobox
          v-if="showRelationPicker"
          :id="inputId"
          :name="inputName"
          :aria-describedby="describedBy || undefined"
          :aria-invalid="invalid ? 'true' : undefined"
          :model-value="comboboxId(fieldValue().value)"
          :selected-option="selectedOptionFor(fieldValue().value)"
          :search="makeRelationSearch(record)"
          :search-key="relationSearchKey"
          :clearable="clearable"
          :placeholder="effectivePlaceholder"
          :page-size="pageSize"
          :search-more="Boolean(searchView)"
          @select="(opt) => onComboboxSelect(fieldValue, opt)"
          @search-more="(q) => onSearchMore(fieldValue, record, q)"
        >
          <template v-if="showNameCreateEntry" #footer>
            <div
              class="block w-full cursor-pointer select-none px-3 py-2 text-start text-sm text-primary transition-colors hover:bg-muted focus:outline-none focus-visible:bg-muted"
              role="button"
              tabindex="0"
              data-testid="choy-m2o-name-create"
              @click.stop="onNameCreate(fieldValue)"
              @keydown.enter.stop="onNameCreate(fieldValue)"
              @keydown.space.prevent.stop="onNameCreate(fieldValue)"
            >
              {{ nameCreateLabel }}
            </div>
          </template>
        </RelationCombobox>
        <ChoyManyToOneNestedForm
          v-if="showNestedForm"
          :form-view="formView"
          :form-view-props="formViewProps"
          :form-presentation="formPresentation"
          :relation-model-name="relationOpenTargetModel"
          :parent-value="fieldValue().value"
          :view-mode="binding.env?.viewMode || 'edit'"
          @update:parent-value="(row) => onNestedParentValue(fieldValue, row)"
        />
      </div>
    </template>
    <template #display="{ fieldValue }">
      <div class="w-full">
        <span
          v-if="showRelationPicker"
          class="choy-field-display-text break-all whitespace-normal p-0 leading-[inherit]"
          :class="
            isDisplayOpenable(fieldValue().value)
              ? 'choy-field-display-text--clickable cursor-pointer text-primary transition-colors hover:text-primary-dark focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-muted'
              : 'text-foreground'
          "
          :role="isDisplayOpenable(fieldValue().value) ? 'button' : undefined"
          :tabindex="isDisplayOpenable(fieldValue().value) ? 0 : undefined"
          @click="onDisplayValueClick(fieldValue().value as any, $event)"
          @keydown="onDisplayValueKeydown(fieldValue().value as any, $event)"
        >
          {{ getDisplayLabel(fieldValue().value as any) }}
        </span>
        <ChoyManyToOneNestedForm
          v-if="showNestedForm"
          :form-view="formView"
          :form-view-props="formViewProps"
          :form-presentation="formPresentation"
          :relation-model-name="relationOpenTargetModel"
          :parent-value="fieldValue().value"
          view-mode="display"
          disabled
        />
      </div>
    </template>
  </ChoyFieldBase>

  <ChoyDialog v-model:open="dialogVisible">
    <ChoyDialogContent
      class="choy-relation-picker-dialog flex max-h-[min(85vh,40rem)] w-[min(90vw,56rem)] max-w-[min(90vw,56rem)] flex-col gap-3 overflow-hidden"
      :style="{ width: typeof searchViewWidth === 'number' ? searchViewWidth + 'px' : searchViewWidth }"
    >
      <ChoyDialogHeader class="shrink-0 text-start">
        <ChoyDialogTitle>{{ effectiveSearchViewTitle }}</ChoyDialogTitle>
      </ChoyDialogHeader>
      <div class="choy-relation-picker-list min-h-[16rem] flex-1 overflow-hidden">
        <ChoyViewScope view-mode="display" :kind="'List'">
          <component
            v-if="dialogVisible && searchView && relationStore"
            :is="searchView"
            ref="searchViewRef"
            :store="relationStore"
            v-bind="listPickerChrome"
            :forced-condition="dialogEffectiveConditions"
            :relation-condition-source="dialogRelationConditionSource"
            @selection-change="onDialogSelectionChange"
          />
        </ChoyViewScope>
      </div>
      <ChoyDialogFooter class="mt-1 shrink-0">
        <ChoyButton type="button" variant="outline" @click="dialogVisible = false">{{ _t('Cancel') }}</ChoyButton>
        <ChoyButton type="button" @click="confirmPick">{{ _t('OK') }}</ChoyButton>
      </ChoyDialogFooter>
    </ChoyDialogContent>
  </ChoyDialog>
</template>

<style scoped>
  /* Wide List columns scroll inside the picker instead of clipping at the dialog edge. */
  .choy-relation-picker-list :deep([data-anchor='choy.list.table']) {
    overflow-x: auto;
  }
</style>

<script setup lang="ts" generic="T extends BaseModel, P extends FieldPath<T, ClientModel<BaseModel> | null | undefined>, V = FieldPathType<T, P>">
import { ref, computed, inject, provide, Ref, getCurrentInstance } from 'vue';
import {
  ChoyDialog,
  ChoyDialogContent,
  ChoyDialogFooter,
  ChoyDialogHeader,
  ChoyDialogTitle,
} from '@/web/web/components/layout/choyDialog';
import ChoyButton from '@/web/web/components/button/ChoyButton.vue';
import { ChoyMessage } from '../../composables/useChoyMessage';
import { RELATION_PICKER_CLOSE_KEY } from '@/web/web/components/field/relationPickerContext';
import type { RuleItem } from 'async-validator';
import type { BaseModel, FieldPath, FieldPathType, ClientModel, QueryCondition } from '@/core/rpc';
import { runWithLoading } from '@/core/web/client/loadingRegistry';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type { WritableComputedRef, Component } from 'vue';
import ChoyFieldBase, { type FieldStateExpr, type FormItemProps } from './ChoyFieldBase.vue';
import { useField } from '@/web/web/composables/useField';
import type { UseField } from '@/web/web/composables/useField';
import { buildRelationConditionSource } from '@/web/web/composables/relationalForField';
import { resetRelationPickerQueryState } from '@/web/web/query/state';
// Narrow aggregation types to count_distinct only.
import type { NarrowAggProp, NonNumericAggFns } from '@/web/web/composables/useField';
import ChoyViewScope from '@/web/web/components/view/ChoyViewScope.vue';
import type { SelectionExpose } from '@/web/web/components/view/listViewTypes';
import { useProvidedOnchange } from '@/web/web/composables/useOnchange';
import { choyListPickerChromeProps } from '@/web/web/composables/choyListPickerChrome';
import { createTranslate } from '@/web/web/i18n';
import type { ValueClickPayload } from '@/web/web/components/field/manyToOneTypes';
import { shouldShowNameCreateEntry } from '@/web/web/components/field/nameCreateVisibility';
import { runNameCreateQuickCreate, trimSearchKeyword } from '@/web/web/components/field/nameCreateQuickCreate';
import { usePermission } from '@/auth/web/composables/usePermission';
import { useRelationDisplayOpen } from '@/web/web/composables/useRelationDisplayOpen';
import RelationCombobox from '@/web/web/components/internal/RelationCombobox.vue';
import ChoyManyToOneNestedForm from './ChoyManyToOneNestedForm.vue';
import {
  mapNameSearchRows,
  type RelationOption,
} from '@/web/web/components/internal/relationComboboxHelpers';

const { _t } = createTranslate('web', { scope: 'web/components/field/ChoyManyToOneField' });

type RelationValue = Extract<V, { Id: any }>;

defineOptions({ name: 'ChoyManyToOneField', inheritAttrs: false });

type IsAny<T> = 0 extends 1 & T ? true : false;

const emit = defineEmits<{
  (e: 'value-click', payload: ValueClickPayload<any>): void;
}>();

const props = withDefaults(
  defineProps<{
    store?: ModelStore<T>;
    prop?: P | (IsAny<T> extends true ? string : never);
    binding?: UseField<T, V>;
    label?: string;
    rules?: RuleItem[];
    clearable?: boolean;
    placeholder?: string;
    pageSize?: number;
    formItemProps?: Partial<FormItemProps>;
    orientation?: 'horizontal' | 'vertical';
    vColumnProps?: Record<string, any>;
    selectProps?: Record<string, unknown>;
    width?: string;
    searchView?: Component;
    searchViewTitle?: string;
    searchViewWidth?: string | number;
    /** Nested editor for the related row. Writes back to the parent draft; does not save. */
    formView?: Component;
    formViewProps?: Record<string, unknown>;
    formPresentation?: 'inline' | 'dialog';

    /** Quick-create via NameCreate. Default false (opt-in); gated by create UI action. */
    allowCreate?: boolean;
    /** Target model write field for NameCreate; omit → BE uses Name. */
    nameField?: string;
    /** Override create UI action id; '' skips ACL. */
    createActionId?: string;

    required?: FieldStateExpr<T, V>;
    readonly?: FieldStateExpr<T, V>;
    visible?: FieldStateExpr<T, V>;
    cellVisible?: FieldStateExpr<T, V>;

    condition?: QueryCondition<any> | QueryCondition<any>[];

    strategy?: 'live' | 'idle' | 'blur';
    idleDelay?: number;
    commitOnBlur?: boolean;
    // Only count_distinct is supported for foreign-key Id deduplication.
    agg?: NarrowAggProp<NonNumericAggFns>;
    // Added render mode and inline error support.
    renderMode?: 'auto' | 'form' | 'table' | 'inline';
    showInlineError?: boolean;
    /** collapse | reserve | overlay; forwarded to ChoyFieldBase. */
    inlineErrorSpace?: 'collapse' | 'reserve' | 'overlay';
    valueClickable?: boolean | 'auto';
  }>(),
  {
    rules: () => [],
    clearable: true,
    placeholder: '',
    pageSize: 20,
    formItemProps: () => ({}),
    vColumnProps: () => ({}),
    selectProps: () => ({}),
    width: '100%',
    searchViewTitle: '',
    searchViewWidth: '70%',
    formView: undefined,
    formViewProps: () => ({}),
    formPresentation: 'inline',
    allowCreate: false,
    required: false,
    readonly: false,
    visible: true,
    cellVisible: true,
    condition: undefined,
    strategy: 'idle',
    idleDelay: 180,
    commitOnBlur: true,
    renderMode: 'auto',
    showInlineError: false,
    valueClickable: 'auto',
  }
);

const effectivePlaceholder = computed(() => props.placeholder || _t('Please select...'));
const effectiveSearchViewTitle = computed(() => props.searchViewTitle || _t('Select record'));
const showNestedForm = computed(() => !!props.formView);
/** Inline nested forms replace the picker; dialog nested forms keep it. */
const showRelationPicker = computed(
  () => !showNestedForm.value || props.formPresentation === 'dialog',
);

const binding = (props.binding ??
  useField<T, P, V>({
    store: props.store as ModelStore<T>,
    prop: props.prop as P,
    // Forward agg to useField.
    agg: props.agg,
  })) as UseField<T, V>;
const relationStore = binding.relationStore as ModelStore<any> | undefined;
binding.registerFields(`${binding.prop}.DisplayName`);

const toView = (raw: any) => (raw ?? null) as V | null;
const fromView = (v: V | null) => (v ?? null) as any;

const searchQuery = ref('');
const isSearching = computed(() => trimSearchKeyword(searchQuery.value).length > 0);
const vm = getCurrentInstance();

const { canAction } = usePermission();
const showNameCreateEntry = computed(() =>
  shouldShowNameCreateEntry({
    allowCreate: props.allowCreate === true,
    hasKeyword: isSearching.value,
    relationQualifiedName: relationStore?.fullModelName,
    createActionId: props.createActionId,
    canAction,
  })
);
const nameCreateLabel = computed(() => _t('Create "%s"', trimSearchKeyword(searchQuery.value)));
const creatingName = ref(false);

async function onNameCreate(getter: () => WritableComputedRef<V | null>) {
  await runNameCreateQuickCreate({
    busy: creatingName,
    store: relationStore,
    keyword: searchQuery.value,
    nameField: props.nameField,
    failedMessage: _t('Create failed'),
    onError: message => ChoyMessage.error(message),
    onSuccess: row => {
      onUpdate(getter, row as V);
      searchQuery.value = '';
    },
  });
}

const relationOpenTargetModel = computed(
  () =>
    String(
      (relationStore as { fullModelName?: string } | undefined)?.fullModelName ||
        (binding.meta as { relationModel?: string } | undefined)?.relationModel ||
        '',
    ).trim() || null,
);
const { isValueClickable, hasValueClickListener, tryOpenRelated } = useRelationDisplayOpen({
  targetModel: relationOpenTargetModel,
  valueClickable: () => (props.valueClickable === 'auto' ? undefined : props.valueClickable),
});

function asRelationValue(item: any): RelationValue | null {
  if (!item || typeof item !== 'object') return null;
  if (!('Id' in item)) return null;
  return item as RelationValue;
}

function comboboxId(val: any): string | null {
  const id = val?.Id;
  if (id == null) return null;
  const s = String(id).trim();
  return s || null;
}

function selectedOptionFor(val: any): RelationOption | null {
  const id = comboboxId(val);
  if (!id) return null;
  return { id, label: getDisplayLabel(val), raw: val };
}

function getDisplayId(val: any): string {
  const id = val?.Id;
  if (id == null) return '';
  return String(id).trim();
}

/** Button semantics only when the display value has a non-empty id. */
function isDisplayOpenable(val: any): boolean {
  return isValueClickable.value && !!getDisplayId(val);
}

function getDisplayLabel(val: any): string {
  if (!val || typeof val !== 'object') return '';
  if (val.DisplayName != null) return String(val.DisplayName);
  if (val.Name != null) return String(val.Name);
  if (val.Title != null) return String(val.Title);
  const label = val.Code ?? val.Id;
  return label == null ? '' : String(label);
}

function onDisplayValueClick(val: any, event: MouseEvent) {
  if (!isValueClickable.value) return;
  const id = getDisplayId(val);
  if (!id) return;
  const item = val && typeof val === 'object' ? val : null;
  emit('value-click', { id, item, label: getDisplayLabel(val), source: 'display', event });
  if (hasValueClickListener.value) return;
  tryOpenRelated(id, item as Record<string, unknown> | null);
}

function onDisplayValueKeydown(val: any, event: KeyboardEvent) {
  if (!isValueClickable.value) return;
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  const id = getDisplayId(val);
  if (!id) return;
  const item = val && typeof val === 'object' ? val : null;
  emit('value-click', { id, item, label: getDisplayLabel(val), source: 'display', event });
  if (hasValueClickListener.value) return;
  tryOpenRelated(id, item as Record<string, unknown> | null);
}

const onchangeCtrl = useProvidedOnchange();
// Use the cumulative onchange result injected by FormView.
const lastOnchangeResult = inject<Ref<any | null>>('lastOnchangeResult', ref(null));

function toArray<T>(v: T | T[] | undefined | null): T[] {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

const externalConditions = computed<QueryCondition<any>[]>(() => toArray(props.condition));

/** Include domain fingerprints so RelationCombobox memo does not reuse a wrong NameSearch page. */
const relationSearchKey = computed(() => {
  const store =
    (relationStore as any)?.storeId || relationStore?.fullModelName || '';
  let domainKey = '';
  try {
    domainKey = JSON.stringify({
      c: externalConditions.value,
      o: lastOnchangeResult.value?.condition ?? null,
    });
  } catch {
    domainKey = '';
  }
  return `${store}:${String(binding.prop)}:${domainKey}`;
});

// Read the root record through the injected form-root only.
const rootRecord = computed<any>(() => binding.recordRef().value as any);

const baseField = computed(() => String(binding.prop));
const segs = computed(() => baseField.value.split('.').filter(Boolean));
const leafField = computed(() => segs.value[segs.value.length - 1]);
const chainBeforeLeaf = computed(() => segs.value.slice(0, segs.value.length - 1));

function normalizeRowRef(rowRef: any): any | null {
  try {
    if (!rowRef) return null;
    if (typeof rowRef === 'function') {
      const v = rowRef();
      return v && typeof v === 'object' && 'value' in v ? (v as any).value : v;
    }
    if (typeof rowRef === 'object' && 'value' in rowRef) return (rowRef as any).value;
    return rowRef;
  } catch {
    return null;
  }
}

type LevelSel = { key: string; id?: string; idx?: number };
function findSelectorsChain(root: any, chain: string[], targetId: string | number | null | undefined): LevelSel[] | null {
  if (!root || !Array.isArray(chain) || !chain.length || targetId == null) return null;
  const sid = String(targetId);

  function dfs(node: any, depth: number, acc: LevelSel[]): LevelSel[] | null {
    if (depth >= chain.length) return null;
    const key = chain[depth];
    const slot = node?.[key];

    if (Array.isArray(slot)) {
      for (let i = 0; i < slot.length; i++) {
        const row = slot[i];
        const nextAcc = acc.concat([{ key, id: row?.Id != null ? String(row.Id) : undefined, idx: i }]);
        if (depth === chain.length - 1) {
          if (row && String(row?.Id ?? '') === sid) return nextAcc;
        } else {
          const hit = dfs(row, depth + 1, nextAcc);
          if (hit) return hit;
        }
      }
      return null;
    }

    if (slot && typeof slot === 'object') {
      return dfs(slot, depth + 1, acc);
    }

    return null;
  }

  return dfs(root, 0, []);
}

function buildFullChainKeys(row: any): string[] {
  const out: string[] = [];
  const leaf = leafField.value;
  const chain = chainBeforeLeaf.value;
  if (!rootRecord.value || !chain.length) return out;

  const rowId = row?.Id ?? null;
  const selChain = findSelectorsChain(rootRecord.value, chain, rowId);
  if (!selChain) return out;

  const idPath = selChain.map(s => (s.id != null ? `${s.key}(id=${s.id})` : s.idx != null ? `${s.key}[${s.idx}]` : s.key)).join('.') + `.${leaf}`;
  out.push(idPath);

  const idxPath = selChain.map(s => (s.idx != null ? `${s.key}[${s.idx}]` : s.id != null ? `${s.key}(id=${s.id})` : s.key)).join('.') + `.${leaf}`;
  if (idxPath !== idPath) out.push(idxPath);

  return out;
}

function buildLastLevelKeys(row: any): string[] {
  const out: string[] = [];
  const leaf = leafField.value;
  const chain = chainBeforeLeaf.value;
  if (!chain.length) return out;

  const lastIdx = chain.length - 1;
  const lastKey = chain[lastIdx];
  const head = chain.slice(0, lastIdx).join('.');
  const headDot = head ? head + '.' : '';

  const rowId = row?.Id ?? null;
  if (rowId != null) out.push(`${headDot}${lastKey}(id=${String(rowId)}).${leaf}`);

  let idx: number | null = null;
  try {
    let node: any = rootRecord.value;
    for (let i = 0; i < lastIdx; i++) {
      node = node?.[chain[i]];
      if (Array.isArray(node)) {
        node = null;
        break;
      }
    }
    const arr = Array.isArray(node?.[lastKey]) ? (node[lastKey] as any[]) : Array.isArray(node) ? (node as any[]) : null;
    if (arr) {
      const idStr = rowId != null ? String(rowId) : null;
      const pos = idStr != null ? arr.findIndex(x => String(x?.Id ?? '') === idStr) : arr.findIndex(x => x === row);
      if (pos >= 0) idx = pos;
    }
  } catch {}
  if (idx != null) out.push(`${headDot}${lastKey}[${idx}].${leaf}`);

  return out;
}

function pickOnchangeConditions(rowRef?: any): QueryCondition<any>[] {
  const raw = lastOnchangeResult.value?.condition || [];
  if (!Array.isArray(raw) || !raw.length) return [];

  const chain = chainBeforeLeaf.value;
  if (!chain.length) {
    const key = baseField.value;
    return raw
      .filter((c: any) => c && c.field === key)
      .map((c: any) => c.condition)
      .filter(Boolean);
  }

  const row = normalizeRowRef(rowRef);
  if (!row) return [];
  const keys = new Set<string>([...buildFullChainKeys(row), ...buildLastLevelKeys(row)]);
  if (!keys.size) return [];
  return raw
    .filter((c: any) => c && typeof c.field === 'string' && keys.has(c.field))
    .map((c: any) => c.condition)
    .filter(Boolean);
}


const listPickerChrome = choyListPickerChromeProps({ selectionMode: 'single' });
const dialogVisible = ref(false);
provide(RELATION_PICKER_CLOSE_KEY, () => {
  dialogVisible.value = false;
});
const searchViewRef = ref<SelectionExpose<any> | null>(null);
const pendingTarget = ref<null | (() => WritableComputedRef<V | null>)>(null);
const dialogRowRef = ref<any | null>(null);

const dialogEffectiveConditions = computed<QueryCondition<any> | []>(() => {
  const parts: QueryCondition<any>[] = [...externalConditions.value, ...pickOnchangeConditions(dialogRowRef.value)];
  if (parts.length === 0) return [] as any;
  if (parts.length === 1) return parts[0] as any;
  return { And: parts } as any;
});

/** Same source as NameSearch so Search more List applies field meta `condition`. */
const dialogRelationConditionSource = computed(() => {
  return buildRelationConditionSource(props.store as any, binding.prop).relationConditionSource;
});

async function relationSearch(query: string, opts: { limit: number }, recordRef?: any): Promise<RelationOption[]> {
  searchQuery.value = query ?? '';
  const parts: QueryCondition<any>[] = [];
  parts.push(...externalConditions.value);
  parts.push(...pickOnchangeConditions(recordRef));

  const final: QueryCondition<any> | [] = parts.length === 0 ? ([] as any) : parts.length === 1 ? parts[0] : ({ And: parts } as any);

  const result = await runWithLoading({ silent: true }, async () =>
    relationStore?.NameSearch(String(query ?? '').trim(), final as any, {
      fields: ['Id', 'DisplayName'],
      limit: opts.limit ?? props.pageSize ?? 20,
      ...buildRelationConditionSource(props.store as any, binding.prop),
    }),
  );

  return mapNameSearchRows((result as V[] | undefined) ?? []);
}

function makeRelationSearch(recordRef?: any) {
  return (query: string, opts: { limit: number }) => relationSearch(query, opts, recordRef);
}

function onUpdate(getter: () => WritableComputedRef<V | null>, v: V | null) {
  getter().value = (v ?? null) as any;
}

function onNestedParentValue(getter: () => WritableComputedRef<V | null>, row: Record<string, unknown> | null) {
  getter().value = (row ?? null) as any;
}

function onComboboxSelect(getter: () => WritableComputedRef<V | null>, opt: RelationOption | null) {
  if (!opt) {
    onUpdate(getter, null);
    searchQuery.value = '';
    return;
  }
  const raw = opt.raw;
  if (raw && typeof raw === 'object' && asRelationValue(raw)) {
    onUpdate(getter, raw as V);
  } else {
    onUpdate(getter, { Id: opt.id, DisplayName: opt.label } as V);
  }
  searchQuery.value = '';
}

function onSearchMore(
  target: () => WritableComputedRef<V | null>,
  recordRef: any,
  query: string
) {
  searchQuery.value = query ?? '';
  openSearchDialog(target, recordRef);
}

function openSearchDialog(target?: () => WritableComputedRef<V | null>, recordRef?: any) {
  if (!relationStore) return;
  resetRelationPickerQueryState(relationStore as any);
  pendingTarget.value = target ?? null;
  dialogRowRef.value = recordRef ?? null;
  dialogVisible.value = true;
}

async function confirmPick() {
  try {
    const expose = searchViewRef.value as any;
    const unwrap = (v: any) => (v && typeof v === 'object' && 'value' in v ? v.value : v);
    const selFromSingle = unwrap(expose?.selectedItem);
    const selFromMulti = unwrap(expose?.selectedItems);
    const sel = selFromSingle ?? (Array.isArray(selFromMulti) ? selFromMulti[0] : null);
    const selId = sel?.Id;
    if (!selId) {
      dialogVisible.value = false;
      return;
    }
    const record = sel as V;
    const setter = pendingTarget.value;
    if (setter) setter().value = record as any;
  } finally {
    dialogVisible.value = false;
  }
}

/** Click-to-select in Search more: apply the row and close (OK remains a fallback). */
function onDialogSelectionChange(payload: { rows?: unknown[]; ids?: string[] }) {
  const ids = Array.isArray(payload?.ids) ? payload.ids : [];
  if (!ids.length) return;
  void confirmPick();
}
</script>

