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
    :required="required"
    :readonly="readonly"
    :visible="visible"
    :cellVisible="cellVisible"
    :renderMode="renderMode"
    :showInlineError="showInlineError"
    :inline-error-space="inlineErrorSpace"
  >
    <template #edit="{ inputId, inputName, describedBy, invalid }">
      <div class="choy-m2m-tags w-full" @keydown="handleKeydown">
        <div
          class="choy-m2m-tags__shell flex min-h-control w-full flex-wrap items-center gap-1 rounded-md border border-input bg-transparent px-2 py-1 shadow-xs"
          :class="[
            controlFocusWithinRing,
            invalid ? 'border-destructive ring-destructive/20' : undefined,
            !relationStore ? 'opacity-50' : undefined,
          ]"
          :style="{ width: width || '100%' }"
          data-testid="choy-m2m-tags-shell"
          @click="onShellClick"
        >
          <template v-for="item in editChipItems" :key="item.id">
            <span class="choy-m2m-tags__chip inline-flex items-center">
              <slot
                name="tag"
                :item="item.record"
                :label="item.label"
                :removable="tagClosable"
                :clickable="false"
              >
                <ChoyBadge variant="secondary" class="choy-m2m-tags__tag gap-1 pe-1 font-normal">
                  {{ item.label }}
                  <button
                    v-if="tagClosable"
                    type="button"
                    class="inline-flex size-3.5 shrink-0 cursor-pointer items-center justify-center appearance-none border-0 bg-transparent p-0 text-inherit opacity-70 hover:opacity-100"
                    :aria-label="_t('Remove')"
                    data-testid="choy-m2m-tag-remove"
                    @click.stop="removeChip(item.id)"
                  >
                    <X class="size-3" />
                  </button>
                </ChoyBadge>
              </slot>
            </span>
          </template>
          <ChoyBadge v-if="hiddenCount > 0" variant="secondary" class="choy-m2m-tags__tag font-normal">
            +{{ hiddenCount }}
          </ChoyBadge>
          <RelationCombobox
            ref="comboboxRef"
            v-model="addModel"
            class="choy-m2m-tags__select min-w-[8rem] flex-1"
            chrome="plain"
            :id="inputId"
            :name="inputName"
            :search="relationSearch"
            :search-key="relationSearchKey"
            :clearable="false"
            :placeholder="effectivePlaceholder"
            :page-size="suggestLimit"
            :disabled="!relationStore"
            :search-more="Boolean(searchList)"
            :aria-describedby="describedBy || undefined"
            :aria-invalid="invalid ? 'true' : undefined"
            @click.stop
            @select="onComboboxSelect"
            @search-more="onSearchMore"
          />
        </div>
        <div class="flex items-center justify-end gap-2 py-1.5">
          <slot name="suffix" />
          <div
            v-if="showNameCreateEntry"
            class="cursor-pointer text-xs text-primary"
            role="button"
            tabindex="0"
            data-testid="choy-m2m-name-create"
            @click.stop="onNameCreate"
            @keydown.enter.stop="onNameCreate"
            @keydown.space.prevent.stop="onNameCreate"
          >
            {{ nameCreateLabel }}
          </div>
        </div>
      </div>
    </template>

    <template #display>
      <div class="choy-m2m-tags choy-m2m-tags--display flex min-h-7 w-full flex-wrap items-center gap-1.5">
        <template v-if="displayItems.length">
          <template v-for="item in displayItems" :key="item.id">
            <span
              class="choy-m2m-tags__tag-hit inline-flex items-center"
              :class="{ 'choy-m2m-tags__tag-hit--clickable group cursor-pointer': isTagClickable }"
              :role="isTagClickable ? 'button' : undefined"
              :tabindex="isTagClickable ? 0 : undefined"
              @click="onDisplayTagClick(item, $event)"
              @keydown="onDisplayTagKeydown(item, $event)"
            >
              <slot name="tag" :item="item.record" :label="item.label" :removable="false" :clickable="isTagClickable">
                <ChoyBadge
                  :variant="isTagClickable ? 'default' : 'secondary'"
                  class="choy-m2m-tags__tag font-normal"
                  :class="{
                    'choy-m2m-tags__tag--primary border-primary bg-primary/10 text-primary group-hover:border-primary group-hover:bg-primary/15':
                      isTagClickable,
                  }"
                >{{ item.label }}</ChoyBadge>
              </slot>
            </span>
          </template>
          <ChoyBadge v-if="hiddenCount > 0" variant="secondary" class="choy-m2m-tags__tag font-normal">
            +{{ hiddenCount }}
          </ChoyBadge>
        </template>
        <slot v-else name="empty" />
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
            v-if="dialogVisible && searchList && relationStore"
            :is="searchList"
            ref="searchViewRef"
            :store="relationStore"
            v-bind="listPickerChrome"
            :forced-condition="effectiveConditions"
            :relation-condition-source="dialogRelationConditionSource"
          />
        </ChoyViewScope>
      </div>
      <ChoyDialogFooter class="mt-1 shrink-0">
        <ChoyButton type="button" variant="outline" @click="dialogVisible = false">{{ _t('Cancel') }}</ChoyButton>
        <ChoyButton type="button" @click="confirmPicker">{{ _t('OK') }}</ChoyButton>
      </ChoyDialogFooter>
    </ChoyDialogContent>
  </ChoyDialog>
