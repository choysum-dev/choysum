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
              : getDisplayId(fieldValue().value) && displayLabelFor(fieldValue().value)
                ? 'text-foreground'
                : 'text-muted-foreground'
          "
          :role="isDisplayOpenable(fieldValue().value) ? 'button' : undefined"
          :tabindex="isDisplayOpenable(fieldValue().value) ? 0 : undefined"
          @click="onDisplayValueClick(fieldValue().value as any, $event)"
          @keydown="onDisplayValueKeydown(fieldValue().value as any, $event)"
        >
          {{ displayLabelFor(fieldValue().value) }}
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

<script setup lang="ts" generic="T extends BaseModel, P extends FieldPath<T, string | null | undefined>, V = FieldPathType<T, P>">
import { ref, shallowRef, computed, inject, provide, Ref, watch, getCurrentInstance } from 'vue';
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
import { createModelStore } from '@/web/web/stores/registry';
import type { WritableComputedRef, Component } from 'vue';
import ChoyFieldBase, { type FieldStateExpr, type FormItemProps } from './ChoyFieldBase.vue';
import { useField } from '@/web/web/composables/useField';
import type { UseField } from '@/web/web/composables/useField';
import type { NarrowAggProp, NonNumericAggFns } from '@/web/web/composables/useField';
import { buildRelationConditionSource } from '@/web/web/composables/relationalForField';
import { resetRelationPickerQueryState } from '@/web/web/query/state';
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

const { _t } = createTranslate('web', { scope: 'web/components/field/ChoyManyToOneIdField' });

type OptionType = { value: V; label: string };

