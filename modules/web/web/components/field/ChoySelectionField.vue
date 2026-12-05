<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFieldBase
    v-bind="$attrs"
    :binding="binding"
    :label="label"
    :rules="mergedRules"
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
  >
    <!-- shadcn-vue Combobox: button trigger + search in list + check on selected. -->
    <template #edit="{ fieldValue, record, inputId, inputName, labelId, describedBy, invalid}">
      <div
        class="choy-selection-field w-full min-w-0"
        :data-loading="optionsLoading ? 'true' : 'false'"
        :style="{ width: width || '100%' }"
      >
        <Combobox
          class="w-full"
          :model-value="fieldValue().value ?? undefined"
          :disabled="disabled || optionsLoading"
          @update:model-value="(v: unknown) => onUpdate(fieldValue, v ? String(v) : null)"
          @update:open="onOpenChange"
        >
          <ComboboxAnchor class="w-full">
            <ComboboxTrigger
              :ref="setTriggerEl"
              :id="inputId"
              :name="inputName"
              class="w-full"
              :disabled="disabled || optionsLoading"
              tabindex="0"
              :aria-label="triggerAriaLabel"
              :aria-labelledby="callerNamesTrigger ? undefined : labelId || undefined"
              :aria-describedby="describedBy || undefined"
              v-bind="triggerSelectProps"
              :aria-invalid="invalid ? 'true' : undefined"
            >
              <span
                class="min-w-0 flex-1 truncate text-start"
                :class="!hasSelectionValue(fieldValue().value) ? 'text-muted-foreground' : undefined"
              >
                {{ displayLabelFor(record, fieldValue().value) || effectivePlaceholder }}
              </span>
              <span class="inline-flex shrink-0 items-center gap-1">
                <button
                  v-if="clearable && hasSelectionValue(fieldValue().value) && !(disabled || optionsLoading)"
                  type="button"
                  class="choy-selection-field__clear inline-flex text-foreground/50 hover:text-foreground"
                  :aria-label="_t('Clear')"
                  data-testid="choy-selection-clear"
                  @click.stop.prevent="onUpdate(fieldValue, null)"
                >
                  <X class="size-3.5" aria-hidden="true" />
                </button>
                <ChevronsUpDown class="size-4 opacity-50" aria-hidden="true" />
              </span>
            </ComboboxTrigger>
          </ComboboxAnchor>
          <ComboboxContent class="p-0">
            <!-- Short lists: skip panel search (ERP Selection). Longer lists: bare filter row. -->
            <div
              v-if="optionsFor(record).length > 8"
              data-slot="combobox-input-wrapper"
              class="flex h-control items-center gap-2 border-b border-border px-3"
            >
              <Search class="size-4 shrink-0 opacity-50" aria-hidden="true" />
              <ComboboxInput
                variant="bare"
                :placeholder="_t('Search…')"
                :disabled="disabled || optionsLoading"
                :display-value="selectionSearchDisplayValue"
              />
            </div>
            <ComboboxViewport>
              <div
                v-if="optionsLoading"
                class="px-2 py-1.5 text-sm text-muted-foreground"
              >
                {{ _t('Loading…') }}
              </div>
              <template v-else>
                <ComboboxEmpty>{{ _t('No options') }}</ComboboxEmpty>
                <template v-for="(section, si) in groupedOptionsFor(record)" :key="si">
                  <div
                    v-if="section.label"
                    class="px-2 py-1.5 text-xs font-medium text-muted-foreground"
                    role="presentation"
                  >
                    {{ section.label }}
                  </div>
                  <ComboboxItem
                    v-for="opt in section.items"
                    :key="opt.value"
                    :value="opt.value"
                    :disabled="opt.disabled"
                  >
                    {{ opt.label }}
                  </ComboboxItem>
                </template>
              </template>
            </ComboboxViewport>
          </ComboboxContent>
        </Combobox>
      </div>
    </template>

    <template #display="{ fieldValue, record }">
      <span class="choy-field-display-text inline-block max-w-full truncate whitespace-nowrap text-foreground">{{ displayLabelFor(record, fieldValue().value) }}</span>
    </template>
  </ChoyFieldBase>