</template>

<style scoped>
  .choy-relation-picker-list :deep([data-anchor='choy.list.table']) {
    overflow-x: auto;
  }
</style>

<script setup lang="ts" generic="T extends BaseModel, P extends FieldPath<T, string[]>, V = FieldPathType<T, P>">
import { computed, ref, shallowRef, type Component, inject, provide, Ref, watch, onBeforeUnmount, getCurrentInstance, nextTick } from 'vue';
import { X } from 'lucide-vue-next';
import {
  ChoyDialog,
  ChoyDialogContent,
  ChoyDialogFooter,
  ChoyDialogHeader,
  ChoyDialogTitle,
} from '@/web/web/components/layout/choyDialog';
import ChoyBadge from '@/web/web/components/layout/ChoyBadge.vue';
import ChoyButton from '@/web/web/components/button/ChoyButton.vue';
import { ChoyMessage } from '../../composables/useChoyMessage';
import { RELATION_PICKER_CLOSE_KEY } from '@/web/web/components/field/relationPickerContext';
import type { RuleItem } from 'async-validator';
import type { BaseModel, FieldPath, FieldPathType, QueryCondition } from '@/core/rpc';
import { runWithLoading } from '@/core/web/client/loadingRegistry';
import type { ModelStore } from '@/web/web/stores/modelStore';
import ChoyFieldBase, { type FieldStateExpr, type FormItemProps } from './ChoyFieldBase.vue';
import { useField } from '@/web/web/composables/useField';
import type { UseField } from '@/web/web/composables/useField';
import { buildRelationConditionSource } from '@/web/web/composables/relationalForField';
import ChoyViewScope from '@/web/web/components/view/ChoyViewScope.vue';
import type { SelectionExpose } from '@/web/web/components/view/listViewTypes';
import { createModelStore } from '@/web/web/stores/registry';
import {
  registerFieldPath,
  unregisterFieldPath,
  pathsToFieldSelection,
  ensureRootId,
  exportFieldSelection,
} from '@/web/web/query/utils/registry/field';
import { choyListPickerChromeProps } from '@/web/web/composables/choyListPickerChrome';
import { createTranslate } from '@/web/web/i18n';
import { controlFocusWithinRing } from '@/web/web/lib/utils';
import type { TagClickPayload } from '@/web/web/components/field/manyToManyTagsTypes';
import { shouldShowNameCreateEntry } from '@/web/web/components/field/nameCreateVisibility';
import { runNameCreateQuickCreate, trimSearchKeyword } from '@/web/web/components/field/nameCreateQuickCreate';
import { usePermission } from '@/auth/web/composables/usePermission';
import RelationCombobox from '@/web/web/components/internal/RelationCombobox.vue';
import {
  mapNameSearchRows,
  type RelationOption,
} from '@/web/web/components/internal/relationComboboxHelpers';
import {
  buildM2MEffectiveCondition,
  resetM2MPickerQueryState,
  unwrapListSelectionRecords,
} from './manyToManyRelationHelpers';

