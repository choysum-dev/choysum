<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFieldBase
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
    :label-for-control="false"
    v-bind="$attrs"
  >
    <template #edit="{ fieldValue, inputId, labelId, describedBy, invalid }">
      <ChoyJsonPopupCell
        v-if="popup"
        :field-value="fieldValue"
        :options="bufferOptions"
        :placeholder="effectivePlaceholder"
        :nullable="nullable"
        :allow-array="allowArray"
        :id="inputId"
        :aria-labelledby="labelId || undefined"
        :aria-describedby="describedBy || undefined"
        :aria-invalid="invalid ? 'true' : undefined"
      />
      <ChoyJsonCell
        v-else
        :field-value="fieldValue"
        :options="bufferOptions"
        :placeholder="effectivePlaceholder"
        :nullable="nullable"
        :allow-array="allowArray"
        :id="inputId"
        :aria-labelledby="labelId || undefined"
        :aria-describedby="describedBy || undefined"
        :aria-invalid="invalid ? 'true' : undefined"
      />
    </template>

    <template #display="{ fieldValue }">
      <pre
        v-if="isTableLike"
        class="choy-json-display whitespace-pre-wrap wrap-break-word px-2 py-1 font-mono text-[length:var(--choy-font-size-sm)] leading-snug"
        >{{ displayString(fieldValue().value) }}</pre
      >
      <div
        v-else-if="normalizeIncoming(fieldValue().value) == null"
        class="choy-json-display choy-json-display--empty min-h-[1.4em] rounded-md border border-dashed border-border px-3 py-2 text-sm text-muted-foreground"
      >
        
      </div>
      <div
        v-else
        class="choy-json-pretty-wrap overflow-hidden rounded-md border border-border bg-muted/20"
      >
        <VueJsonPretty
          class="choy-json-pretty w-full wrap-break-word px-3 py-2"
          :data="normalizeIncoming(fieldValue().value)!"
          :deep="prettyDeep"
          :show-length="true"
          :show-line="true"
          :collapsed-on-click-brackets="true"
        />
      </div>
    </template>
  </ChoyFieldBase>
</template>

<script setup lang="ts" generic="T extends BaseModel, P extends FieldPath<T, Record<string, any> | any[] | null | undefined>, V = FieldPathType<T, P>">
import type { BaseModel, FieldPath, FieldPathType } from '@/core/rpc';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type { RuleItem } from 'async-validator';
import { ref, watch, computed, defineComponent, h, onBeforeUnmount, nextTick } from 'vue';
import VueJsonPretty from 'vue-json-pretty';
import 'vue-json-pretty/lib/styles.css';
import { Braces } from 'lucide-vue-next';
import { useField } from '@/web/web/composables/useField';
import type { UseField } from '@/web/web/composables/useField';
import ChoyFieldBase, { type FieldStateExpr, type FormItemProps } from './ChoyFieldBase.vue';
import { useBufferedCommit, type CommitStrategy } from '@/web/web/composables/useBufferedCommit';
import { createTranslate } from '@/web/web/i18n';
import { mountJsonCodeMirror, type JsonCodeMirrorHandle } from './jsonCodeMirror';
import {
  ChoyDialog,
  ChoyDialogContent,
  ChoyDialogFooter,
  ChoyDialogHeader,
  ChoyDialogTitle,
} from '@/web/web/components/layout/choyDialog';

const { _t } = createTranslate('web', { scope: 'web/components/field/ChoyJsonField' });

// Keep lint tip msgids extractable (runtime translate() passes them dynamically).
void [
  _t('Invalid JSON'),
  _t('Unexpected end of JSON'),
  _t('Unexpected character after JSON (line %s, column %s)'),
  _t('Unexpected character after JSON (position %s)'),
  _t('Invalid JSON near line %s, column %s'),
  _t('Invalid JSON at position %s'),
  _t('Edit JSON'),
];

defineOptions({ name: 'ChoyJsonField' });