</template>

<script setup lang="ts" generic="T extends BaseModel, P extends FieldPath<T, string | null | undefined>, V extends string = FieldPathType<T, P>">
import { computed, inject, onMounted, ref, watch, type Ref } from 'vue';
import type { RuleItem } from 'async-validator';
import type { BaseModel, FieldPath, FieldPathType } from '@/core/rpc';
import { runWithLoading } from '@/core/web/client/loadingRegistry';
import type { TermReference } from '@/core/service/i18n';
import type { ModelStore, WebFieldMetadata } from '@/web/web/stores/modelStore';
import type { WritableComputedRef } from 'vue';
import { ChevronsUpDown, Search, X } from 'lucide-vue-next';
import { getGlobalComposer } from '@/web/web/i18n/translate';
import { resolveSelectionOptionLabel } from '@/web/web/composables/resolveSelectionOptionLabel';
import ChoyFieldBase, { type FieldStateExpr, type FormItemProps } from './ChoyFieldBase.vue';
import Combobox from '../vendor/ui/combobox/Combobox.vue';
import ComboboxAnchor from '../vendor/ui/combobox/ComboboxAnchor.vue';
import ComboboxContent from '../vendor/ui/combobox/ComboboxContent.vue';
import ComboboxEmpty from '../vendor/ui/combobox/ComboboxEmpty.vue';
import ComboboxInput from '../vendor/ui/combobox/ComboboxInput.vue';
import ComboboxItem from '../vendor/ui/combobox/ComboboxItem.vue';
import ComboboxTrigger from '../vendor/ui/combobox/ComboboxTrigger.vue';
import ComboboxViewport from '../vendor/ui/combobox/ComboboxViewport.vue';
import { useField } from '@/web/web/composables/useField';
import type { UseField } from '@/web/web/composables/useField';
import type { NarrowAggProp, NonNumericAggFns } from '@/web/web/composables/useField';
import { createTranslate } from '@/web/web/i18n';
import { FIELD_PRESENTATION_FIELDS_GET_ATTRS } from '@/web/web/stores/fieldsGet';

const { _t } = createTranslate('web', { scope: 'web/components/field/ChoySelectionField' });

defineOptions({ name: 'ChoySelectionField', inheritAttrs: false });

type IsAny<T> = 0 extends 1 & T ? true : false;

type MetaOption = { value: string; label: string; group?: string };
type EffectiveOption = { value: string; label: string; disabled: boolean; group?: string };
type OptionSection = { label: string; items: EffectiveOption[] };

const props = withDefaults(
  defineProps<{
    store?: ModelStore<T>;
    prop?: P | (IsAny<T> extends true ? string : never);
    binding?: UseField<T, V>;

    label?: string;
    rules?: RuleItem[];

    clearable?: boolean;
    placeholder?: string;
    disabled?: boolean;

    formItemProps?: Partial<FormItemProps>;
    orientation?: 'horizontal' | 'vertical';
    vColumnProps?: Record<string, any>;
    /** Kept for call-site compat; Combobox filtering is always on. */
    selectProps?: Record<string, unknown>;
    width?: string;

    required?: FieldStateExpr<T, V>;
    readonly?: FieldStateExpr<T, V>;
    visible?: FieldStateExpr<T, V>;
    cellVisible?: FieldStateExpr<T, V>;
    agg?: NarrowAggProp<NonNumericAggFns>;
    /** Optional value whitelist / order filter. */
    selection?: string[];
    renderMode?: 'auto' | 'form' | 'table' | 'inline';
    showInlineError?: boolean;
    /** collapse | reserve | overlay; forwarded to ChoyFieldBase. */
    inlineErrorSpace?: 'collapse' | 'reserve' | 'overlay';
  }>(),
  {
    rules: () => [],
    clearable: true,
    placeholder: '',
    disabled: false,
    formItemProps: () => ({}),
    vColumnProps: () => ({}),
    selectProps: () => ({}),
    width: '100%',
    required: false,
    readonly: false,
    visible: true,
    cellVisible: true,
    renderMode: 'auto',
    showInlineError: false,
  }
);

