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
    keep-chrome-on-selection
  >
    <template #secondary-actions="{ selectedItems }">
      <ChoyAction
        type="button"
        variant="outline"
        :disabled="!selectedItems?.length"
        data-testid="currency-list-enable"
        @execute="() => setActive(selectedItems, true)"
      >
        {{ _t('Enable') }}
      </ChoyAction>
      <ChoyAction
        type="button"
        variant="outline"
        :disabled="!selectedItems?.length"
        data-testid="currency-list-disable"
        @execute="() => setActive(selectedItems, false)"
      >
        {{ _t('Disable') }}
      </ChoyAction>
    </template>
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyVarcharField :store="store" prop="Name" />
    <ChoyVarcharField :store="store" prop="Code" />
    <ChoyVarcharField :store="store" prop="Symbol" />
    <ChoyIntField :store="store" prop="DecimalDigits" />
    <ChoyDecimalField :store="store" prop="Rounding" />
    <ChoyBooleanField :store="store" prop="IsActive" />
    <template #empty>
      <ChoyEmpty class="w-full !gap-3 !p-4 md:!p-6" :description="_t('No currencies yet. Install seeds load the catalog; enable a currency before using it on companies or rates.')" />
    </template>
  </ChoyListView>
</template>

<script setup lang="ts">
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Currency from '@/base/service/models/currency';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyAction, ChoyBooleanField, ChoyDecimalField, ChoyEmpty, ChoyListView, ChoySearchView, ChoyTableColumn, ChoyVarcharField, ChoyIntField} from '@/web';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import { currencyActions } from './currency_actions';
import { selectedCurrencyIds } from './currency_list_selection';

defineOptions({ name: 'CurrencyListView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/CurrencyListView' });
const props = defineProps<{ store?: ModelStore<Currency> }>();
const store = resolvePageStore(props.store, 'CurrencyListView');
const { listRef, expose } = useListViewExpose<Currency>();
defineExpose(expose);

async function setActive(selectedItems: unknown, isActive: boolean) {
  const ids = selectedCurrencyIds(selectedItems);
  if (!ids.length) return;
  try {
    for (const id of ids) {
      await (store as any).UpdateById(id, { IsActive: isActive });
    }
    await expose.refresh();
  } catch (error) {
    ChoyMessage.error(String((error as Error)?.message || _t('Update failed')));
  }
}
</script>