type IsAny<T> = 0 extends 1 & T ? true : false;

type JsonVal = Record<string, any> | any[] | null;

const props = withDefaults(
  defineProps<{
    store?: ModelStore<T>;
    prop?: P | (IsAny<T> extends true ? string : never);
    binding?: UseField<T, V>;

    label?: string;
    rules?: RuleItem[];

    nullable?: boolean;
    allowArray?: boolean;
    placeholder?: string;
    /** Table/cell edit: compact preview that opens a larger JSON dialog. */
    popup?: boolean;
    /** @deprecated Ignored; CodeMirror sizes via CSS min-height. */
    autosize?: boolean | { minRows?: number; maxRows?: number };
    /** Collapse depth for form readonly vue-json-pretty tree. */
    prettyDeep?: number;

    required?: FieldStateExpr<T, V>;
    readonly?: FieldStateExpr<T, V>;
    visible?: FieldStateExpr<T, V>;
    cellVisible?: FieldStateExpr<T, V>;

    formItemProps?: Partial<FormItemProps>;
    orientation?: 'horizontal' | 'vertical';
    vColumnProps?: {
      width?: number | string;
      minWidth?: number;
      align?: 'left' | 'center' | 'right';
      fixed?: 'left' | 'right';
      sortable?: boolean;
    };
    bufferStrategy?: CommitStrategy;
    bufferIdleDelay?: number;
    commitOnBlur?: boolean;
    renderMode?: 'auto' | 'form' | 'table' | 'inline';
    showInlineError?: boolean;
    /** collapse | reserve | overlay; forwarded to ChoyFieldBase. */
    inlineErrorSpace?: 'collapse' | 'reserve' | 'overlay';
  }>(),
  {
    rules: () => [],
    nullable: true,
    allowArray: false,
    placeholder: '',
    popup: false,
    prettyDeep: 3,
    required: false,
    readonly: false,
    visible: true,
    cellVisible: true,
    formItemProps: () => ({}),
    vColumnProps: () => ({}),
    bufferStrategy: 'blur',
    bufferIdleDelay: 500,
    commitOnBlur: true,
    renderMode: 'auto',
    showInlineError: false,
  },
);

const effectivePlaceholder = computed(() => props.placeholder || _t('Enter a JSON object'));

const binding = (props.binding ??
  useField<T, P, V>({ store: props.store as ModelStore<T>, prop: props.prop as P })) as UseField<T, V>;

const isTableLike = computed(() => {
  const mode = props.renderMode;
  if (mode === 'table' || mode === 'inline') return true;
  if (mode === 'form') return false;
  return binding.env?.isForm === false;
});

const toView = (raw: any): JsonVal => {
  if (raw == null) return null;
  if (typeof raw === 'object') return raw as any;
  try {
    const v = JSON.parse(String(raw));
    return typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
};
const fromView = (v: JsonVal) => v as unknown as V;

function stableStringify(v: any): string {
  try {
    if (v == null) return '';
    if (Array.isArray(v)) {
      return JSON.stringify(v, null, 2);
    }
    return JSON.stringify(v, Object.keys(v || {}).sort(), 2);
  } catch {
    return '';
  }
}

function normalizeIncoming(v: any): JsonVal {
  if (v == null) return null;
  if (typeof v === 'object') return v as any;
  if (typeof v === 'string') {
    try {
      const parsed = JSON.parse(v);
      if (parsed === null) return null;
      if (typeof parsed === 'object') return parsed as any;
      return null;
    } catch {
      return null;
    }
  }
  return null;
}

/** Compact JSON for table/inline cells; the popup editor keeps pretty text. */
function compactStringify(v: any): string {
  try {
    if (v == null) return '';
    if (Array.isArray(v)) return JSON.stringify(v);
    return JSON.stringify(v, Object.keys(v || {}).sort());
  } catch {
    return '';
  }
}

function displayString(v: any): string {
  if (v == null) return '';
  const norm = normalizeIncoming(v);
  return norm == null ? '' : compactStringify(norm);
}

function tryParse(raw: string): { ok: boolean; val?: any; err?: string } {
  try {
    const v = JSON.parse(raw);
    if (v === null) return { ok: true, val: null };
    const isArr = Array.isArray(v);
    const isObj = typeof v === 'object' && !isArr;
    if (isArr && !props.allowArray) return { ok: false, err: _t('Arrays are not allowed') };
    if (!isArr && !isObj) return { ok: false, err: _t('Must be an object') };
    return { ok: true, val: v };
  } catch {
    return { ok: false, err: _t('JSON parse failed') };
  }
}

function jsonEquals(a: any, b: any) {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

const internalRule = {
  validator: (_r: unknown, value: unknown, cb: (error?: Error) => void) => {
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value);
      } catch {
        /* ignore */
      }
    }
    if (value == null) {
      if (props.nullable) return cb();
      return cb(new Error(_t('Cannot be empty')));
    }
    if (typeof value !== 'object') return cb(new Error(_t('Must be an object')));
    if (Array.isArray(value) && !props.allowArray) return cb(new Error(_t('Arrays are not allowed')));
    cb();
  },
} as RuleItem;
const mergedRules = computed<RuleItem[]>(() => [...(props.rules || []), internalRule]);