const effectivePlaceholder = computed(() => props.placeholder || _t('Please select...'));

/** Forward legacy `selectProps` (e.g. data-testid) onto the Combobox trigger. */
const triggerSelectProps = computed(() => {
  const raw = props.selectProps || {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    // Vue attribute names: keep data-*/aria-* as-is; leave others untouched.
    out[key] = value;
  }
  return out;
});

let triggerEl: HTMLElement | null = null;

function setTriggerEl(el: unknown) {
  const node = (el as { $el?: unknown } | null)?.$el ?? el;
  triggerEl = node && typeof (node as HTMLElement).focus === 'function' ? (node as HTMLElement) : null;
}

/**
 * Return focus to the trigger when the popup closes with focus inside it (or already
 * dropped to body). Reka only does this when the popup holds a ComboboxInput, which
 * short lists omit, so keyboard users would otherwise land on the document body.
 */
function onOpenChange(open: boolean) {
  if (open || !triggerEl || typeof document === 'undefined') return;
  const active = document.activeElement;
  const contentId = triggerEl.getAttribute('aria-controls');
  const content = contentId ? document.getElementById(contentId) : null;
  if (!active || active === document.body || (content && content.contains(active))) {
    triggerEl.focus();
  }
}

/** Panel search is filter-only; never seed the input with the selected option value. */
function selectionSearchDisplayValue(): string {
  return '';
}

/** Caller-supplied `aria-label` / `aria-labelledby` in selectProps win over the field label reference. */
const callerNamesTrigger = computed(
  () => 'aria-label' in triggerSelectProps.value || 'aria-labelledby' in triggerSelectProps.value
);

/** Fallback name when `labelId` does not resolve (table / inline modes render no label element). */
const triggerAriaLabel = computed(() => props.label || _t('Show options'));

const binding = (props.binding ?? useField<T, P, V>({ store: props.store as ModelStore<T>, prop: props.prop as P, agg: props.agg })) as UseField<T, V>;

const toView = (raw: any): string | null => {
  if (raw == null || raw === '') return null;
  return String(raw);
};
const fromView = (v: string | null) => (v == null || v === '' ? null : v) as unknown as V;

const lastOnchangeResult = inject<Ref<any | null>>('lastOnchangeResult', ref(null));

const optionsLoading = ref(false);

const baseField = computed(() => String(binding.prop));
const pathSegs = computed(() => baseField.value.split('.').filter(Boolean));
const leafKey = computed(() => pathSegs.value[pathSegs.value.length - 1] || '');
const parentChain = computed(() => pathSegs.value.slice(0, pathSegs.value.length - 1));

const modelStore = computed(() => (binding.store || props.store) as ModelStore<T> | undefined);

/**
 * Selection meta for this field. Dotted O2M/M2M paths (e.g. Lines.State) must
 * use the leaf-owning related store — parent-store getFieldMeta(leaf) collides
 * with same-named root fields. Dynamic selection also needs FieldsGet on that
 * related store (static ClientModel meta often only has selectionKind).
 */
function resolveSelectionFieldMeta(): WebFieldMetadata | undefined {
  const leaf = leafKey.value;
  if (parentChain.value.length > 0) {
    const leafStore = binding.leafStore as ModelStore<T> | undefined;
    return ((leaf && leafStore?.getFieldMeta?.(leaf)) || binding.meta) as WebFieldMetadata | undefined;
  }
  const store = modelStore.value;
  return ((leaf && store?.getFieldMeta?.(leaf)) || binding.meta) as WebFieldMetadata | undefined;
}

/** Field stringText supplies module/scope when re-translating selection msgid echoes. */
const fieldStringText = computed(() => {
  const meta = resolveSelectionFieldMeta();
  const ref = (meta as { stringText?: TermReference } | undefined)?.stringText;
  return ref && typeof ref.module === 'string' ? ref : undefined;
});