const { _t } = createTranslate('web', { scope: 'web/components/field/ChoyManyToManyIdsTagsField' });

defineOptions({ name: 'ChoyManyToManyIdsTagsField', inheritAttrs: false });

type IsAny<T> = 0 extends 1 & T ? true : false;

const emit = defineEmits<{
  (e: 'tag-add', payload: { id: string; item: any }): void;
  (e: 'tag-remove', payload: { id: string; item: any }): void;
  (e: 'tag-click', payload: TagClickPayload<any>): void;
  (e: 'picker-open'): void;
  (e: 'picker-confirm', payload: { items: any[] }): void;
  (e: 'search', payload: { keyword: string }): void;
}>();

const props = withDefaults(
  defineProps<{
    store?: ModelStore<T>;
    prop?: P | (IsAny<T> extends true ? string : never);
    binding?: UseField<T, V>;

    label?: string;
    rules?: RuleItem[];
    formItemProps?: Partial<FormItemProps>;
    orientation?: 'horizontal' | 'vertical';

    required?: FieldStateExpr<T, V>;
    readonly?: FieldStateExpr<T, V>;
    visible?: FieldStateExpr<T, V>;
    cellVisible?: FieldStateExpr<T, V>;

    condition?: QueryCondition<any> | QueryCondition<any>[];
    renderMode?: 'auto' | 'form' | 'table' | 'inline';
    showInlineError?: boolean;
    /** collapse | reserve | overlay; forwarded to ChoyFieldBase. */
    inlineErrorSpace?: 'collapse' | 'reserve' | 'overlay';

    searchList?: Component;
    searchViewTitle?: string;
    searchViewWidth?: string | number;
    targetModel?: string;

    /** Quick-create via NameCreate (PR-P2-M1). Default false (opt-in); gated by create UI action. */
    allowCreate?: boolean;
    /** Target model write field for NameCreate; omit → BE uses Name. */
    nameField?: string;
    /** Override create UI action id; '' skips ACL (see namecreate-design D6). */
    createActionId?: string;

    tagLabelField?: string | string[];
    tagClickable?: boolean | 'auto';
    placeholder?: string;
    maxTagsVisible?: number;
    tagClosable?: boolean;
    suggestLimit?: number;
    width?: string;
    selectProps?: Record<string, unknown>;
  }>(),
  {
    rules: () => [],
    formItemProps: () => ({}),
    required: false,
    readonly: false,
    visible: true,
    cellVisible: true,
    condition: undefined,
    renderMode: 'auto',
    showInlineError: false,
    searchViewTitle: '',
    searchViewWidth: '75%',
    allowCreate: false,
    tagLabelField: () => ['DisplayName', 'Name', 'Title', 'Code', 'Id'],
    tagClickable: 'auto',
    placeholder: '',
    maxTagsVisible: 0,
    tagClosable: true,
    suggestLimit: 20,
    width: '100%',
    selectProps: () => ({}),
  }
);

const effectivePlaceholder = computed(() => props.placeholder || _t('Please select...'));
const effectiveSearchViewTitle = computed(() => props.searchViewTitle || _t('Select related items'));

const binding = (props.binding ?? useField<T, P, V>({ store: props.store as ModelStore<T>, prop: props.prop as P })) as UseField<T, V>;
// Host nested selection so Browse/Search dial-expands *Ref lists (skip FE Search when labeled).
binding.registerFields(`${binding.prop}.DisplayName`);
const { getItems, insertItem, clearItems } = binding.asMutableArray<any>();

const relationStore = computed<ModelStore<any> | undefined>(() => {
  if (binding.relationStore) return binding.relationStore as ModelStore<any>;
  const target = props.targetModel || binding.meta?.relationModel;
  if (!target) return undefined;
  try {
    return createModelStore(target);
  } catch (e) {
    console.warn(`[ChoyManyToManyIdsTagsField] Failed to create store for model '${target}'`, e);
    return undefined;
  }
});


