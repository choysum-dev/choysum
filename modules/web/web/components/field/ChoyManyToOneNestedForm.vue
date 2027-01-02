<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div
    v-if="formView && nestedStore"
    class="choy-m2o-nested-form w-full"
    :class="formPresentation === 'dialog' ? 'mt-2' : undefined"
    data-testid="choy-m2o-nested-form"
  >
    <ChoyButton
      v-if="formPresentation === 'dialog'"
      type="button"
      variant="outline"
      class="mb-2"
      data-testid="choy-m2o-nested-form-open"
      @click="dialogOpen = true"
    >
      {{ disabled || viewMode === 'display' ? _t('View related record') : _t('Edit related record') }}
    </ChoyButton>
    <component
      :is="formView"
      v-if="formPresentation !== 'dialog'"
      :key="nestedFormKey"
      ref="nestedFormRef"
      :store="nestedStore"
      :record-id="nestedRecordId"
      :initial-values="nestedInitialValues"
      :view-mode="nestedViewMode"
      :embedded="true"
      :show-header="false"
      :show-actions="false"
      :show-messages="false"
      :resolve-record-id-from-route="false"
      :submit-handler="nestedSubmitHandler"
      v-bind="formViewProps || {}"
      @change="onNestedChange"
    />
    <ChoyDialog v-if="formPresentation === 'dialog'" v-model:open="dialogOpen">
      <ChoyDialogContent class="flex max-h-[min(85vh,40rem)] w-[min(90vw,48rem)] max-w-[min(90vw,48rem)] flex-col gap-3 overflow-hidden">
        <component
          :is="formView"
          :key="`dialog-${nestedFormKey}`"
          ref="nestedFormRef"
          :store="nestedStore"
          :record-id="nestedRecordId"
          :initial-values="nestedInitialValues"
          :view-mode="nestedViewMode"
          :embedded="true"
          :show-header="false"
          :show-actions="false"
          :show-messages="false"
          :resolve-record-id-from-route="false"
          :submit-handler="nestedSubmitHandler"
          v-bind="formViewProps || {}"
          @change="onNestedChange"
        />
      </ChoyDialogContent>
    </ChoyDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Component } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type { FormSubmitHandler } from '@/web/web/components/view/formViewTypes';
import {
  ChoyDialog,
  ChoyDialogContent,
} from '@/web/web/components/layout/choyDialog';
import ChoyButton from '@/web/web/components/button/ChoyButton.vue';
import { createTranslate } from '@/web/web/i18n';

const { _t } = createTranslate('web', { scope: 'web/components/field/ChoyManyToOneNestedForm' });

const SKIP_KEYS = new Set([
  'DisplayName',
  'CreatedAt',
  'UpdatedAt',
  'CreatedBy',
  'UpdatedBy',
  'DeletedAt',
  'DeletedBy',
  '__cid',
  '__rowKey',
  '__choysum_plain',
]);

function isClientOnlyKey(key: string): boolean {
  return SKIP_KEYS.has(key) || key.startsWith('__');
}

function stripClientKeys(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (isClientOnlyKey(key)) continue;
    out[key] = value;
  }
  return out;
}

const props = withDefaults(
  defineProps<{
    formView?: Component;
    formViewProps?: Record<string, unknown>;
    formPresentation?: 'inline' | 'dialog';
    relationModelName?: string | null;
    parentValue?: unknown;
    viewMode?: string;
    disabled?: boolean;
  }>(),
  {
    formView: undefined,
    formViewProps: () => ({}),
    formPresentation: 'inline',
    relationModelName: undefined,
    parentValue: undefined,
    viewMode: 'edit',
    disabled: false,
  },
);

const emit = defineEmits<{
  (e: 'update:parentValue', value: Record<string, unknown> | null): void;
}>();

const nestedFormRef = ref<{ getFormData?: () => unknown } | null>(null);
const nestedFormKey = ref(0);
const dialogOpen = ref(false);
const nestedStore = computed<ModelStore<any> | null>(() => {
  const modelName = String(props.relationModelName || '').trim();
  if (!modelName) return null;
  return createModelStore(modelName, {
    storeId: `m2o-nested-${modelName}-${nestedFormKey.value}`,
  });
});

const nestedRecordId = computed(() => {
  const raw = props.parentValue;
  if (raw && typeof raw === 'object' && (raw as { Id?: unknown }).Id) {
    return String((raw as { Id: unknown }).Id);
  }
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  return undefined;
});

const nestedInitialValues = computed(() => {
  const raw = props.parentValue;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return { ...(raw as Record<string, unknown>) };
  }
  return {};
});

const nestedViewMode = computed(() => {
  if (props.disabled || props.viewMode === 'display') return 'display';
  return nestedRecordId.value ? 'edit' : 'create';
});

const nestedSubmitHandler: FormSubmitHandler<any> = async ctx => ({
  handled: true,
  record: (ctx.formData || {}) as any,
  skipSuccessMessage: true,
});

function isBlankNested(row: Record<string, unknown>): boolean {
  return Object.entries(row).every(([key, value]) => {
    if (key === 'Id' || isClientOnlyKey(key)) return true;
    if (value == null) return true;
    if (typeof value === 'string' && !value.trim()) return true;
    if (typeof value === 'object' && !Array.isArray(value) && !(value as { Id?: unknown }).Id) {
      return isBlankNested(value as Record<string, unknown>);
    }
    return false;
  });
}

function publishNested(formData: unknown) {
  if (props.disabled || nestedViewMode.value === 'display') return;
  const row = formData && typeof formData === 'object' && !Array.isArray(formData)
    ? stripClientKeys({ ...(formData as Record<string, unknown>) })
    : {};
  if (nestedRecordId.value && !row.Id) row.Id = nestedRecordId.value;
  if (isBlankNested(row) && !row.Id) {
    emit('update:parentValue', null);
    return;
  }
  emit('update:parentValue', row);
}

function onNestedChange(payload: { formData?: unknown }) {
  publishNested(payload?.formData ?? nestedFormRef.value?.getFormData?.());
}

watch(
  () => [nestedRecordId.value, props.viewMode, props.relationModelName],
  () => {
    nestedFormKey.value += 1;
  },
);
</script>
