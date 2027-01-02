<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <!-- ================= Render Mode Dispatch ================= -->
  <!-- FORM mode -->
  <Field
    v-if="effectiveRenderMode === 'form'"
    v-show="visibleForm"
    data-anchor="choy.field-base"
    :data-inline-error-space="inlineErrorSpace"
    :data-invalid="formInvalid ? 'true' : undefined"
    :data-fit-width="fitWidthOn ? '' : undefined"
    :orientation="orientation"
    :class="formChromeClass"
    @focusout="onFieldFocusOut"
  >
    <div
      v-if="showLabelRow"
      class="choy-field-base__label-row flex items-center gap-1 text-sm font-normal text-muted-foreground"
    >
      <!--
        font-normal + muted beat Label defaults (font-medium); values stay regular + foreground.
        Native <label> only when `for` points at a labelable control; otherwise a div keeps
        `id` for aria-labelledby (Chrome flags orphan <label> without for/nesting).
      -->
      <FieldLabel
        v-if="resolvedLabel && labelHtmlFor"
        :id="formLabelId"
        :for="labelHtmlFor"
        class="text-sm font-normal"
        :class="labelToneClass"
      >
        {{ resolvedLabel }}
        <!--
          Reserve * width whenever conceptually required so display↔edit does not
          shift the help icon / label track (Col gutter keeps contentX; row still jitters).
        -->
        <span
          v-if="fieldRequired"
          data-slot="field-required"
          class="choy-field-base__required-slot inline-block w-[0.5em] shrink-0 text-center"
          aria-hidden="true"
        >
          <span v-if="showRequiredMark" class="text-destructive">*</span>
        </span>
      </FieldLabel>
      <div
        v-else-if="resolvedLabel"
        :id="formLabelId"
        data-slot="field-label"
        class="flex w-fit select-none items-center gap-2 text-sm font-normal leading-none"
        :class="labelToneClass"
      >
        {{ resolvedLabel }}
        <span
          v-if="fieldRequired"
          data-slot="field-required"
          class="choy-field-base__required-slot inline-block w-[0.5em] shrink-0 text-center"
          aria-hidden="true"
        >
          <span v-if="showRequiredMark" class="text-destructive">*</span>
        </span>
      </div>
      <span
        v-else-if="fieldRequired"
        data-slot="field-required"
        class="choy-field-base__required-slot inline-block w-[0.5em] shrink-0 text-center"
        aria-hidden="true"
      >
        <span v-if="showRequiredMark" class="text-destructive">*</span>
      </span>
      <TooltipProvider v-if="effectiveHelp">
        <Tooltip>
          <TooltipTrigger as-child>
            <button
              type="button"
              class="inline-flex cursor-help text-muted-foreground hover:text-foreground"
              data-slot="form-help"
              :aria-label="helpAccessibleLabel"
            >
              <CircleHelp class="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent>{{ effectiveHelp }}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </div>
    <FieldContent class="choy-field-base__content min-w-0">
      <FieldDescription v-if="effectiveHelp" :id="formHelpId" class="sr-only">
        {{ effectiveHelp }}
      </FieldDescription>
      <div
        class="choy-field-base__body relative min-w-0"
        :class="[formBodyClass, fitWidthOn ? 'w-auto max-w-full' : 'w-full']"
      >
      <div
        class="choy-field-base__value-row min-w-0"
        :class="showFieldBadge() || fitWidthOn ? 'flex items-center gap-2' : undefined"
      >
        <div
          class="choy-field-base__value min-w-0"
          :class="fitWidthOn || showFieldBadge() ? 'max-w-full' : 'w-full'"
        >
      <template v-if="preserveModeSlotForm">
        <div
          v-show="effectiveEditForm"
          class="choy-field-base__edit-wrap flex items-center gap-0.5"
          :class="fitWidthOn ? 'w-auto max-w-full' : 'w-full'"
        >
          <div class="choy-field-base__edit-control min-w-0" :class="fitWidthOn ? 'w-auto' : 'flex-1'">
            <slot
              name="edit"
              :fieldValue="valueForm"
              :record="recordForm"
              :readonly="false"
              :required="requiredForm"
              :visible="visibleForm"
              :inputName="inputName"
              :inputId="inputIdForm"
              :labelId="formLabelId"
              :describedBy="formDescribedBy"
              :invalid="formInvalid"
              :onFieldChange="onchangeHandlers.onChange"
              :triggerOnchange="onchangeHandlers.trigger"
              :onchangeRunning="onchangeHandlers.running?.value"
            />
          </div>
          <ChoyButton
            v-if="showTranslateAction"
            size="sm"
            variant="ghost"
            class="choy-field-base__translate-btn h-6 w-6 shrink-0 p-0 text-muted-foreground hover:text-primary focus:text-primary"
            :aria-label="translateAriaLabel"
            :title="translateAriaLabel"
            @click="translationsOpen = true"
          >
            <Languages class="size-4" />
          </ChoyButton>
          <ChoyButton
            v-if="showCompanyValuesAction"
            size="sm"
            variant="ghost"
            class="choy-field-base__company-values-btn h-6 w-6 shrink-0 p-0 text-muted-foreground hover:text-primary focus:text-primary"
            :aria-label="companyValuesAriaLabel"
            :title="companyValuesAriaLabel"
            @click="companyValuesOpen = true"
          >
            <Building2 class="size-4" />
          </ChoyButton>
        </div>
        <div
          v-show="!effectiveEditForm"
          class="choy-field-base__display-wrap"
          :aria-labelledby="resolvedLabel ? formLabelId : undefined"
        >
          <slot
            name="display"
            :fieldValue="valueForm"
            :record="recordForm"
            renderMode="form"
            :readonly="true"
            :required="false"
            :visible="visibleForm"
            :inputName="inputName"
            :inputId="inputIdForm"
            :labelId="formLabelId"
            :triggerOnchange="onchangeHandlers.trigger"
            :onchangeRunning="onchangeHandlers.running?.value"
          />
        </div>
      </template>
      <template v-else>
        <template v-if="effectiveEditForm">
          <div
            class="choy-field-base__edit-wrap flex items-center gap-0.5"
            :class="fitWidthOn ? 'w-auto max-w-full' : 'w-full'"
          >
            <div class="choy-field-base__edit-control min-w-0" :class="fitWidthOn ? 'w-auto' : 'flex-1'">
              <slot
                name="edit"
                :fieldValue="valueForm"
                :record="recordForm"
                :readonly="false"
                :required="requiredForm"
                :visible="visibleForm"
                :inputName="inputName"
                :inputId="inputIdForm"
                :labelId="formLabelId"
                :describedBy="formDescribedBy"
                :invalid="formInvalid"
                :onFieldChange="onchangeHandlers.onChange"
                :triggerOnchange="onchangeHandlers.trigger"
                :onchangeRunning="onchangeHandlers.running?.value"
              />
            </div>
            <ChoyButton
              v-if="showTranslateAction"
              size="sm"
              variant="ghost"
              class="choy-field-base__translate-btn h-6 w-6 shrink-0 p-0 text-muted-foreground hover:text-primary focus:text-primary"
              :aria-label="translateAriaLabel"
              :title="translateAriaLabel"
              @click="translationsOpen = true"
            >
              <Languages class="size-4" />
            </ChoyButton>
            <ChoyButton
              v-if="showCompanyValuesAction"
              size="sm"
              variant="ghost"
              class="choy-field-base__company-values-btn h-6 w-6 shrink-0 p-0 text-muted-foreground hover:text-primary focus:text-primary"
              :aria-label="companyValuesAriaLabel"
              :title="companyValuesAriaLabel"
              @click="companyValuesOpen = true"
            >
              <Building2 class="size-4" />
            </ChoyButton>
          </div>
        </template>
        <template v-else>
          <div class="choy-field-base__display-wrap" :aria-labelledby="resolvedLabel ? formLabelId : undefined">
            <slot
              name="display"
              :fieldValue="valueForm"
              :record="recordForm"
              renderMode="form"
              :readonly="true"
              :required="false"
              :visible="visibleForm"
              :inputName="inputName"
              :inputId="inputIdForm"
              :labelId="formLabelId"
              :triggerOnchange="onchangeHandlers.trigger"
              :onchangeRunning="onchangeHandlers.running?.value"
            />
          </div>
        </template>
      </template>
        </div>
        <ChoyBadge
          v-if="showFieldBadge()"
          variant="outline"
          data-slot="field-badge"
          data-testid="choy-field-badge"
          class="choy-field-base__badge shrink-0 self-center px-1.5 py-0 text-[11px] font-medium text-muted-foreground"
        >
          <slot name="badge">{{ fieldBadgeText }}</slot>
        </ChoyBadge>
      </div>
      <FieldTranslationsDialog
        v-if="showTranslateAction"
        v-model="translationsOpen"
        :store="binding.store as any"
        :record-id="panelRecordId"
        :field-name="leafFieldName"
        :field-label="resolvedLabel"
        :max-length="panelMaxLength"
        :draft-value="panelDraftValue"
        @saved="onTranslationsSaved"
      />
      <FieldCompanyValuesDialog
        v-if="showCompanyValuesAction"
        v-model="companyValuesOpen"
        :store="binding.store as any"
        :record-id="panelRecordId"
        :field-name="leafFieldName"
        :field-label="resolvedLabel"
        :field-type="companyValuesFieldType"
        :max-length="panelMaxLength"
        :draft-value="panelDraftValue"
        @saved="onCompanyValuesSaved"
      />
      <FieldError
        v-if="showErrorOverlay"
        :id="formErrorId"
        class="choy-field-base__error--overlay absolute start-0 top-full z-10 w-full"
      >
        {{ displayError }}
      </FieldError>
      </div>
      <FieldError v-if="showErrorFlow" :id="formErrorId">
        {{ displayError }}
      </FieldError>
      <!-- Chrome-only required: keep an associated error for aria-describedby. -->
      <p
        v-else-if="showChromeOnlySrError"
        :id="formErrorId"
        class="sr-only"
        data-slot="field-error-sr"
      >
        {{ accessibleClientError }}
      </p>
      <p
        v-else-if="showErrorReserve"
        class="choy-field-base__error-reserve invisible text-sm font-normal"
        data-slot="field-error"
        aria-hidden="true"
      >
        &nbsp;
      </p>
    </FieldContent>
  </Field>

  <!-- TABLE mode -->
  <ChoyTableColumn
    v-else-if="effectiveRenderMode === 'table' && columnVisible"
    :prop="String(binding.prop)"
    :label="resolvedLabel"
    :sortable="resolvedVColumnProps.sortable === true"
    :field-type="listFieldType"
    :vColumnProps="resolvedVColumnProps"
    v-slot="{ row, $index }"
  >
    <div
      class="choy-field-base__cell flex min-w-0 w-full items-center"
      :class="cellJustifyClass"
      v-show="cellVisibleForRow(row)"
      :data-field="inputName"
      :data-row-key="guessRowKey(row)"
    >
      <div
        class="choy-field-base__cell-item flex min-w-0 w-full items-center leading-none"
        :class="[
          { 'choy-field-base__cell-item--error': !!serverErrorForRow(row, $index) },
          cellJustifyClass,
          inlineErrorSpace === 'overlay' ? 'relative' : undefined,
        ]"
        :data-error="serverErrorForRow(row, $index) || undefined"
        :title="serverErrorForRow(row, $index) || undefined"
      >
        <!-- collapse/reserve: keep message out of the row; expose via title + sr-only.
             overlay: still set title so clipped gridcells keep a hover fallback. -->
        <span
          v-if="serverErrorForRow(row, $index) && inlineErrorSpace !== 'overlay'"
          :id="`${inputIdForRow(row)}-error`"
          class="sr-only"
        >{{ serverErrorForRow(row, $index) }}</span>
        <template v-if="effectiveEditForRow(row)">
          <slot
            name="edit"
            :fieldValue="valueForRow(row)"
            :record="recordForRow(row)"
            :readonly="false"
            :required="requiredForRow(row)"
            :visible="cellVisibleForRow(row)"
            :inputName="inputName"
            :inputId="inputIdForRow(row)"
            :labelId="`${inputIdForRow(row)}-label`"
            :describedBy="describedByForRow(row, $index)"
            :invalid="!!serverErrorForRow(row, $index)"
            :onFieldChange="onchangeHandlers.onChange"
            :triggerOnchange="onchangeHandlers.trigger"
            :onchangeRunning="onchangeHandlers.running?.value"
          />
        </template>
        <template v-else>
          <slot
            name="display"
            :fieldValue="valueForRow(row)"
            :record="recordForRow(row)"
            renderMode="table"
            :readonly="true"
            :required="false"
            :visible="cellVisibleForRow(row)"
            :inputName="inputName"
            :inputId="inputIdForRow(row)"
            :labelId="`${inputIdForRow(row)}-label`"
            :triggerOnchange="onchangeHandlers.trigger"
            :onchangeRunning="onchangeHandlers.running?.value"
          />
        </template>
        <!-- overlay: paint under the cell so ListView row height stays stable. -->
        <FieldError
          v-if="serverErrorForRow(row, $index) && inlineErrorSpace === 'overlay'"
          :id="`${inputIdForRow(row)}-error`"
          class="choy-field-base__error--overlay absolute start-0 top-full z-10 w-full whitespace-normal"
        >
          {{ serverErrorForRow(row, $index) }}
        </FieldError>
      </div>
    </div>
  </ChoyTableColumn>

  <!-- INLINE mode -->
  <div
    v-else-if="effectiveRenderMode === 'inline'"
    class="choy-field-base__inline inline-flex"
    :class="[
      showInlineError ? 'w-full min-w-0 flex-col' : 'items-center gap-1',
      inlineErrorSpace === 'overlay' ? 'relative' : undefined,
    ]"
    :data-inline-error-space="inlineErrorSpace"
    data-anchor="choy.field-base"
    v-show="visibleInline"
    @focusout="onFieldFocusOut"
  >
    <div
      v-if="showInlineError && displayError"
      class="choy-field-base__inline-wrap choy-field-base__inline-wrap--has-error flex w-full min-w-0 items-center gap-1.5"
    >
      <template v-if="effectiveEditInline">
        <slot
          name="edit"
          :fieldValue="valueForm"
          :record="recordForm"
          :readonly="false"
          :required="requiredInline"
          :visible="visibleInline"
          :inputName="inputName"
          :inputId="inputIdForm"
          :labelId="formLabelId"
          :describedBy="formDescribedBy"
          :invalid="formInvalid"
          :onFieldChange="onchangeHandlers.onChange"
          :triggerOnchange="onchangeHandlers.trigger"
          :onchangeRunning="onchangeHandlers.running?.value"
        />
      </template>
      <template v-else>
        <slot
          name="display"
          :fieldValue="valueForm"
          :record="recordForm"
          renderMode="inline"
          :readonly="true"
          :required="false"
          :visible="visibleInline"
          :inputName="inputName"
          :inputId="inputIdForm"
          :labelId="formLabelId"
          :triggerOnchange="onchangeHandlers.trigger"
          :onchangeRunning="onchangeHandlers.running?.value"
        />
      </template>
    </div>

    <div
      v-else
      class="choy-field-base__inline-wrap items-center gap-1.5"
      :class="[
        showInlineError ? 'flex w-full min-w-0' : 'inline-flex',
        { 'choy-field-base__inline-wrap--has-help': !!effectiveHelp },
      ]"
    >
      <template v-if="effectiveEditInline">
        <slot
          name="edit"
          :fieldValue="valueForm"
          :record="recordForm"
          :readonly="false"
          :required="requiredInline"
          :visible="visibleInline"
          :inputName="inputName"
          :inputId="inputIdForm"
          :labelId="formLabelId"
          :describedBy="formDescribedBy"
          :invalid="formInvalid"
          :onFieldChange="onchangeHandlers.onChange"
          :triggerOnchange="onchangeHandlers.trigger"
          :onchangeRunning="onchangeHandlers.running?.value"
        />
      </template>
      <template v-else>
        <slot
          name="display"
          :fieldValue="valueForm"
          :record="recordForm"
          renderMode="inline"
          :readonly="true"
          :required="false"
          :visible="visibleInline"
          :inputName="inputName"
          :inputId="inputIdForm"
          :labelId="formLabelId"
          :triggerOnchange="onchangeHandlers.trigger"
          :onchangeRunning="onchangeHandlers.running?.value"
        />
      </template>
      <TooltipProvider v-if="effectiveHelp">
        <Tooltip>
          <TooltipTrigger as-child>
            <button
              type="button"
              class="choy-field-base__help-btn m-0 inline-flex cursor-help items-center justify-center border-0 bg-transparent p-0 leading-none text-muted-foreground hover:text-foreground focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              data-slot="form-help"
              :aria-label="helpAccessibleLabel"
            >
              <CircleHelp class="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent>{{ effectiveHelp }}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </div>
    <p
      v-if="showErrorFlowInline"
      :id="formErrorId"
      class="choy-field-base__error mt-0 w-full whitespace-normal pb-2 text-sm font-normal leading-4 text-destructive"
      data-slot="field-error"
      :title="displayError || undefined"
      role="alert"
    >{{ displayError }}</p>
    <p
      v-else-if="showErrorOverlay"
      :id="formErrorId"
      class="choy-field-base__error choy-field-base__error--overlay absolute start-0 top-full z-10 w-full whitespace-normal text-sm font-normal leading-4 text-destructive"
      data-slot="field-error"
      :title="displayError || undefined"
      role="alert"
    >{{ displayError }}</p>
    <p
      v-else-if="showErrorReserve"
      :id="formErrorId"
      class="choy-field-base__error mt-0 min-h-4 w-full whitespace-normal pb-2 text-sm font-normal leading-4 text-destructive"
      data-slot="field-error"
      :class="{ invisible: !displayError }"
      :title="displayError || undefined"
      :role="displayError ? 'alert' : undefined"
      :aria-hidden="displayError ? undefined : true"
    >{{ displayError || '\u00a0' }}</p>
  </div>
