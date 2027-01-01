<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyListView
    ref="listRef"
    v-bind="$attrs"
    :store="store"
    :searchView="ChoySearchView"
    :action-ids="{ create: exchangeRateActions.create, delete: exchangeRateActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyManyToOneField :store="store" prop="CurrencyId"
      ><ChoyVarcharField :store="store" prop="CurrencyId.Name"
    /></ChoyManyToOneField>
    <ChoyManyToOneField :store="store" prop="CompanyId"><ChoyVarcharField :store="store" prop="CompanyId.Name" /></ChoyManyToOneField>
    <ChoyDateField :store="store" prop="Date" />
    <ChoyDecimalField :store="store" prop="Rate" />
    <template #empty>
      <ChoyEmpty
        class="w-full !gap-3 !p-4 md:!p-6"
        :description="_t('No exchange rates yet. Enable a foreign currency, then add a rate for that currency.')"
      />
    </template>
  </ChoyListView>
</template>

<script setup lang="ts">
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type ExchangeRate from '@/base/service/models/exchange_rate';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyDateField, ChoyDecimalField, ChoyEmpty, ChoyListView, ChoySearchView, ChoyTableColumn, ChoyVarcharField, ChoyManyToOneField} from '@/web';
import { exchangeRateActions } from './exchange_rate_actions';

defineOptions({ name: 'ExchangeRateListView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/ExchangeRateListView' });
const props = defineProps<{ store?: ModelStore<ExchangeRate> }>();
const store = resolvePageStore(props.store, 'ExchangeRateListView');
const { listRef, expose } = useListViewExpose<ExchangeRate>();
defineExpose(expose);
</script>