const listPickerChrome = choyListPickerChromeProps({ selectionMode: 'multiple' });
const dialogVisible = ref(false);
provide(RELATION_PICKER_CLOSE_KEY, () => {
  dialogVisible.value = false;
});
const searchViewRef = ref<SelectionExpose<any> | null>(null);
const loading = ref(false);
const hydratedCache = ref<Record<string, any>>({});
const hydratingIds = ref<Set<string>>(new Set());
const searchRows = shallowRef<any[]>([]);
const searchKeyword = ref('');
const dropdownVisible = ref(false);
const addModel = ref<string | null>(null);
const comboboxRef = ref<{ focusInput?: () => void } | null>(null);
const vm = getCurrentInstance();

function focusComboboxInput() {
  comboboxRef.value?.focusInput?.();
}

function onShellClick(event: MouseEvent) {
  const target = event.target as HTMLElement | null;
  if (target?.closest?.('[data-testid="choy-m2m-tag-remove"]')) return;
  focusComboboxInput();
}

const hasKeyword = computed(() => trimSearchKeyword(searchKeyword.value).length > 0);
const { canAction } = usePermission();
const showNameCreateEntry = computed(() =>
  shouldShowNameCreateEntry({
    allowCreate: props.allowCreate === true,
    hasKeyword: hasKeyword.value,
    relationQualifiedName: relationStore.value?.fullModelName,
    createActionId: props.createActionId,
    canAction,
  })
);
const nameCreateLabel = computed(() => _t('Create "%s"', trimSearchKeyword(searchKeyword.value)));
const creatingName = ref(false);

async function onNameCreate() {
  await runNameCreateQuickCreate({
    busy: creatingName,
    store: relationStore.value,
    keyword: searchKeyword.value,
    nameField: props.nameField,
    failedMessage: _t('Create failed'),
    onError: message => ChoyMessage.error(message),
    onSuccess: (row, id) => {
      upsertHydrated(row);
      if (!selectedIds.value.includes(id)) {
        onSelectedIdsChange([...selectedIds.value, id]);
      }
      searchKeyword.value = '';
    },
  });
}

const hasTagClickListener = computed<boolean>(() => {
  const p = (vm?.vnode.props || {}) as Record<string, any>;
  return Boolean(p.onTagClick || p['onTag-click']);
});

const isTagClickable = computed<boolean>(() => {
  if (props.tagClickable === true) return true;
  if (props.tagClickable === false) return false;
  return hasTagClickListener.value;
});

const labelFields = computed<string[]>(() => {
  const raw = props.tagLabelField;
  const list = Array.isArray(raw) ? raw : [raw];
  const base = ['DisplayName', 'Name', 'Title', 'Code', 'Id'];
  return Array.from(new Set([...list.map(x => String(x || '').trim()).filter(Boolean), ...base]));
});

function extractId(v: any): string | undefined {
  if (v == null) return undefined;
  if (typeof v === 'object') return (v as any).Id;
  return String(v);
}

function resolveTagLabel(row: any, fallback?: string): string {
  if (!row || typeof row !== 'object') return fallback || '';
  for (const key of labelFields.value) {
    const value = (row as any)?.[key];
    if (value != null && String(value).trim()) return String(value);
  }
  return fallback || String((row as any)?.Id ?? '');
}

function upsertHydrated(row: any) {
  if (!row || typeof row !== 'object') return;
  const id = String(row.Id ?? '');
  if (!id) return;
  hydratedCache.value[id] = { ...(row as any) };
}

const selectedIds = computed<string[]>(() => {
  return (getItems() || []).map(extractId).filter(Boolean).map(String);
});

/** Include selected ids so RelationCombobox does not reuse a page that still lists picks. */
const selectedIdsFingerprint = computed(() =>
  [...selectedIds.value].map(String).sort().join(','),
);
const relationSearchKey = computed(
  () =>
    `${relationStore.value?.storeId || relationStore.value?.fullModelName || ''}:${String(binding.prop)}:${selectedIdsFingerprint.value}`,
);