/**
 * Effective selection dictionary: FieldsGet overlay over static msgid labels.
 * Wire labels are plain strings (D5/D15 — no labelText on FE). When BE echoes
 * English msgids, re-translate via field stringText module/scope + FE composer
 * (same msgid-echo fallback as resolveFieldLabel).
 */
const metaOptions = computed<MetaOption[]>(() => {
  const meta = resolveSelectionFieldMeta();
  const sel = meta?.selection;
  if (!Array.isArray(sel) || sel.length === 0) return [];
  const composer = getGlobalComposer();
  const stringText = fieldStringText.value;
  return sel.map(item => {
    const raw = String(item.label ?? item.value);
    const group = typeof item.group === 'string' ? String(item.group).trim() : '';
    return {
      value: String(item.value),
      label: resolveSelectionOptionLabel({
        label: raw,
        fieldStringText: stringText,
        composer,
      }),
      ...(group ? { group } : {}),
    };
  });
});

const propOptions = computed<MetaOption[]>(() => {
  const input = props.selection;
  const meta = metaOptions.value;
  if (!Array.isArray(input) || input.length === 0) return [];

  if (meta.length === 0) {
    const out: MetaOption[] = [];
    const seen = new Set<string>();
    for (const valRaw of input) {
      const val = valRaw != null ? String(valRaw) : '';
      if (!val || seen.has(val)) continue;
      out.push({ value: val, label: val });
      seen.add(val);
    }
    return out;
  }

  const metaMap = new Map(meta.map(i => [i.value, i.label]));
  const out: MetaOption[] = [];
  for (const valRaw of input) {
    const val = valRaw != null ? String(valRaw) : '';
    if (!val) continue;
    if (metaMap.has(val)) {
      out.push({ value: val, label: metaMap.get(val)! });
    }
  }
  return out;
});

const baseOptions = computed<MetaOption[]>(() => {
  if (propOptions.value.length > 0) return propOptions.value;
  return metaOptions.value;
});

function ensureLeafSelectionMeta(store: ModelStore<T> | undefined): void {
  const leaf = leafKey.value;
  if (!store?.ensureFieldsGet || !leaf) return;
  const request = runWithLoading({ silent: true }, () =>
    store.ensureFieldsGet([leaf], [...FIELD_PRESENTATION_FIELDS_GET_ATTRS]),
  );
  if (binding.env.isEditMode) {
    optionsLoading.value = true;
    void request.finally(() => {
      optionsLoading.value = false;
    });
  } else {
    // Display / readonly: background ensure once; store cache dedupes multi-cell mounts.
    void request;
  }
}

onMounted(() => {
  // Nested selection: ensure on the related leaf store, never the root store leaf name.
  const store =
    parentChain.value.length > 0
      ? (binding.leafStore as ModelStore<T> | undefined)
      : modelStore.value;
  ensureLeafSelectionMeta(store);
});

// leafStore may resolve after mount for dotted O2M paths; retry once it appears.
watch(
  () =>
    parentChain.value.length > 0
      ? (binding.leafStore as ModelStore<T> | undefined)
      : undefined,
  (store, prev) => {
    if (!store || store === prev) return;
    ensureLeafSelectionMeta(store);
  },
);

const rootRecord = computed<any>(() => binding.recordRef().value as any);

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
  const leaf = leafKey.value;
  const chain = parentChain.value;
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
  const leaf = leafKey.value;
  const chain = parentChain.value;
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