const bufferOptions = computed(() => ({
  strategy: props.bufferStrategy!,
  idleDelay: props.bufferIdleDelay,
  commitOnBlur: props.commitOnBlur,
  normalize: (v: JsonVal) => v,
  equals: jsonEquals,
}));

const ChoyJsonCell = defineComponent({
  name: 'ChoyJsonCell',
  inheritAttrs: false,
  props: {
    fieldValue: { type: Function, required: true },
    options: { type: Object, required: true },
    placeholder: String,
    nullable: Boolean,
    allowArray: Boolean,
    minHeight: { type: String, default: '8rem' },
  },
  setup(p, { attrs, expose }) {
    const modelRef = computed<JsonVal>({
      get: () => (p.fieldValue as any)().value,
      set: v => {
        (p.fieldValue as any)().value = v as any;
      },
    });

    const editingText = ref<string>('');
    const textDirty = ref(false);
    const parseError = ref<string | null>(null);
    const hostEl = ref<HTMLElement | null>(null);
    let cm: JsonCodeMirrorHandle | null = null;
    let mounting = false;

    const buffer = useBufferedCommit<JsonVal>(
      () => modelRef.value,
      v => {
        modelRef.value = v;
      },
      p.options as any,
    );

    function syncFromModel(v: JsonVal) {
      if (textDirty.value) return;
      const norm = normalizeIncoming(v);
      if (v !== norm) modelRef.value = norm;
      const next = norm == null ? '' : stableStringify(norm);
      editingText.value = next;
      cm?.setDoc(next);
    }

    watch(
      () => modelRef.value,
      v => {
        syncFromModel(v);
      },
      { immediate: true },
    );

    function onInput(v: string) {
      editingText.value = v;
      textDirty.value = true;
      parseError.value = null;
    }

    function onBlur() {
      const raw = editingText.value;
      if (raw.trim() === '') {
        if (p.nullable) {
          buffer.setEditing(null);
          buffer.onBlur();
          textDirty.value = false;
          parseError.value = null;
          return;
        }
        parseError.value = _t('Cannot be empty');
        buffer.onBlur();
        return;
      }
      const parsed = tryParse(raw);
      if (!parsed.ok) {
        parseError.value = parsed.err || _t('Parse failed');
        buffer.onBlur();
        return;
      }
      parseError.value = null;
      const canonical = stableStringify(parsed.val);
      editingText.value = canonical;
      textDirty.value = false;
      cm?.setDoc(canonical);
      buffer.setEditing(parsed.val);
      buffer.onBlur();
    }

    function formatEditing(): void {
      const raw = cm ? cm.getDoc() : editingText.value;
      if (raw.trim() === '') {
        if (p.nullable) {
          parseError.value = null;
          editingText.value = '';
          cm?.setDoc('');
          return;
        }
        parseError.value = _t('Cannot be empty');
        return;
      }
      const parsed = tryParse(raw);
      if (!parsed.ok) {
        parseError.value = parsed.err || _t('Parse failed');
        return;
      }
      parseError.value = null;
      const canonical = stableStringify(parsed.val);
      editingText.value = canonical;
      textDirty.value = true;
      cm?.setDoc(canonical);
      buffer.setEditing(parsed.val);
    }

    function ensureMounted() {
      if (cm || mounting || !hostEl.value) return;
      mounting = true;
      const formDescribedBy = attrs['aria-describedby'] != null ? String(attrs['aria-describedby']) : '';
      const parent = hostEl.value as unknown as HTMLElement;
      // Keep id/aria on the cell root (labelable association uses aria-labelledby, not label[for]).
      cm = mountJsonCodeMirror({
        parent,
        doc: editingText.value ?? '',
        ariaDescribedBy: formDescribedBy || undefined,
        ariaInvalid: attrs['aria-invalid'] === true || attrs['aria-invalid'] === 'true',
        translate: (msgid, ...args: unknown[]) => (_t as (...a: unknown[]) => string)(msgid, ...args),
        onUpdate: (text: string) => {
          onInput(text);
        },
        onBlur: () => {
          onBlur();
        },
      });
      mounting = false;
    }

    watch(hostEl, el => {
      if (el) void nextTick(() => ensureMounted());
    });

    onBeforeUnmount(() => {
      cm?.destroy();
      cm = null;
    });

    expose({
      /** Parse and commit the current editor text. Returns false when JSON is invalid. */
      commit(): boolean {
        onBlur();
        return parseError.value == null;
      },
    });

    return () => {
      const controlId = attrs.id != null && String(attrs.id) !== '' ? String(attrs.id) : '';
      const parseErrorId = controlId ? `${controlId}-parse-error` : '';
      const formDescribedBy = attrs['aria-describedby'] != null ? String(attrs['aria-describedby']) : '';
      const describedBy = [formDescribedBy, parseError.value ? parseErrorId : '']
        .map(s => s.trim())
        .filter(Boolean)
        .join(' ');
      const formInvalid = attrs['aria-invalid'] === true || attrs['aria-invalid'] === 'true';
      const formatLabel = _t('Format');
      const labelledBy = attrs['aria-labelledby'] != null ? String(attrs['aria-labelledby']) : '';
      return h(
        'div',
        {
          id: controlId || undefined,
          class: [
            'choy-json-cell choy-json-field__edit overflow-hidden rounded-md border bg-background',
            parseError.value || formInvalid ? 'border-destructive' : 'border-border',
          ],
          'aria-labelledby': labelledBy || undefined,
          'aria-describedby': describedBy || undefined,
          'aria-invalid': formInvalid || parseError.value ? 'true' : undefined,
        },
        [
          h(
            'div',
            {
              class: 'flex items-center justify-end gap-1 border-b border-border bg-muted/30 px-1.5 py-1',
              role: 'toolbar',
            },
            [
              h(
                'button',
                {
                  type: 'button',
                  class:
                    'choy-json-format-btn inline-flex h-7 items-center gap-1 rounded px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground',
                  title: formatLabel,
                  'aria-label': formatLabel,
                  onClick: (e: Event) => {
                    e.preventDefault();
                    formatEditing();
                  },
                },
                [h(Braces, { class: 'size-3.5', 'aria-hidden': 'true' }), formatLabel],
              ),
            ],
          ),
          h('div', {
            class: 'choy-json-cm-host w-full',
            style: { minHeight: p.minHeight || '8rem' },
            'data-placeholder': p.placeholder || '',
            'aria-describedby': describedBy || undefined,
            ref: ((el: Element | null) => {
              hostEl.value = el instanceof HTMLElement ? el : null;
            }) as any,
          }),
          parseError.value
            ? h(
                'div',
                {
                  id: parseErrorId || undefined,
                  class: 'choy-json-err border-t border-border px-3 py-1.5 text-xs text-destructive',
                  role: 'alert',
                },
                parseError.value,
              )
            : null,
        ],
      );
    };
  },
});