defineOptions({ name: 'ChoyManyToOneIdField', inheritAttrs: false });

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
    agg?: NarrowAggProp<NonNumericAggFns>;
    renderMode?: 'auto' | 'form' | 'table' | 'inline';
    showInlineError?: boolean;
    /** collapse | reserve | overlay; forwarded to ChoyFieldBase. */
    inlineErrorSpace?: 'collapse' | 'reserve' | 'overlay';
    valueClickable?: boolean | 'auto';

    // Ref-specific props.
    targetModel?: string;
    /** Display-mode text when the id is empty (e.g. audit Actor → System). */
    emptyDisplay?: string;
  }>(),
  {
    rules: () => [],
    clearable: true,
    placeholder: '',
    emptyDisplay: '',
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
const showNestedForm = computed(() => !!props.formView);
/** Inline nested forms replace the picker; dialog nested forms keep it. */
const showRelationPicker = computed(
  () => !showNestedForm.value || props.formPresentation === 'dialog',
);
const effectiveSearchViewTitle = computed(() => props.searchViewTitle || _t('Select record'));

const binding = (props.binding ??
  useField<T, P, V>({
    store: props.store as ModelStore<T>,
    prop: props.prop as P,
    agg: props.agg,
  })) as UseField<T, V>;
binding.registerFields(`${binding.prop}.DisplayName`);

// Resolve the relation store dynamically.
const relationStore = computed(() => {
  if (binding.relationStore) return binding.relationStore as ModelStore<any>;

  const target = props.targetModel || binding.meta?.relationModel;
  if (target) {
    try {
      return createModelStore(target);
    } catch (e) {
      console.warn(`[ChoyManyToOneIdField] Failed to create store for model '${target}'`, e);
    }
  }
  return undefined;
});

const toView = (raw: any) => (raw ?? null) as V | null;
const fromView = (v: V | null) => (v ?? null) as any;

const options = shallowRef<OptionType[]>([]);
const searchQuery = ref('');
const isSearching = computed(() => trimSearchKeyword(searchQuery.value).length > 0);
const vm = getCurrentInstance();

const { canAction } = usePermission();
const showNameCreateEntry = computed(() =>
  shouldShowNameCreateEntry({
    allowCreate: props.allowCreate === true,
    hasKeyword: isSearching.value,
    relationQualifiedName: relationStore.value?.fullModelName,
    createActionId: props.createActionId,
    canAction,
  })
);
const nameCreateLabel = computed(() => _t('Create "%s"', trimSearchKeyword(searchQuery.value)));
const creatingName = ref(false);

async function onNameCreate(getter: () => WritableComputedRef<V | null>) {
  await runNameCreateQuickCreate({
    busy: creatingName,
    store: relationStore.value,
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
      relationStore.value?.fullModelName ||
        (binding.meta as { relationModel?: string } | undefined)?.relationModel ||
        props.targetModel ||
        '',
    ).trim() || null,
);
const { isValueClickable, hasValueClickListener, tryOpenRelated } = useRelationDisplayOpen({
  targetModel: relationOpenTargetModel,
  valueClickable: () => (props.valueClickable === 'auto' ? undefined : props.valueClickable),
});

function labelFromRecord(item: any): string {
  if (!item || typeof item !== 'object') return '';
  for (const key of ['DisplayName', 'Name', 'Title', 'Code'] as const) {
    const v = item[key];
    if (v != null && String(v).trim()) return String(v);
  }
  return '';
}

function toOption(item: V): OptionType {
  return { value: item, label: labelFromRecord(item) };
}

function upsertOption(item?: V | null) {
  if (!item) return;
  // Guard against unexpected string ids for extra robustness.
  if (typeof item !== 'object') return;

  const idx = options.value.findIndex(o => (o.value as any).Id === (item as any).Id);
  const opt = toOption(item);
  // Replace the array so shallowRef watchers / display labels re-render.
  const next = options.value.slice();
  if (idx >= 0) next.splice(idx, 1, opt);
  else next.unshift(opt);
  options.value = next;
}

function comboboxId(val: any): string | null {
  if (!val) return null;
  if (typeof val === 'object') {
    const id = val.Id;
    if (id == null) return null;
    const s = String(id).trim();
    return s || null;
  }
  if (typeof val === 'string') {
    const s = val.trim();
    return s || null;
  }
  return null;
}

function selectedOptionFor(val: any): RelationOption | null {
  const id = comboboxId(val);
  if (!id) return null;
  return {
    id,
    label: getDisplayLabel(val) || unresolvedIdLabel(id) || id,
    raw: typeof val === 'object' ? val : resolveDisplayItem(val),
  };
}

const hydratingIds = new Set<string>();
const hydrateAttemptedIds = new Set<string>();
/** Bumps after hydrate so cells re-render without treating Sets as reactive. */
const hydrateEpoch = ref(0);

/** Table/O2M cells read row values via fieldRefOf; setup watch only sees form-level fieldRef. */
function ensureHydrated(id: string): void {
  const key = String(id || '').trim();
  if (!key || !relationStore.value || typeof relationStore.value.Browse !== 'function') return;
  const opt = options.value.find(o => String((o.value as any)?.Id ?? '') === key);
  if (opt?.label) return;
  if (hydratingIds.has(key) || hydrateAttemptedIds.has(key)) return;
  hydratingIds.add(key);
  relationStore.value
    .Browse(key, ['Id', 'DisplayName'] as any)
    .then((res: any) => {
      if (res) upsertOption(res);
    })
    .catch(() => {})
    .finally(() => {
      hydratingIds.delete(key);
      hydrateAttemptedIds.add(key);
      hydrateEpoch.value += 1;
    });
}

/** Raw id after hydrate fails; blank while a Browse is still in flight. */
function unresolvedIdLabel(id: string): string {
  void hydrateEpoch.value;
  const key = String(id || '').trim();
  if (!key) return '';
  if (hydratingIds.has(key)) return '';
  if (
    !hydrateAttemptedIds.has(key) &&
    relationStore.value &&
    typeof relationStore.value.Browse === 'function'
  ) {
    return '';
  }
  return key;
}

// Enhanced display-label resolution.
function getDisplayLabel(val: any): string {
  if (!val) return '';
  if (typeof val === 'object') {
    const fromRecord = labelFromRecord(val);
    if (fromRecord) return fromRecord;
    const id = val.Id == null ? '' : String(val.Id).trim();
    if (id) {
      const opt = options.value.find(o => String((o.value as any)?.Id ?? '') === id);
      if (opt?.label) return opt.label;
      ensureHydrated(id);
    }
    return '';
  }

  // Handle bare id strings.
  if (typeof val === 'string') {
    const id = val.trim();
    if (!id) return '';
    // Prefer a non-empty option label; empty labels must not hide the raw id.
    const opt = options.value.find(o => String((o.value as any)?.Id ?? '') === id);
    if (opt?.label) return opt.label;
    // Hydrate from the value this cell actually renders; callers decide the id fallback.
    ensureHydrated(id);
    return '';
  }

  return '';
}

/** Display label, unresolved id after hydrate, or emptyDisplay when the relation id is unset. */
function displayLabelFor(val: any): string {
  const label = getDisplayLabel(val);
  if (label) return label;
  const id = getDisplayId(val);
  if (id) return unresolvedIdLabel(id);
  const fallback = typeof props.emptyDisplay === 'string' ? props.emptyDisplay.trim() : '';
  return fallback;
}

function getDisplayId(val: any): string {
  if (!val) return '';
  if (typeof val === 'object') {
    const id = val.Id;
    return id == null ? '' : String(id).trim();
  }
  if (typeof val === 'string') return val.trim();
  return '';
}

/** Button semantics only when the display value has a non-empty id. */
function isDisplayOpenable(val: any): boolean {
  return isValueClickable.value && !!getDisplayId(val);
}

function resolveDisplayItem(val: any): any | null {
  if (val && typeof val === 'object') return val;
  if (typeof val === 'string') {
    const opt = options.value.find(o => String((o.value as any)?.Id ?? '') === val);
    return opt?.value || null;
  }
  return null;
}

function onDisplayValueClick(val: any, event: MouseEvent) {
  if (!isValueClickable.value) return;
  const id = getDisplayId(val);
  if (!id) return;
  const item = resolveDisplayItem(val);
  emit('value-click', { id, item, label: displayLabelFor(val), source: 'display', event });
  if (hasValueClickListener.value) return;
  tryOpenRelated(id, item as Record<string, unknown> | null);
}

function onDisplayValueKeydown(val: any, event: KeyboardEvent) {
  if (!isValueClickable.value) return;
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  const id = getDisplayId(val);
  if (!id) return;
  const item = resolveDisplayItem(val);
  emit('value-click', { id, item, label: displayLabelFor(val), source: 'display', event });
  if (hasValueClickListener.value) return;
  tryOpenRelated(id, item as Record<string, unknown> | null);
}

// Cross-app: load DisplayName via relation store into local options only (do not rewrite draft).
// Nested O2M cells can mount before useField resolves relationStore; retry when the store appears.
watch(
  [() => binding.fieldRef().value, relationStore],
  ([val]) => {
    if (!relationStore.value || !val) return;
    const id =
      typeof val === 'string'
        ? val.trim()
        : typeof val === 'object' && val
          ? String((val as any).Id ?? '').trim()
          : '';
    if (!id) return;
    // Skip when DisplayName is on the value, or options already have a non-empty label.
    if (typeof val === 'object' && String((val as any).DisplayName ?? '').trim()) return;
    const label = getDisplayLabel(val);
    if (label) return;

    ensureHydrated(id);
  },
  { immediate: true }
);

const onchangeCtrl = useProvidedOnchange();
const lastOnchangeResult = inject<Ref<any | null>>('lastOnchangeResult', ref(null));

function toArray<T>(v: T | T[] | undefined | null): T[] {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

const externalConditions = computed<QueryCondition<any>[]>(() => toArray(props.condition));

/** Include domain fingerprints so RelationCombobox memo does not reuse a wrong NameSearch page. */
const relationSearchKey = computed(() => {
  const store = relationStore.value?.storeId || relationStore.value?.fullModelName || '';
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
    relationStore.value?.NameSearch(String(query ?? '').trim(), final as any, {
      fields: ['Id', 'DisplayName'],
      limit: opts.limit ?? props.pageSize ?? 20,
      ...buildRelationConditionSource(props.store as any, binding.prop),
    }),
  );

  const rows = ((result as V[] | undefined) ?? []) as V[];
  for (const row of rows) {
    if (row && typeof row === 'object') upsertOption(row);
  }
  return mapNameSearchRows(rows);
}

function makeRelationSearch(recordRef?: any) {
  return (query: string, opts: { limit: number }) => relationSearch(query, opts, recordRef);
}

function onNestedParentValue(getter: () => WritableComputedRef<V | null>, row: Record<string, unknown> | null) {
  getter().value = (row ?? null) as any;
}

function onUpdate(getter: () => WritableComputedRef<V | null>, v: V | null) {
  getter().value = (v ?? null) as any;
  if (v) upsertOption(v);
}

function onComboboxSelect(getter: () => WritableComputedRef<V | null>, opt: RelationOption | null) {
  if (!opt) {
    onUpdate(getter, null);
    searchQuery.value = '';
    return;
  }
  const raw = opt.raw;
  if (raw && typeof raw === 'object') {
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
  if (!relationStore.value) return;
  resetRelationPickerQueryState(relationStore.value as any);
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
    upsertOption(record);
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