const displayItems = computed(() => {
  const ids = selectedIds.value;
  const cap = Number(props.maxTagsVisible || 0);
  const visibleIds = cap > 0 ? ids.slice(0, cap) : ids;
  return visibleIds.map(id => {
    const rec = hydratedCache.value[id] || { Id: id };
    return { id, record: rec, label: resolveTagLabel(rec, id) };
  });
});

/** Edit-mode chips use the same visibility cap as display. */
const editChipItems = computed(() => displayItems.value);

const hiddenCount = computed(() => {
  const cap = Number(props.maxTagsVisible || 0);
  if (cap <= 0) return 0;
  return Math.max(0, selectedIds.value.length - cap);
});

function onDisplayTagClick(item: { id: string; record: any; label: string }, event: MouseEvent) {
  if (!isTagClickable.value) return;
  emit('tag-click', { id: item.id, item: item.record, label: item.label, source: 'display', event });
}

function onDisplayTagKeydown(item: { id: string; record: any; label: string }, event: KeyboardEvent) {
  if (!isTagClickable.value) return;
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  emit('tag-click', { id: item.id, item: item.record, label: item.label, source: 'display', event });
}

function onDropdownVisibleChange(visible: boolean) {
  dropdownVisible.value = Boolean(visible);
}

function removeChip(id: string) {
  if (!props.tagClosable) return;
  onSelectedIdsChange(selectedIds.value.filter(x => x !== id));
}

const lastOnchangeResult = inject<Ref<any | null>>('lastOnchangeResult', ref(null));

const fieldName = computed(() => String(binding.prop));
const onchangeConditions = computed<QueryCondition<any>[]>(() => {
  const raw = lastOnchangeResult.value?.condition || [];
  return raw
    .filter((c: any) => c?.field === fieldName.value)
    .map((c: any) => c?.condition)
    .filter(Boolean);
});

const effectiveConditions = computed<QueryCondition<any> | []>(() =>
  buildM2MEffectiveCondition({
    selectedIds: selectedIds.value,
    external: props.condition as any,
    onchangeParts: onchangeConditions.value,
  })
);

const dialogRelationConditionSource = computed(() => {
  return buildRelationConditionSource(props.store as any, binding.prop).relationConditionSource;
});

const remoteFields = computed<string[]>(() => Array.from(new Set(['Id', ...labelFields.value])));

function pickHydrationFields() {
  const own = remoteFields.value && remoteFields.value.length ? remoteFields.value : [];
  const ensured = ensureRootId(pathsToFieldSelection(own) ?? own) || [];
  return ensured;
}

function seedHydratedFromDraft() {
  for (const item of getItems() || []) {
    if (item && typeof item === 'object') upsertHydrated(item);
  }
}