</template>

<script setup lang="ts" generic="T extends BaseModel, V = unknown, View = V">
import type { RuleItem } from 'async-validator';
import type { BaseModel } from '@/core/rpc';
import type { TermReference } from '@/core/service/i18n';
import ChoyTableColumn from '@/web/web/components/table/ChoyTableColumn.vue';
import type { UseField, FieldEnv } from '@/web/web/composables/useField';
import type { ComputedRef, WritableComputedRef, Ref } from 'vue';
import { computed, inject, nextTick, onMounted, onBeforeUnmount, ref, useSlots, watch, getCurrentInstance } from 'vue';
import { useProvidedOnchange, getOnchangeController } from '@/web/web/composables/useOnchange';
import {
  FIELD_CLIENT_VALIDATORS_KEY,
  firstRuleError,
  isChromeOnlyRequiredFailure,
  resolveEffectiveClientRules,
} from '@/web/web/composables/fieldClientValidation';
import {
  FIELD_ERROR_SPACE_KEY,
  resolveFieldErrorSpace,
  type ChoyInlineErrorSpace,
} from '@/web/web/composables/fieldErrorSpace';
import { CircleHelp, Languages, Building2 } from 'lucide-vue-next';
import { cn, type ClassValue } from '@/web/web/lib/utils';
import ChoyButton from '@/web/web/components/button/ChoyButton.vue';
import ChoyBadge from '@/web/web/components/layout/ChoyBadge.vue';
import Field from '@/web/web/components/vendor/ui/field/Field.vue';
import FieldContent from '@/web/web/components/vendor/ui/field/FieldContent.vue';
import FieldDescription from '@/web/web/components/vendor/ui/field/FieldDescription.vue';
import FieldError from '@/web/web/components/vendor/ui/field/FieldError.vue';
import FieldLabel from '@/web/web/components/vendor/ui/field/FieldLabel.vue';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/web/web/components/vendor/ui/tooltip';
import { createTranslate, getGlobalComposer } from '@/web/web/i18n/translate';
import { resolveFieldLabel } from '@/web/web/composables/resolveFieldLabel';
import { resolveFieldHelp } from '@/web/web/composables/resolveFieldHelp';
import { FIELD_PRESENTATION_FIELDS_GET_ATTRS } from '@/web/web/stores/fieldsGet';
import FieldTranslationsDialog from './ChoyFieldTranslationsDialog.vue';
import FieldCompanyValuesDialog from './ChoyFieldCompanyValuesDialog.vue';
import { handleFieldFocusOutEvent } from './fieldOwnedPortalFocus';
import { defaultListColumnAlignForFieldType } from './numericFieldHelpers';
import { defaultListColumnSortable } from './listColumnSortable';
import { defaultListColumnMinWidth } from './listColumnSizeDefaults';
import { dataTableColumnJustifyClass } from '@/web/web/components/internal/dataTableHelpers';