const ChoyJsonPopupCell = defineComponent({
  name: 'ChoyJsonPopupCell',
  inheritAttrs: false,
  props: {
    fieldValue: { type: Function, required: true },
    options: { type: Object, required: true },
    placeholder: String,
    nullable: Boolean,
    allowArray: Boolean,
  },
  setup(p, { attrs }) {
    const dialogOpen = ref(false);
    const draftRef = ref<JsonVal>(null);
    const editorRef = ref<{ commit?: () => boolean } | null>(null);

    const modelRef = computed<JsonVal>({
      get: () => (p.fieldValue as any)().value,
      set: v => {
        (p.fieldValue as any)().value = v as any;
      },
    });

    function compactPreview(v: JsonVal): string {
      const norm = normalizeIncoming(v);
      if (norm == null) return '';
      try {
        return JSON.stringify(norm);
      } catch {
        return '';
      }
    }

    function openPopup(): void {
      draftRef.value = normalizeIncoming(modelRef.value);
      dialogOpen.value = true;
    }

    function closePopup(): void {
      dialogOpen.value = false;
    }

    function confirmPopup(): void {
      const commit = editorRef.value?.commit;
      if (typeof commit === 'function' && commit() === false) return;
      modelRef.value = normalizeIncoming(draftRef.value);
      closePopup();
    }

    function onOpenChange(next: boolean): void {
      if (next) openPopup();
      else closePopup();
    }

    return () => {
      const controlId = attrs.id != null && String(attrs.id) !== '' ? String(attrs.id) : '';
      const labelledBy = attrs['aria-labelledby'] != null ? String(attrs['aria-labelledby']) : '';
      const describedBy = attrs['aria-describedby'] != null ? String(attrs['aria-describedby']) : '';
      const formInvalid = attrs['aria-invalid'] === true || attrs['aria-invalid'] === 'true';
      const preview = compactPreview(modelRef.value);
      const empty = preview === '';
      return h('div', { class: 'choy-json-popup min-w-0 w-full' }, [
        h(
          'button',
          {
            id: controlId || undefined,
            type: 'button',
            class: [
              'choy-json-popup-trigger flex h-8 w-full min-w-0 items-center truncate rounded-md border bg-background px-2 text-left font-mono text-xs',
              formInvalid ? 'border-destructive' : 'border-border',
              empty ? 'text-muted-foreground' : 'text-foreground',
            ],
            'data-testid': 'choy-json-popup-trigger',
            title: preview || p.placeholder || '',
            'aria-labelledby': labelledBy || undefined,
            'aria-describedby': describedBy || undefined,
            'aria-invalid': formInvalid ? 'true' : undefined,
            'aria-haspopup': 'dialog',
            'aria-expanded': dialogOpen.value ? 'true' : 'false',
            onClick: (e: Event) => {
              e.preventDefault();
              e.stopPropagation();
              openPopup();
            },
          },
          preview || p.placeholder || _t('Enter a JSON object'),
        ),
        h(
          ChoyDialog,
          {
            open: dialogOpen.value,
            'onUpdate:open': onOpenChange,
          },
          {
            default: () =>
              dialogOpen.value
                ? h(
                    ChoyDialogContent,
                    {
                      class:
                        'choy-json-popup-dialog flex max-h-[min(85vh,40rem)] w-[min(90vw,48rem)] max-w-[min(90vw,48rem)] flex-col gap-3',
                    },
                    {
                      default: () => [
                        h(ChoyDialogHeader, { class: 'shrink-0 text-start' }, () =>
                          h(ChoyDialogTitle, null, () => _t('Edit JSON')),
                        ),
                        h(ChoyJsonCell, {
                          ref: editorRef,
                          fieldValue: () => draftRef,
                          options: p.options,
                          placeholder: p.placeholder,
                          nullable: p.nullable,
                          allowArray: p.allowArray,
                          minHeight: '20rem',
                        }),
                        h(ChoyDialogFooter, { class: 'mt-1 shrink-0' }, () => [
                          h(
                            'button',
                            {
                              type: 'button',
                              class:
                                'inline-flex h-9 items-center justify-center rounded-md border border-border bg-background px-4 text-sm font-medium hover:bg-muted',
                              'data-testid': 'choy-json-popup-cancel',
                              onClick: (e: Event) => {
                                e.preventDefault();
                                closePopup();
                              },
                            },
                            _t('Cancel'),
                          ),
                          h(
                            'button',
                            {
                              type: 'button',
                              class:
                                'inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90',
                              'data-testid': 'choy-json-popup-ok',
                              onClick: (e: Event) => {
                                e.preventDefault();
                                confirmPopup();
                              },
                            },
                            _t('OK'),
                          ),
                        ]),
                      ],
                    },
                  )
                : null,
          },
        ),
      ]);
    };
  },
});
</script>