async function ensureHydrated(ids: string[]) {
  const store = relationStore.value;
  if (!store) return;
  // Prefer objects already returned by host Browse/Search dial expand.
  seedHydratedFromDraft();
  const missing = ids.filter(id => !hydratedCache.value[id] && !hydratingIds.value.has(id));
  if (!missing.length) return;
  // Host registered nested leaves (e.g. CompanyIds.DisplayName): ORM dial expand owns
  // the initial labels. Skip FE target Search to avoid racing a scalar pre-load.
  if (hostRegisteredNestedLeaves()) return;

  for (const id of missing) hydratingIds.value.add(id);
  try {
    const records = await store.Search(['Id', 'in', missing] as any, { fields: pickHydrationFields() as any } as any);
    const rows = Array.isArray(records) ? records : [];
    for (const row of rows) upsertHydrated(row);
  } catch (e) {
    console.warn('[ChoyManyToManyIdsTagsField] hydrate failed', e);
  } finally {
    for (const id of missing) hydratingIds.value.delete(id);
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Escapes label text and wraps keyword hits for the suggestion slot. */
function highlightSuggestion(label: string): string {
  const raw = String(label || '');
  const keyword = String(searchKeyword.value || '').trim();
  if (!keyword) return escapeHtml(raw);

  const lower = raw.toLowerCase();
  const needle = keyword.toLowerCase();
  if (!needle) return escapeHtml(raw);

  let cursor = 0;
  let pos = lower.indexOf(needle, cursor);
  if (pos < 0) return escapeHtml(raw);

  let out = '';
  while (pos >= 0) {
    out += escapeHtml(raw.slice(cursor, pos));
    out += `<span class="choy-m2m-tags__suggestion-hit text-primary font-semibold">${escapeHtml(raw.slice(pos, pos + needle.length))}</span>`;
    cursor = pos + needle.length;
    pos = lower.indexOf(needle, cursor);
  }
  out += escapeHtml(raw.slice(cursor));
  return out;
}

async function relationSearch(keyword: string, opts: { limit: number }): Promise<RelationOption[]> {
  searchKeyword.value = String(keyword || '');
  emit('search', { keyword: String(keyword || '') });
  const store = relationStore.value;
  if (!store) {
    searchRows.value = [];
    return [];
  }

  loading.value = true;
  try {
    const records = await runWithLoading({ silent: true }, () =>
      store.NameSearch(String(keyword || '').trim(), effectiveConditions.value as any, {
        fields: pickHydrationFields() as any,
        limit: opts.limit ?? props.suggestLimit,
        ...buildRelationConditionSource(props.store as any, binding.prop),
      } as any),
    );
    const rows = Array.isArray(records) ? records : [];
    searchRows.value = rows.map(x => ({ ...(x || {}) }));
    for (const row of searchRows.value) upsertHydrated(row);
    const picked = new Set(selectedIds.value.map(String));
    return mapNameSearchRows(searchRows.value).filter(opt => !picked.has(String(opt.id)));
  } catch (e) {
    console.warn('[ChoyManyToManyIdsTagsField] search failed', e);
    searchRows.value = [];
    return [];
  } finally {
    loading.value = false;
  }
}

/** Kept for mount tests and Backspace/Enter helpers that still call NameSearch directly. */
async function handleRemoteSearch(keyword: string) {
  await relationSearch(keyword, { limit: props.suggestLimit });
}

function onComboboxSelect(opt: RelationOption | null) {
  if (!opt) return;
  if (opt.raw && typeof opt.raw === 'object') upsertHydrated(opt.raw);
  if (!selectedIds.value.includes(opt.id)) {
    onSelectedIdsChange([...selectedIds.value, opt.id]);
  }
  void nextTick(() => {
    addModel.value = null;
    focusComboboxInput();
  });
}

function onSearchMore(query: string) {
  searchKeyword.value = query ?? '';
  openPicker();
}

function handleKeydown(event: KeyboardEvent) {
  if ((event as any)?.isComposing) return;

  if (event.key === 'Backspace') {
    const keyword = String(searchKeyword.value || '').trim();
    if (!keyword && props.tagClosable && selectedIds.value.length) {
      event.preventDefault();
      onSelectedIdsChange(selectedIds.value.slice(0, -1));
    }
    return;
  }

  if (event.key !== 'Enter') return;
  if (loading.value) return;

  const keyword = String(searchKeyword.value || '').trim();
  if (!keyword) return;

  const selectedSet = new Set(selectedIds.value);
  const first = searchRows.value.find(row => {
    const id = extractId(row);
    return id && !selectedSet.has(String(id));
  });
  const id = extractId(first);
  if (!id) return;

  event.preventDefault();
  onSelectedIdsChange([...selectedIds.value, String(id)]);
}

let registeredStoreId: string | null = null;
const registeredRefFields = ref<Set<string>>(new Set());

function syncRemoteFieldRegistration(store?: ModelStore<any> | null, fields?: string[]) {
  const nextStoreId = store?.storeId ?? null;
  const nextSet = new Set(fields || []);
  const unchanged =
    nextStoreId === registeredStoreId && nextSet.size === registeredRefFields.value.size && Array.from(nextSet).every(f => registeredRefFields.value.has(f));
  if (unchanged) return;

  if (registeredStoreId && registeredRefFields.value.size) {
    for (const f of registeredRefFields.value) unregisterFieldPath(registeredStoreId, f);
  }
  registeredRefFields.value.clear();
  registeredStoreId = null;

  if (!store || !nextSet.size) return;
  for (const f of nextSet) registerFieldPath(store.storeId, f);
  registeredRefFields.value = nextSet;
  registeredStoreId = store.storeId;
}

watch(
  () => [relationStore.value, remoteFields.value] as const,
  ([store, fields]) => syncRemoteFieldRegistration(store, fields),
  { immediate: true }
);

let hydrateTimer: ReturnType<typeof setTimeout> | null = null;

function hostRegisteredNestedLeaves(): boolean {
  const storeId = binding.store?.storeId;
  const prop = String(binding.prop || '').trim();
  if (!storeId || !prop) return false;
  const prefix = `${prop}.`;
  return (exportFieldSelection(storeId) || []).some(path => path.startsWith(prefix));
}

watch(
  selectedIds,
  ids => {
    // Seed immediately from dial-expanded draft objects.
    seedHydratedFromDraft();
    if (hydrateTimer) clearTimeout(hydrateTimer);
    // When host Browse requests nested *Ref leaves, wait briefly for ORM dial expand
    // so we do not race a scalar pre-load with a redundant target Search.
    const delayMs = hostRegisteredNestedLeaves() ? 250 : 0;
    hydrateTimer = setTimeout(() => {
      hydrateTimer = null;
      void ensureHydrated(ids);
    }, delayMs);
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  if (hydrateTimer) clearTimeout(hydrateTimer);
  syncRemoteFieldRegistration(null, []);
});

function onSelectedIdsChange(values: any[]) {
  const prevIds = selectedIds.value;
  let nextIds = Array.from(new Set((Array.isArray(values) ? values : []).map(x => String(x || '')).filter(Boolean)));

  if (!props.tagClosable) {
    nextIds = Array.from(new Set([...prevIds, ...nextIds]));
  }

  const prev = new Set(prevIds);
  const next = new Set(nextIds);
  const removed = prevIds.some(id => !next.has(id));
  const added = nextIds.some(id => !prev.has(id));

  // Clear the keyword after selecting an item so stale input does not linger.
  if (added) searchKeyword.value = '';

  clearItems();
  for (const id of nextIds) insertItem(id as any);

  for (const id of nextIds) {
    if (!prev.has(id)) emit('tag-add', { id, item: hydratedCache.value[id] || { Id: id } });
  }
  for (const id of prevIds) {
    if (!next.has(id)) emit('tag-remove', { id, item: hydratedCache.value[id] || { Id: id } });
  }

  void ensureHydrated(nextIds);

  // Requery immediately after tag removal so the open dropdown does not keep stale results.
  if (dropdownVisible.value && removed) {
    void handleRemoteSearch(searchKeyword.value);
  }
}

function openPicker() {
  emit('picker-open');
  // Search-more is gated by searchList; missing picker config stays silent (no Toast).
  if (!props.searchList || !relationStore.value) return;
  resetM2MPickerQueryState(relationStore.value as any);
  dialogVisible.value = true;
}

async function confirmPicker() {
  // Snapshot before closing — dialog v-if unmounts the list and drops the expose.
  const expose = searchViewRef.value as any;
  const selected = unwrapListSelectionRecords(expose?.selectedItems).slice();
  try {
    for (const row of selected) upsertHydrated(row);

    const ids = selected
      .map(x => extractId(x))
      .filter(Boolean)
      .map(String);
    if (!ids.length) return;

    const prevIds = selectedIds.value;
    const prev = new Set(prevIds);
    const merged = Array.from(new Set([...prevIds, ...ids]));

    clearItems();
    for (const id of merged) insertItem(id as any);

    for (const id of merged) {
      if (!prev.has(id)) emit('tag-add', { id, item: hydratedCache.value[id] || { Id: id } });
    }

    emit('picker-confirm', { items: selected });
    await ensureHydrated(merged);
  } finally {
    dialogVisible.value = false;
  }
}

defineSlots<{
  tag(props: { item: any; label: string; removable: boolean; clickable: boolean }): any;
  suggestion(props: { item: any; label: string }): any;
  empty(): any;
  suffix(): any;
}>();
</script>