export type { ChoyInlineErrorSpace };

/** Extra class merged onto the form field chrome root. */
export type FormItemProps = {
  class?: ClassValue;
};

/** Form-mode label/control layout; ignored for table / inline. */
export type FieldOrientation = 'horizontal' | 'vertical';

export type FieldStatePredicate<T, V> = (args: { record: T; value: V | null; env: FieldEnv }) => boolean;
export type FieldStateExpr<T, V> = boolean | FieldStatePredicate<T, V>;

defineOptions({ name: 'ChoyFieldBase' });

const { _t } = createTranslate('web', { scope: 'web/components/field/ChoyFieldBase' });

const props = withDefaults(
  defineProps<{
    binding: UseField<T, V>;
    label?: string;
    /**
     * Explicit help tip (translated). When non-empty, wins over FieldsGet / meta.help so
     * form views can guarantee form-help without waiting on FieldsGet overlay.
     */
    help?: string;
    rules?: RuleItem[];
    /**
     * Explicit control id; otherwise `fld-${prop}`.
     * Nested ManyToOne editors prefix the store id so host and inline forms can share a prop name.
     * Label `for` and slot `inputId` share this.
     */
    id?: string;
    /**
     * When true (default) and the form control is editable, FieldLabel uses `for=inputId`.
     * Set false for composite / non-labelable controls (html, json, o2m, trees): title
     * renders as a non-label element with `id`, and the control uses `aria-labelledby`.
     */
    labelForControl?: boolean;
    formItemProps?: Partial<FormItemProps>;
    vColumnProps?: Record<string, unknown>;
    /**
     * Form chrome only: label | value (`horizontal`, default) or label above value (`vertical`).
     * Table / inline modes ignore this.
     */
    orientation?: FieldOrientation;
    /**
     * Hide the form label row (title, required asterisk, help tooltip).
     * Prefer this over `label=""` when a Section/Tab already titles the block —
     * empty `label` only clears the text and can leave a lone help icon.
     * Help remains available via the sr-only FieldDescription when present.
     */
    hideLabel?: boolean;
    /**
     * Suppress the help tip (and sr-only FieldDescription) even when FieldsGet /
     * meta.help is set. Use in compact chrome (e.g. Preferences, statusbar ribbon)
     * where the tip competes with the control itself.
     */
    hideHelp?: boolean;
    /**
     * Optional status chip rendered after the form value (display + edit).
     * Prefer this over wrapping the field for Built-in / Default style markers.
     * `#badge` slot overrides the text when both are set.
     */
    badge?: string;
    /**
     * Shrink form chrome to the control (+ badge) instead of stretching `w-full`.
     * Sheet title Name and other inline identity fields use this; default fields stay full width.
     */
    fitWidth?: boolean;
    toView?: (raw: V) => View;
    fromView?: (v: View) => V;
    required?: FieldStateExpr<T, V>;
    readonly?: FieldStateExpr<T, V>;
    visible?: FieldStateExpr<T, V>;
    cellVisible?: FieldStateExpr<T, V>;
    renderMode?: 'auto' | 'form' | 'table' | 'inline';
    preserveModeSlot?: boolean;
    showInlineError?: boolean;
    /**
     * Vertical layout for field errors under the control.
     * When unset, inherits FIELD_ERROR_SPACE_KEY from Form/List/Settings (else collapse).
     * collapse: no empty reserve; reserve: always hold space; overlay: absolute under control.
     */
    inlineErrorSpace?: ChoyInlineErrorSpace;
  }>(),
  {
    rules: () => [],
    formItemProps: () => ({}),
    vColumnProps: () => ({}),
    orientation: 'horizontal',
    hideLabel: false,
    hideHelp: false,
    fitWidth: false,
    visible: true,
    cellVisible: true,
    required: false,
    readonly: false,
    renderMode: 'auto',
    preserveModeSlot: false,
    showInlineError: false,
    labelForControl: true,
  }
);