<style scoped>
/* vue-json-pretty ships neon syntax colors; map them onto product tokens. */
.choy-json-pretty-wrap :deep(.vjs-tree) {
  font-family: var(--choy-font-family-mono);
  font-size: var(--choy-font-size-sm);
  line-height: 1.45;
  color: var(--choy-color-foreground);
}

.choy-json-pretty-wrap :deep(.vjs-tree-node) {
  line-height: 1.45;
}

.choy-json-pretty-wrap :deep(.vjs-key) {
  color: var(--choy-color-muted-foreground);
}

.choy-json-pretty-wrap :deep(.vjs-value-string) {
  color: color-mix(in oklch, var(--choy-color-primary) 70%, var(--choy-color-foreground));
}

.choy-json-pretty-wrap :deep(.vjs-value-boolean),
.choy-json-pretty-wrap :deep(.vjs-value-number) {
  color: color-mix(in oklch, var(--choy-color-info) 78%, var(--choy-color-foreground));
}

.choy-json-pretty-wrap :deep(.vjs-value-null),
.choy-json-pretty-wrap :deep(.vjs-value-undefined),
.choy-json-pretty-wrap :deep(.vjs-comment) {
  color: var(--choy-color-muted-foreground);
}

.choy-json-pretty-wrap :deep(.vjs-tree-brackets:hover),
.choy-json-pretty-wrap :deep(.vjs-carets:hover),
.choy-json-pretty-wrap :deep(.vjs-tree-node-actions-item:hover) {
  color: var(--choy-color-primary);
}

.choy-json-pretty-wrap :deep(.vjs-tree-node.is-highlight),
.choy-json-pretty-wrap :deep(.vjs-tree-node:hover),
.choy-json-pretty-wrap :deep(.vjs-tree-node.dark.is-highlight),
.choy-json-pretty-wrap :deep(.vjs-tree-node.dark:hover) {
  background-color: color-mix(in oklch, var(--choy-color-primary) 10%, var(--choy-color-muted));
}

.choy-json-pretty-wrap :deep(.vjs-tree-node .vjs-tree-node-actions),
.choy-json-pretty-wrap :deep(.vjs-tree-node.dark .vjs-tree-node-actions) {
  background-color: color-mix(in oklch, var(--choy-color-primary) 10%, var(--choy-color-muted));
}

.choy-json-pretty-wrap :deep(.vjs-tree-node .vjs-indent-unit.has-line) {
  border-left-color: var(--choy-color-border);
}

.choy-json-pretty-wrap :deep(.vjs-carets),
.choy-json-pretty-wrap :deep(.vjs-tree-brackets) {
  color: var(--choy-color-muted-foreground);
}
</style>