function pickOnchangeSelection(rowRef?: any): { values: string[]; disabled?: string[] } | null {
  const raw = lastOnchangeResult.value?.selection || [];
  if (!Array.isArray(raw) || !raw.length) return null;

  const chain = parentChain.value;

  if (!chain.length) {
    const key = baseField.value;
    const m = raw.find((s: any) => s && s.field === key);
    if (!m) return null;
    return {
      values: Array.isArray(m.selection) ? m.selection : [],
      disabled: Array.isArray(m.disabled) ? m.disabled : undefined,
    };
  }

  const row = normalizeRowRef(rowRef);
  if (!row) return null;

  const keys = new Set<string>([...buildFullChainKeys(row), ...buildLastLevelKeys(row)]);
  if (!keys.size) return null;

  const m = raw.find((s: any) => s && typeof s.field === 'string' && keys.has(s.field));
  if (!m) return null;
  return {
    values: Array.isArray(m.selection) ? m.selection : [],
    disabled: Array.isArray(m.disabled) ? m.disabled : undefined,
  };
}

/**
 * options = FieldsGet.selection ∩ onchange.selection/disabled ∩ props.selection
 */
function optionsFor(rowRef?: any): EffectiveOption[] {
  const meta = metaOptions.value;
  const base = baseOptions.value;

  if (!meta.length) {
    return base.map(i => ({
      value: i.value,
      label: i.label,
      disabled: false,
      ...(i.group ? { group: i.group } : {}),
    }));
  }

  const metaMap = new Map(meta.map(i => [i.value, i]));

  const filt = pickOnchangeSelection(rowRef);
  if (filt && Array.isArray(filt.values) && filt.values.length > 0) {
    const disabledSet = new Set(filt.disabled || []);
    return filt.values
      .filter(v => metaMap.has(v))
      .map(v => {
        const hit = metaMap.get(v)!;
        return {
          value: v,
          label: hit.label,
          disabled: disabledSet.has(v),
          ...(hit.group ? { group: hit.group } : {}),
        };
      });
  }

  return base.map(i => {
    const hit = metaMap.get(i.value);
    const group = i.group || hit?.group;
    return {
      value: i.value,
      label: i.label,
      disabled: false,
      ...(group ? { group } : {}),
    };
  });
}

/** Collapse flat options into labeled sections when any option carries a group. */
function groupedOptionsFor(rowRef?: any): OptionSection[] {
  const opts = optionsFor(rowRef);
  if (!opts.some(o => o.group)) {
    return [{ label: '', items: opts }];
  }
  const sections: OptionSection[] = [];
  const indexByGroup = new Map<string, number>();
  for (const opt of opts) {
    const group = String(opt.group || '').trim();
    const existing = indexByGroup.get(group);
    if (existing == null) {
      indexByGroup.set(group, sections.length);
      sections.push({ label: group, items: [opt] });
    } else {
      sections[existing]!.items.push(opt);
    }
  }
  return sections;
}

function displayLabelFor(rowRef: any | undefined, value: string | null): string {
  if (value == null) return '';
  const meta = metaOptions.value;
  if (meta && meta.length) {
    const hit = meta.find(o => o.value === String(value));
    if (hit) return hit.label;
  }
  const opt = optionsFor(rowRef).find(o => o.value === String(value));
  return opt?.label || String(value);
}

function hasSelectionValue(value: string | null | undefined): boolean {
  return value != null && String(value).trim() !== '';
}

function onUpdate(getter: () => WritableComputedRef<string | null>, v: string | null) {
  // Normalize Combobox empty commits so clear chrome and validators stay aligned.
  getter().value = (hasSelectionValue(v) ? String(v) : null) as any;
}

const internalRule = {
  validator: (_r: unknown, value: unknown, cb: (error?: Error) => void) => {
    // Unset selection: null/undefined/blank are "no value" (required rule handles empty).
    // Combobox may emit '' when a controlled null model opens/closes without a pick.
    if (value == null || (typeof value === 'string' && value.trim() === '')) return cb();
    if (typeof value !== 'string') return cb(new Error(_t('Value must be a string')));
    const options = optionsFor();
    // Options may still be loading (e.g. ExportTemplate Search); do not false-invalid.
    if (options.length === 0) return cb();
    const ok = options.some(o => o.value === value);
    if (!ok) return cb(new Error(_t('Invalid option value: %s', value)));
    cb();
  },
} as RuleItem;
const mergedRules = computed<RuleItem[]>(() => [...(props.rules || []), internalRule]);
</script>