const binding = props.binding;

const leafFieldName = computed(() => {
  const prop = String(binding.prop || '');
  return prop.split('.').filter(Boolean).pop() || prop;
});

const modelStore = computed(() => {
  return binding.store as
    | {
        getFieldMeta?: (name: string) => typeof binding.meta;
        getFieldsGetTranslatedString?: (name: string) => string | undefined;
        getFieldsGetTranslatedHelp?: (name: string) => string | undefined;
        ensureFieldsGet?: (fields?: string[], attributes?: string[]) => Promise<unknown>;
      }
    | undefined;
});

/** Effective meta: FieldsGet overlay over static binding.meta (D6 / P5). */
const effectiveFieldMeta = computed(() => {
  const leaf = leafFieldName.value;
  return modelStore.value?.getFieldMeta?.(leaf) ?? binding.meta;
});

/** Field type used for list column defaults (align / sortable / minWidth / embed-auto). */
const listFieldType = computed(() => {
  // Dotted related paths must use binding.meta (the leaf field), never a same-named
  // root-store field from effectiveFieldMeta.
  const propPath = String(binding.prop || '');
  const isDotted = propPath.includes('.');
  const typeMeta = (
    isDotted
      ? ((binding.meta as { type?: unknown } | undefined) ??
        (effectiveFieldMeta.value as { type?: unknown } | undefined))
      : ((effectiveFieldMeta.value as { type?: unknown } | undefined) ??
        (binding.meta as { type?: unknown } | undefined))
  ) as { type?: unknown } | undefined;
  const t = typeMeta?.type;
  return t == null || t === '' ? '' : String(t);
});

/** List columns: default align + sortable + minWidth by field type; explicit vColumnProps win. */
const resolvedVColumnProps = computed(() => {
  const incoming = { ...(props.vColumnProps || {}) } as Record<string, unknown>;
  const propPath = String(binding.prop || '');
  const isDotted = propPath.includes('.');
  const typeMeta = (
    isDotted
      ? ((binding.meta as { type?: unknown } | undefined) ??
        (effectiveFieldMeta.value as { type?: unknown } | undefined))
      : ((effectiveFieldMeta.value as { type?: unknown } | undefined) ??
        (binding.meta as { type?: unknown } | undefined))
  ) as
    | {
        type?: unknown;
        shouldCreateColumn?: boolean;
        storageKind?: string;
        computedKind?: string;
      }
    | undefined;
  const fieldType = typeMeta?.type ?? listFieldType.value;

  let next = incoming;
  if (incoming.align == null || String(incoming.align).trim() === '') {
    const align = defaultListColumnAlignForFieldType(fieldType);
    if (align) next = { ...next, align };
  }
  if (incoming.sortable == null) {
    next = { ...next, sortable: defaultListColumnSortable(fieldType, typeMeta) };
  }
  const hasWidth = incoming.width != null && String(incoming.width).trim() !== '';
  const hasMinWidth =
    typeof incoming.minWidth === 'number'
      ? incoming.minWidth > 0
      : incoming.minWidth != null && String(incoming.minWidth).trim() !== '';
  if (!hasWidth && !hasMinWidth) {
    const minWidth = defaultListColumnMinWidth(fieldType, binding.prop);
    if (minWidth != null) next = { ...next, minWidth };
  }
  return next;
});

