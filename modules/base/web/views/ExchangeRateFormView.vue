<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode, showHeader, createTo }"
    :action-ids="{ create: exchangeRateActions.create, edit: exchangeRateActions.edit, copy: exchangeRateActions.copy, delete: exchangeRateActions.delete }"
    v-on="$attrs"
  >
    <ChoyCard :title="_t('Exchange Rate Information')" class="mb-3.5"><ChoyGrid :cols="12">
        <ChoyCol :span="4"><ChoyManyToOneField
            :store="store"
            prop="CurrencyId"
            :search-view="CurrencyListView"
            :search-view-title="_t('Select Currency')"
        /></ChoyCol>
        <ChoyCol :span="4"><ChoyManyToOneField
            :store="store"
            prop="CompanyId"
            :search-view="CompanyListView"
            :search-view-title="_t('Select Company')"
        /></ChoyCol>
        <ChoyCol :span="4"><ChoyDateField :store="store" prop="Date" /></ChoyCol>
      </ChoyGrid>
      <ChoyGrid :cols="12">
        <ChoyCol :span="4"><ChoyDecimalField :store="store" prop="Rate" :rules="requiredRules"
        /></ChoyCol>
      </ChoyGrid>
    </ChoyCard>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { RouteLocationRaw } from 'vue-router';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type ExchangeRate from '@/base/service/models/exchange_rate';
import CurrencyListView from './CurrencyListView.vue';
import CompanyListView from './CompanyListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyCard, ChoyCol, ChoyDateField, ChoyDecimalField, ChoyFormView, ChoyGrid, ChoyManyToOneField} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { exchangeRateActions } from './exchange_rate_actions';

defineOptions({ name: 'ExchangeRateFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/ExchangeRateFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = withDefaults(
  defineProps<{
    store?: ModelStore<ExchangeRate>;
    recordId?: string;
    viewMode?: ViewMode;
    showHeader?: boolean;
    createTo?: string | RouteLocationRaw | false;
  }>(),
  { showHeader: true, createTo: undefined }
);
const store = resolvePageStore(props.store, 'ExchangeRateFormView');
const { recordId, viewMode, showHeader, createTo } = props;
</script>

