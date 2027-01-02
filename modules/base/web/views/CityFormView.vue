<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="Name"
    :action-ids="{ create: cityActions.create, edit: cityActions.edit, copy: cityActions.copy, delete: cityActions.delete }"
    v-on="$attrs"
  >
    <template #default="{ formData }">
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="city-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="Name"
              :rules="requiredRules"
              hide-label
              hide-help
              :show-word-limit="false"
              fit-width
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid :cols="12">
          <ChoyCol :span="4"><ChoyVarcharField :store="store" prop="Code" /></ChoyCol>
          <ChoyCol :span="4">
            <ChoyManyToOneField
              :store="store"
              prop="CountryId"
              :search-view="CountryListView"
              :search-view-title="_t('Select Country')"
            />
          </ChoyCol>
          <ChoyCol :span="4">
            <ChoyManyToOneField
              :store="store"
              prop="StateId"
              :search-view="StateListView"
              :search-view-title="_t('Select State/Province')"
              :condition="statePickerCondition(formData)"
            />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="city-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type City from '@/base/service/models/city';
import CountryListView from './CountryListView.vue';
import StateListView from './StateListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { statePickerCondition } from './addressPicker';
import {
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneField,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { cityActions } from './city_actions';

defineOptions({ name: 'CityFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/CityFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = defineProps<{ store?: ModelStore<City>; recordId?: string; viewMode?: ViewMode }>();
const store = resolvePageStore(props.store, 'CityFormView');
const { recordId, viewMode } = props;
</script>