const cellJustifyClass = computed(() => dataTableColumnJustifyClass(resolvedVColumnProps.value.align));

const resolvedLabel = computed(() => {
  if (props.hideLabel) return '';
  const prop = String(binding.prop || '');
  const leaf = leafFieldName.value;
  return resolveFieldLabel({
    label: props.label,
    prop,
    meta: effectiveFieldMeta.value,
    fieldsGetTranslatedString: modelStore.value?.getFieldsGetTranslatedString?.(leaf),
    composer: getGlobalComposer(),
  });
});

const effectiveHelp = computed(() => {
  if (props.hideHelp) return '';
  const propHelp = String(props.help || '').trim();
  if (propHelp) return propHelp;
  const leaf = leafFieldName.value;
  return resolveFieldHelp({
    meta: effectiveFieldMeta.value as { help?: string; helpText?: TermReference } | undefined,
    fieldsGetTranslatedHelp: modelStore.value?.getFieldsGetTranslatedHelp?.(leaf),
    composer: getGlobalComposer(),
  });
});

const helpAccessibleLabel = computed(() => {
  const help = effectiveHelp.value;
  const label = String(resolvedLabel.value || leafFieldName.value || '').trim();
  // Tip only mounts when help is non-empty; keep label context when available.
  return label ? `${label}: ${help}` : help;
});

function ensurePresentationFieldsGet() {
  // Presentation overlay (string/help + ACL isReadonly). Run in display and edit:
  // ClientModel static meta may omit help; FieldsGet is the source for form-help tips.
  // Also re-run when switching display → edit so deny-write → isReadonly is visible.
  const store = modelStore.value;
  const leaf = leafFieldName.value;
  if (!store?.ensureFieldsGet || !leaf) return;
  void store
    .ensureFieldsGet([leaf], [...FIELD_PRESENTATION_FIELDS_GET_ATTRS])
    .catch(() => {
      // Presentation overlay is best-effort; static meta remains in effect.
    });
}

onMounted(() => {
  ensurePresentationFieldsGet();
});

watch(
  () => binding.env.isEditMode,
  (editing) => {
    if (editing) ensurePresentationFieldsGet();
  }
);

const translationsOpen = ref(false);
const companyValuesOpen = ref(false);

/** Record id shared by translate / company-values panels. */
const panelRecordId = computed(() => {
  try {
    const record = binding.recordRef?.()?.value as { Id?: unknown } | undefined;
    const id = String(record?.Id ?? '').trim();
    return id || '';
  } catch {
    return '';
  }
});

const showTranslateAction = computed(() => {
  if (effectiveRenderMode.value !== 'form') return false;
  if (!binding.env.isEditMode) return false;
  if (!panelRecordId.value) return false;
  if (!binding.store) return false;
  const meta = effectiveFieldMeta.value as { translate?: boolean } | undefined;
  return meta?.translate === true;
});

const showCompanyValuesAction = computed(() => {
  if (effectiveRenderMode.value !== 'form') return false;
  if (!binding.env.isEditMode) return false;
  if (!panelRecordId.value) return false;
  if (!binding.store) return false;
  const meta = effectiveFieldMeta.value as { companyDependent?: boolean } | undefined;
  return Boolean(meta && meta.companyDependent === true);
});

const companyValuesFieldType = computed(() => {
  const type = (effectiveFieldMeta.value as { type?: string } | undefined)?.type;
  if (type == null) return undefined;
  const trimmed = String(type).trim();
  return trimmed ? trimmed : undefined;
});

const panelMaxLength = computed(() => {
  const meta = effectiveFieldMeta.value as { size?: number } | undefined;
  const size = meta?.size;
  return typeof size === 'number' && Number.isInteger(size) && size > 0 ? size : undefined;
});

const translateAriaLabel = computed(() => {
  const label = String(resolvedLabel.value || leafFieldName.value || '').trim();
  return label ? _t('Translate: %s', label) : _t('Translate field');
});

const companyValuesAriaLabel = computed(() => {
  const fromLabel = String(resolvedLabel.value || '').trim();
  const fromLeaf = String(leafFieldName.value || '').trim();
  const label = fromLabel || fromLeaf;
  return label ? _t('Company values: %s', label) : _t('Company values');
});

/** Current form draft (current UI lang / active company unwrap); seeded into dialogs on open. */
const panelDraftValue = computed(() => {
  const fieldRef = valueForm() as WritableComputedRef<View>;
  const v = fieldRef.value;
  return v == null ? '' : String(v);
});

function onTranslationsSaved(nextValue: string | null) {
  try {
    const fieldRef = valueForm() as WritableComputedRef<View>;
    if (fieldRef) {
      fieldRef.value = nextValue as View;
    }
  } catch {
    // Ignore draft write failures; Browse already refreshed server state.
  }
}

function onCompanyValuesSaved(nextValue: unknown) {
  try {
    const fieldRef = valueForm() as WritableComputedRef<View> | null | undefined;
    if (fieldRef == null) return;
    fieldRef.value = nextValue as View;
  } catch (_err) {
    // Ignore draft write failures; Browse already refreshed server state.
  }
}

/* ===================== Render Mode Dispatch ===================== */
// Inject a render mode override (for example, Kanban cards provide inline)
const injectedRenderOverride = inject<'inline' | 'form' | 'table' | 'auto' | null>('choy-field-render-override', null);
const effectiveRenderMode = computed(() => {
  const rm = props.renderMode || 'auto';
  if (rm !== 'auto') return rm;
  if (injectedRenderOverride) return injectedRenderOverride;
  const presentation = binding.env.fieldPresentation;
  if (presentation === 'form') return 'form';
  if (presentation === 'cell') return 'table';
  // 'none' (and missing): compact inline — never silent Form or table chrome.
  return 'inline';
});
const showInlineError = computed(() => props.showInlineError === true);
const injectedErrorSpace = inject(FIELD_ERROR_SPACE_KEY, null);
const inlineErrorSpace = computed<ChoyInlineErrorSpace>(() =>
  resolveFieldErrorSpace(props.inlineErrorSpace, injectedErrorSpace),
);
/** form/table paint errors by space; inline still requires showInlineError. */
const errorPaintActive = computed(() => {
  const mode = effectiveRenderMode.value;
  if (mode === 'form' || mode === 'table') return true;
  return showInlineError.value;
});
const formBodyClass = computed(() =>
  inlineErrorSpace.value === 'overlay' ? 'relative' : undefined,
);
const preserveModeSlotForm = computed(() => props.preserveModeSlot === true);

/* Derive INLINE-mode state from form logic without form chrome. */
const visibleInline = computed(() => visibleForm.value); // Reuse visibleForm as the visibility gate
const readonlyInline = computed(() => readonlyForm.value);
const requiredInline = computed(() => requiredForm.value);
const effectiveEditInline = computed(() => binding.env.isEditMode && visibleInline.value && !readonlyInline.value);

