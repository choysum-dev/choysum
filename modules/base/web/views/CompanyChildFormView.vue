<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="formBind"
    title-prop="Name"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <ChoySection>
        <ChoyGrid :cols="12">
          <ChoyCol :span="6"><ChoyVarcharField :store="store" prop="Name" :rules="requiredRules" /></ChoyCol>
          <ChoyCol :span="6"><ChoyVarcharField :store="store" prop="Code" :rules="requiredRules" /></ChoyCol>
          <ChoyCol :span="6">
            <ChoySelectionField
              :store="store"
              prop="Timezone"
              :rules="requiredRules"
              :select-props="{ filterable: true, allowCreate: false }"
            />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyManyToOneField
              :store="store"
              prop="CurrencyId"
              :rules="requiredRules"
              :search-view="CurrencyListView"
              :search-view-title="_t('Select Currency')"
            />
          </ChoyCol>
          <ChoyCol :span="4"><ChoyBooleanField :store="store" prop="IsActive" /></ChoyCol>
        </ChoyGrid>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Company from '@/base/service/models/company';
import CurrencyListView from './CurrencyListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneField,
  ChoySection,
  ChoySelectionField,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import type { FormSubmitHandler } from '@/web/web/components/view/formViewTypes';

defineOptions({ name: 'CompanyChildFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/CompanyChildFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);

const props = withDefaults(
  defineProps<{
    store?: ModelStore<Company>;
    recordId?: string;
    viewMode?: ViewMode;
    initialValues?: Partial<Company>;
    embedded?: boolean;
    submitHandler?: FormSubmitHandler<Company>;
  }>(),
  { embedded: false },
);

const store = resolvePageStore(props.store, 'CompanyChildFormView');
const formBind = computed(() => ({
  store,
  recordId: props.recordId,
  viewMode: props.viewMode,
  initialValues: props.initialValues,
  embedded: props.embedded,
  submitHandler: props.submitHandler,
  showHeader: false,
  showActions: false,
  showMessages: false,
  resolveRecordIdFromRoute: false,
}));
</script>
