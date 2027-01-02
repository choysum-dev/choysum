<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyListView
    ref="listRef"
    v-bind="$attrs"
    :store="store"
    :searchView="CatalogActiveSearchView"
    :action-ids="{ create: currencyActions.create, delete: currencyActions.delete }"
  >
    <!-- Domain bulk workflow → after Delete in the selection toolbar. -->
    <template #selection-actions="{ selectedItems }">
      <ChoyAction
        v-if="canActivateCurrency && selectedInactiveIds(selectedItems).length"
        data-testid="currency-list-activate"
        :action-id="currencyActivateAction"
        :can-action="canAction"
        :busy="bulkBusy"
        :aria-busy="bulkBusy || undefined"
        @execute="() => void onActivateSelected(selectedItems)"
      >
        <CircleCheck class="size-4" aria-hidden="true" />
        {{ _t('Activate') }}
      </ChoyAction>
      <ChoyAction
        v-if="canDeactivateCurrency && selectedActiveIds(selectedItems).length"
        data-testid="currency-list-deactivate"
        :action-id="currencyDeactivateAction"
        :can-action="canAction"
        :busy="bulkBusy"
        :aria-busy="bulkBusy || undefined"
        :confirm="deactivateConfirm(selectedItems)"
        @execute="() => void onDeactivateSelected(selectedItems)"
      >
        <CircleOff class="size-4" aria-hidden="true" />
        {{ _t('Deactivate') }}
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
import { computed } from 'vue';
import { CircleCheck, CircleOff } from 'lucide-vue-next';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Currency from '@/base/service/models/currency';
import { currencyActions, currencyActivateAction, currencyDeactivateAction } from './currency_actions';
import CatalogActiveSearchView from './CatalogActiveSearchView.vue';
import { selectedCurrencyIdsForActive } from './currencyFormHelpers';
import { usePermission } from '@/auth/web/composables/usePermission';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import {
  ChoyAction,
  ChoyBooleanField,
  ChoyDecimalField,
  ChoyEmpty,
  ChoyIntField,
  ChoyListView,
  ChoyTableColumn,
  ChoyVarcharField,
  useListWorkflowAction,
} from '@/web';

defineOptions({ name: 'CurrencyListView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/CurrencyListView' });
const props = defineProps<{ store?: ModelStore<Currency> }>();
const store = resolvePageStore(props.store, 'CurrencyListView');
const { canAction } = usePermission();
const canActivateCurrency = computed(() => canAction(currencyActivateAction));
const canDeactivateCurrency = computed(() => canAction(currencyDeactivateAction));
const { listRef, expose } = useListViewExpose<Currency>();
defineExpose(expose);

const { busy: bulkBusy, run: runBulkWorkflow } = useListWorkflowAction({
  listRef: listRef as any,
  reload: 'apply',
  clearSelection: true,
  errorMessage: err =>
    err instanceof Error ? err.message : String(err || _t('Failed to update currency state')),
});

function selectedActiveIds(selectedItems: unknown): string[] {
  return selectedCurrencyIdsForActive(selectedItems, true);
}

function selectedInactiveIds(selectedItems: unknown): string[] {
  return selectedCurrencyIdsForActive(selectedItems, false);
}

function deactivateConfirm(selectedItems: unknown) {
  const count = selectedActiveIds(selectedItems).length;
  return {
    title: count === 1 ? _t('Deactivate currency') : _t('Deactivate currencies'),
    message:
      count === 1
        ? _t('The currency stays on file but cannot be chosen on companies, countries, or rates.')
        : _t('Selected currencies stay on file but cannot be chosen on companies, countries, or rates.'),
    confirmText: _t('Deactivate'),
    cancelText: _t('Cancel'),
    destructive: true,
  };
}

async function runCurrencyStateChange(
  method: 'Activate' | 'Deactivate',
  ids: string[],
): Promise<void> {
  if (!ids.length) return;
  const rpc = (store as any)?.[method];
  if (typeof rpc !== 'function') {
    try {
      ChoyMessage.error(method === 'Activate' ? _t('Activate failed') : _t('Deactivate failed'));
    } catch {
      // Toast host may be absent in FE unit tests.
    }
    return;
  }
  await runBulkWorkflow(async () => {
    await rpc.call(store, { Ids: ids });
  });
}

async function onActivateSelected(selectedItems: unknown): Promise<void> {
  if (bulkBusy.value) return;
  await runCurrencyStateChange('Activate', selectedInactiveIds(selectedItems));
}

async function onDeactivateSelected(selectedItems: unknown): Promise<void> {
  if (bulkBusy.value) return;
  await runCurrencyStateChange('Deactivate', selectedActiveIds(selectedItems));
}
</script>