// Unwrap row records to the actual business record (row-level detection, not snapshot-level QueryKind):
// - Legacy grouped-tree detail row: { type:'record', record:{...} }
// - New controller RecordRow: { kind:'record', payload:{...} } // DataSetSnapshot.kind is now 'search' | 'group'
function unwrapRecord(row: any): any {
  if (!row) return row;
  if (row.type === 'record' && row.record) return row.record;
  if (row.kind === 'record' && row.payload) return row.payload;
  if (row.payload && typeof row.payload === 'object') return row.payload; // Fallback
  return row;
}

// Inject the field error map from the form view
const fieldErrors = inject<Ref<Map<string, string>> | null>('field-errors', null);

// Standalone List S2: only the active editing row may enter table edit mode.
const listEditingRowId = inject<Ref<string | null>>('list-editing-row-id', ref(null));

// Compute the server error for the current field in the form container
const serverError = computed(() => {
  if (!fieldErrors?.value) return undefined;
  return fieldErrors.value.get(String(binding.prop)) || undefined;
});

/* Server error for a list cell, matched only by row Id or index */
function serverErrorForRow(row: any, rowIndex?: number): string | undefined {
  const map = fieldErrors?.value;
  if (!map) return undefined;

  const base = String(inputName.value || '');
  if (!base) return undefined;

  const segs = base.split('.').filter(Boolean);
  if (segs.length < 2) return undefined;

  const lastCollectionIdx = segs.length - 2;
  const lastCollection = segs[lastCollectionIdx];

  // Read Id from the real record
  const rec = unwrapRecord(row);
  const rowId = rec?.Id ?? null;
  const tryKeys: string[] = [];

  // Use an Id selector for the last segment
  if (rowId != null) {
    const withLastId = [...segs.slice(0, lastCollectionIdx), `${lastCollection}(id=${String(rowId)})`, ...segs.slice(lastCollectionIdx + 1)].join('.');
    tryKeys.push(withLastId);
  }

  // Use an index selector for the last segment
  if (typeof rowIndex === 'number' && rowIndex >= 0) {
    const withLastIdx = [...segs.slice(0, lastCollectionIdx), `${lastCollection}[${rowIndex}]`, ...segs.slice(lastCollectionIdx + 1)].join('.');
    tryKeys.push(withLastIdx);
  }

  for (const k of tryKeys) {
    const msg = map.get(k);
    if (msg) return msg;
  }
  return undefined;
}

/* ===================== Unified onchange handling (automatic mode) ===================== */
function createOnchangeHandlers() {
  const usedStore: any = binding.store || binding.relationStore;
  if (!usedStore) {
    return {
      onChange: async () => {},
      trigger: async (_?: string | string[]) => {},
      running: undefined as any,
    };
  }
  const injected = useProvidedOnchange();
  const ctrl = injected || getOnchangeController(usedStore);

  async function onChange() {
    await ctrl.flush();
  }

  async function trigger(fieldPath?: string | string[]) {
    if (!fieldPath) return ctrl.flush();
    await ctrl.force(fieldPath);
  }

  return { onChange, trigger, running: ctrl.running };
}
const onchangeHandlers = createOnchangeHandlers();
/* ================== /Unified onchange handling ======================= */

/* Input control identifiers */
const inputName = computed(() => String(binding.prop));
let __autoRowKey = 0;
function guessRowKey(row: any): string {
  const rec = unwrapRecord(row);
  return String(row?.__rowKey ?? row?.key ?? rec?.Id ?? ++__autoRowKey);
}
/** Nested ManyToOne editors sit inside the host form and reuse the same field names. */
function nestedFieldIdScope(): string {
  const raw = String((binding.store as { storeId?: unknown } | undefined)?.storeId || '').trim();
  if (!raw.startsWith('m2o-nested-')) return '';
  return raw.replace(/[^A-Za-z0-9_-]+/g, '_');
}
const inputIdForm = computed(() => {
  const explicit = typeof props.id === 'string' ? props.id.trim() : '';
  if (explicit) return explicit;
  const scope = nestedFieldIdScope();
  return scope ? `fld-${scope}-${inputName.value}` : `fld-${inputName.value}`;
});
/** Stable id on the form title for aria-labelledby when native `for` is omitted. */
const formLabelId = computed(() => `${inputIdForm.value}-label`);
const inputIdForRow = (row: T) => `${inputIdForm.value}-${guessRowKey(row)}`;
/** Table edit: wire control to the cell error node (sr-only or overlay) when present. */
function describedByForRow(row: T, rowIndex?: number): string | undefined {
  if (!serverErrorForRow(row, rowIndex)) return undefined;
  return `${inputIdForRow(row)}-error`;
}

/* View mapping for slot rendering */
const viewBinding =
  props.toView || props.fromView
    ? binding.asView<View, V>({
        toView: props.toView ?? ((r: V) => r as unknown as View),
        fromView: props.fromView ?? ((v: View) => v as unknown as V),
      })
    : null;

/* Raw values */
const rawValueForm = (() => binding.fieldRef()) as () => WritableComputedRef<V>;
const rawValueForRow = ((row: T) => () => binding.fieldRefOf(unwrapRecord(row) as any)) as (row: T) => () => WritableComputedRef<V>;

/* View values */
const valueForm = (() =>
  (viewBinding ? viewBinding.fieldValue() : (binding.fieldRef() as unknown)) as WritableComputedRef<View>) as () => WritableComputedRef<View>;
const valueForRow = ((row: T) => () =>
  (viewBinding
    ? viewBinding.fieldValueOfRow(unwrapRecord(row) as any)
    : (binding.fieldRefOf(unwrapRecord(row) as any) as unknown)) as WritableComputedRef<View>) as (row: T) => () => WritableComputedRef<View>;

/* Record refs */
const recordFormRef = binding.recordRef();
const recordForm = (() => recordFormRef) as () => ComputedRef<T>;
const recordForRow = ((row: T) => {
  const c = computed(() => unwrapRecord(row) as T) as ComputedRef<T>;
  return () => c;
}) as (row: T) => () => ComputedRef<T>;

/* Metadata flags (effective meta includes FieldsGet ACL overlay) */
const metaRequired = computed(() => {
  // Dotted related paths must use binding.meta (leaf), never a same-named root field.
  const propPath = String(binding.prop || '');
  if (propPath.includes('.')) {
    return (binding.meta as { notNull?: boolean } | undefined)?.notNull === true;
  }
  return effectiveFieldMeta.value?.notNull === true;
});
const metaReadonly = computed(() => effectiveFieldMeta.value?.isReadonly === true);

/* Evaluation helper */
function evalFlag(flag: FieldStateExpr<T, V> | undefined, rec: T, v: V | undefined, def = false) {
  if (typeof flag === 'function') {
    return !!flag({
      record: rec,
      value: (v ?? null) as V | null,
      env: binding.env,
    });
  }
  if (typeof flag === 'boolean') return flag;
  return def;
}

