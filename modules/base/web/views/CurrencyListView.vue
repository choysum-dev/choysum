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
    :action-ids="{ create: currencyActions.create, delete: currencyActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyVarcharField :store="store" prop="Name" />
    <ChoyVarcharField :store="store" prop="Code" />
    <ChoyVarcharField :store="store" prop="Symbol" />
    <ChoyIntField :store="store" prop="DecimalDigits" />
    <ChoyDecimalField :store="store" prop="Rounding" />
    <ChoyBooleanField :store="store" prop="IsActive" />
  </ChoyListView>
</template>

<script setup lang="ts">
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Currency from '@/base/service/models/currency';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyBooleanField, ChoyDecimalField, ChoyListView, ChoySearchView, ChoyTableColumn, ChoyVarcharField, ChoyIntField} from '@/web';
import { currencyActions } from './currency_actions';

defineOptions({ name: 'CurrencyListView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/CurrencyListView' });
const props = defineProps<{ store?: ModelStore<Currency> }>();
const store = resolvePageStore(props.store, 'CurrencyListView');
const { listRef, expose } = useListViewExpose<Currency>();
defineExpose(expose);
</script>