/* Form-level visible/readonly/required state */
const visibleForm = computed(() => evalFlag(props.visible, recordForm().value, rawValueForm().value, true));
const readonlyForm = computed(() => {
  if (!binding.env.isEditMode) return true;
  if (metaReadonly.value) return true;
  return evalFlag(props.readonly, recordForm().value, rawValueForm().value, false);
});
/** Conceptual required (meta.notNull / :required) — client rules and edit-time chrome. */
const fieldRequired = computed(() => {
  if (metaRequired.value) return true;
  return evalFlag(props.required, recordForm().value, rawValueForm().value, false);
});
/** Editable required: only when the control can be filled in edit mode. */
const requiredForm = computed(() => {
  if (!binding.env.isEditMode) return false;
  if (readonlyForm.value) return false;
  return fieldRequired.value;
});
/** Paint * only while editable; fieldRequired still reserves the slot in display. */
const showRequiredMark = computed(() => requiredForm.value);

const slots = useSlots();

/** Trimmed badge prop text (empty/whitespace → hidden unless #badge slot is used). */
const fieldBadgeText = computed(() => String(props.badge ?? '').trim());

/**
 * Form-mode status chip after the value; #badge slot or non-empty badge prop.
 * Read slots each evaluation so conditional #badge mounts stay in sync.
 */
function showFieldBadge(): boolean {
  return Boolean(slots.badge) || fieldBadgeText.value !== '';
}

/** Shrink form field to control width (see fitWidth prop). */
const fitWidthOn = computed(() => props.fitWidth === true);

/** Form label chrome (title / * / help tip). Off when hideLabel. */
const showLabelRow = computed(
  () => !props.hideLabel && Boolean(resolvedLabel.value || effectiveHelp.value || fieldRequired.value)
);

const effectiveEditForm = computed(() => binding.env.isEditMode && visibleForm.value && !readonlyForm.value);
/**
 * Native label `for` only when an editable labelable control owns `inputId`.
 * Otherwise the title is a div + `labelId` / aria-labelledby (no orphan <label>).
 */
const labelHtmlFor = computed(() => {
  if (!props.labelForControl) return '';
  if (!effectiveEditForm.value) return '';
  return inputIdForm.value;
});

/* Column-level visibility control */
const columnVisible = computed(() => (typeof props.visible === 'boolean' ? !!props.visible : true));

/* Row-level state, unwrapping grouped detail rows */
const cellVisibleForRow = (row: T) => {
  const rec = unwrapRecord(row) as T;
  const raw = rawValueForRow(row)().value;
  if (props.cellVisible !== undefined) return evalFlag(props.cellVisible, rec, raw, true);
  if (typeof props.visible === 'function') return evalFlag(props.visible, rec, raw, true);
  return true;
};
const readonlyForRow = (row: T) => {
  if (!binding.env.isEditMode) return true;
  if (metaReadonly.value) return true;
  const rec = unwrapRecord(row) as T;
  return evalFlag(props.readonly, rec, rawValueForRow(row)().value, false);
};
const requiredForRow = (row: T) => {
  if (!binding.env.isEditMode) return false;
  if (readonlyForRow(row)) return false;
  if (metaRequired.value) return true;
  const rec = unwrapRecord(row) as T;
  return evalFlag(props.required, rec, rawValueForRow(row)().value, false);
};
const effectiveEditForRow = (row: T) => {
  if (!binding.env.isEditMode || !cellVisibleForRow(row) || readonlyForRow(row)) return false;
  // Top-level list S2 only: nested relation tables (field-prefix / O2M lines) keep their own row ids.
  if (listEditingRowId.value != null && !binding.env.fieldPrefix) {
    const rec = unwrapRecord(row);
    const id = rec?.Id;
    if (id == null || String(id) !== String(listEditingRowId.value)) return false;
  }
  return true;
};

/* Clear server errors when the field value changes, after all variable definitions */
watch(
  () => rawValueForm().value,
  () => {
    if (serverError.value && fieldErrors?.value) {
      fieldErrors.value.delete(String(binding.prop));
    }
  }
);

/* Server errors are shown via dedicated alert nodes; client rules also gate submit.
 * Auto-required (meta.notNull / :required) fails validation with toast + invalid chrome
 * but does not paint inline copy; explicit :rules messages still paint. */
const fieldClientValidators = inject(FIELD_CLIENT_VALIDATORS_KEY, null);
const clientRuleError = ref('');
/** False when the only client failure is auto-required (chrome-only). */
const clientRuleShowsMessage = ref(true);
/** Client rule state stays hidden until blur or FormView submit validation. */
const clientRulesRevealed = ref(false);
const displayError = computed(() => {
  if (serverError.value) return serverError.value;
  if (clientRulesRevealed.value && clientRuleError.value && clientRuleShowsMessage.value) {
    return clientRuleError.value;
  }
  return undefined;
});
/** Revealed client/server message including chrome-only required (for a11y association). */
const accessibleClientError = computed(() => {
  if (serverError.value) return serverError.value;
  if (clientRulesRevealed.value && clientRuleError.value) return clientRuleError.value;
  return undefined;
});
const showChromeOnlySrError = computed(
  () =>
    errorPaintActive.value &&
    !!accessibleClientError.value &&
    !displayError.value,
);
const showErrorReserve = computed(
  () =>
    errorPaintActive.value &&
    inlineErrorSpace.value === 'reserve' &&
    !displayError.value &&
    !showChromeOnlySrError.value,
);
/** Document-flow error row (collapse/reserve when a message is present). */
const showErrorFlow = computed(
  () =>
    errorPaintActive.value &&
    !!displayError.value &&
    inlineErrorSpace.value !== 'overlay',
);
const showErrorOverlay = computed(
  () =>
    errorPaintActive.value &&
    !!displayError.value &&
    inlineErrorSpace.value === 'overlay',
);
/** Inline mode: flow errors only when showInlineError is on (not overlay). */
const showErrorFlowInline = computed(
  () =>
    showInlineError.value &&
    !!displayError.value &&
    inlineErrorSpace.value !== 'overlay',
);
const formHelpId = computed(() => (effectiveHelp.value ? `${inputIdForm.value}-help` : ''));
const formErrorId = computed(() => `${inputIdForm.value}-error`);
const formDescribedBy = computed(() => {
  const parts: string[] = [];
  if (accessibleClientError.value) parts.push(formErrorId.value);
  if (effectiveHelp.value) parts.push(formHelpId.value);
  return parts.length ? parts.join(' ') : undefined;
});
/** Invalid chrome (border / label) when revealed client failure or server error — even if chrome-only required. */
const formInvalid = computed(
  () => !!serverError.value || (clientRulesRevealed.value && !!clientRuleError.value),
);
const labelToneClass = computed(() =>
  formInvalid.value ? 'text-destructive' : 'text-muted-foreground',
);
// Keep absolute overlay errors reachable when they extend past a scrollport.
// Use nearest (not a window-only rect check) so nested panel scrollers are honored.
watch(
  () => (showErrorOverlay.value ? ([formErrorId.value, displayError.value ?? ''] as const) : null),
  async key => {
    if (!key || typeof document === 'undefined') return;
    const [errorId] = key;
    if (!errorId) return;
    await nextTick();
    const el = document.getElementById(errorId);
    if (!el || typeof el.scrollIntoView !== 'function') return;
    try {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } catch {
      // Headless layout may not implement scrolling.
    }
  },
);
const formChromeClass = computed(() =>
  cn(
    'choy-field-base p-0',
    fitWidthOn.value ? 'w-auto max-w-full' : 'w-full',
    props.formItemProps?.class,
  ),
);

let clientRulesEvalSeq = 0;

async function evaluateClientRules(opts?: { reveal?: boolean }): Promise<string> {
  if (!binding.env.isEditMode || readonlyForm.value || !visibleForm.value) {
    clientRuleError.value = '';
    clientRuleShowsMessage.value = true;
    return '';
  }
  const seq = ++clientRulesEvalSeq;
  const effectiveRules = resolveEffectiveClientRules({
    required: fieldRequired.value,
    rules: props.rules,
    requiredMessage: _t('Required'),
  });

  let message = '';
  let chromeOnlyRequired = false;
  const prefix = binding.env.fieldPrefix ? String(binding.env.fieldPrefix) : '';
  if (prefix) {
    // Nested relation column (one FieldBase per column): validate each line via
    // row refs. Parent path lookup (e.g. Lines.Name) is undefined — empty tables pass.
    const draft = recordForm().value as Record<string, unknown> | null | undefined;
    const collection = draft ? draft[prefix] : undefined;
    const rows = Array.isArray(collection) ? collection : [];
    for (const row of rows) {
      const rowVal = rawValueForRow(row as T)().value;
      const rowMessage = await firstRuleError(effectiveRules, rowVal);
      if (rowMessage) {
        message = rowMessage;
        chromeOnlyRequired = isChromeOnlyRequiredFailure({
          required: fieldRequired.value,
          rules: props.rules,
          value: rowVal,
        });
        break;
      }
    }
  } else {
    const value = rawValueForm().value;
    chromeOnlyRequired = isChromeOnlyRequiredFailure({
      required: fieldRequired.value,
      rules: props.rules,
      value,
    });
    message = await firstRuleError(effectiveRules, value);
  }
  // Ignore superseded evaluations so rapid edit/blur/submit cannot paint stale errors.
  if (seq !== clientRulesEvalSeq) return message;
  clientRuleError.value = message;
  // Auto-required empty: block submit / toast, paint invalid chrome, skip inline copy.
  clientRuleShowsMessage.value = !(message && chromeOnlyRequired);
  if (opts?.reveal) clientRulesRevealed.value = true;
  return message;
}

function onFieldFocusOut(ev: FocusEvent) {
  handleFieldFocusOutEvent(ev, () => {
    // Reveal only when evaluateClientRules actually runs (editable + visible).
    void evaluateClientRules({ reveal: true });
  });
}

/** Per-instance key so list/table mounts of the same prop do not clobber each other. */
const clientValidatorKey = `field-client-validator:${getCurrentInstance()?.uid ?? Math.random().toString(36).slice(2)}`;
/** Form submit validation reveals messages so empty submit still surfaces errors. */
const validateForForm = () => evaluateClientRules({ reveal: true });

onMounted(() => {
  const map = fieldClientValidators;
  if (map) {
    map.set(clientValidatorKey, validateForForm);
  }
});

onBeforeUnmount(() => {
  const map = fieldClientValidators;
  if (map && map.get(clientValidatorKey) === validateForForm) {
    map.delete(clientValidatorKey);
  }
});

watch(
  () => {
    const prefix = binding.env.fieldPrefix ? String(binding.env.fieldPrefix) : '';
    const valueSource = prefix
      ? (recordForm().value as Record<string, unknown> | null | undefined)?.[prefix]
      : rawValueForm().value;
    return [
      valueSource,
      props.rules,
      fieldRequired.value,
      binding.env.isEditMode,
      readonlyForm.value,
      visibleForm.value,
    ] as const;
  },
  () => {
    void evaluateClientRules();
  },
  // Shallow: rules arrays are often recreated inline; deep walk re-validates every tick.
  { immediate: true },
);

watch(
  () => binding.env.isEditMode,
  isEdit => {
    if (!isEdit) clientRulesRevealed.value = false;
  },
);

/* Slot type declarations */
defineSlots<{
  edit(args: {
    fieldValue: () => WritableComputedRef<View>;
    record: () => ComputedRef<T>;
    readonly: boolean;
    required: boolean;
    visible: boolean;
    inputName: string | undefined;
    inputId: string | undefined;
    labelId?: string;
    describedBy?: string;
    invalid?: boolean;
    onFieldChange: () => Promise<void>;
    triggerOnchange: (fp?: string | string[]) => Promise<void>;
    onchangeRunning: boolean | undefined;
  }): any;
  display(args: {
    fieldValue: () => WritableComputedRef<View>;
    record: () => ComputedRef<T>;
    renderMode?: 'form' | 'table' | 'inline';
    readonly: boolean;
    required: boolean;
    visible: boolean;
    inputName: string | undefined;
    labelId?: string;
    inputId: string | undefined;
    triggerOnchange: (fp?: string | string[]) => Promise<void>;
    onchangeRunning: boolean | undefined;
  }): any;
  /** Optional status chip content; overrides `badge` prop text when provided. */
  badge(): any;
}>();
</script>

<!--
  Invalid edit chrome from data-invalid. Some hosts miss aria-invalid:border-*
  (Button pickers), override it (Combobox open ring), or never emit has-* (InputGroup).
  Scoped to edit-control so translate / company action buttons stay untouched.
-->
<style>
  [data-anchor='choy.field-base'][data-invalid='true'] .choy-field-base__edit-control :is(
    [data-slot='input'],
    [data-slot='input-group'],
    [data-slot='textarea'],
    [data-slot='combobox-trigger'],
    [data-slot='combobox-input'],
    [data-slot='tags-input'],
    [data-slot='switch'],
    [data-anchor='choy.internal.date-picker'],
    [data-anchor='choy.internal.datetime-picker'],
    [data-anchor='choy.internal.time-picker'],
    .choy-m2m-tags__shell,
    .choy-m2m-list .choy-table-host,
    .choy-o2m-list .choy-table-host,
    .choy-image-avatar--empty,
    .choy-attachment-upload,
    .choy-attachment-current--compact,
    .choy-html-field__edit,
    .choy-json-field__edit
  ) {
    /* Beat layered Tailwind border-input / open-ring utilities. */
    border-color: var(--color-destructive) !important;
  }

  /* fitWidth: beat child w-full so the control sizes to content (+ badge). */
  [data-anchor='choy.field-base'][data-fit-width] .choy-field-base__edit-control :is(
    [data-slot='input'],
    [data-slot='input-group'],
    [data-slot='textarea'],
    .choy-varchar-input,
    .choy-varchar-input-wrap
  ) {
    width: auto;
    min-width: 8rem;
    max-width: 100%;
    field-sizing: content;
  }
</style>

