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
    :action-ids="{ create: bankActions.create, delete: bankActions.delete }"
  >
    <!-- Domain bulk workflow → after Delete in the selection toolbar. -->
    <template #selection-actions="{ selectedItems }">
      <ChoyAction
        v-if="canActivate && selectedInactiveIds(selectedItems).length"
        data-testid="bank-list-activate"
        :action-id="bankActivateAction"
        :can-action="canAction"
        :busy="bulkBusy"
        :aria-busy="bulkBusy || undefined"
        @execute="() => void onActivateSelected(selectedItems)"
      >
        <CircleCheck class="size-4" aria-hidden="true" />
        {{ _t('Activate') }}
      </ChoyAction>
      <ChoyAction
        v-if="canDeactivate && selectedActiveIds(selectedItems).length"
        data-testid="bank-list-deactivate"
        :action-id="bankDeactivateAction"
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
    <ChoyVarcharField :store="store" prop="BIC" />
    <ChoyManyToOneField :store="store" prop="CountryId"><ChoyVarcharField :store="store" prop="CountryId.Name" /></ChoyManyToOneField>
    <ChoyBooleanField :store="store" prop="IsActive" />
  </ChoyListView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { CircleCheck, CircleOff } from 'lucide-vue-next';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Bank from '@/base/service/models/bank';
import { bankActions, bankActivateAction, bankDeactivateAction } from './bank_actions';
import { selectedCatalogIdsForActive } from './catalogFormHelpers';
import { usePermission } from '@/auth/web/composables/usePermission';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import {
  ChoyAction,
  ChoyBooleanField,
  ChoyListView,
  ChoyManyToOneField,
  ChoySearchView,
  ChoyTableColumn,
  ChoyVarcharField,
  useListWorkflowAction,
} from '@/web';

defineOptions({ name: 'BankListView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/BankListView' });
const props = defineProps<{ store?: ModelStore<Bank> }>();
const store = resolvePageStore(props.store, 'BankListView');
const { canAction } = usePermission();
const canActivate = computed(() => canAction(bankActivateAction));
const canDeactivate = computed(() => canAction(bankDeactivateAction));
const { listRef, expose } = useListViewExpose<Bank>();
defineExpose(expose);

const { busy: bulkBusy, run: runBulkWorkflow } = useListWorkflowAction({
  listRef: listRef as any,
  reload: 'apply',
  clearSelection: true,
  errorMessage: err =>
    err instanceof Error ? err.message : String(err || _t('Failed to update bank state')),
});

function selectedActiveIds(selectedItems: unknown): string[] {
  return selectedCatalogIdsForActive(selectedItems, true);
}

function selectedInactiveIds(selectedItems: unknown): string[] {
  return selectedCatalogIdsForActive(selectedItems, false);
}

function deactivateConfirm(selectedItems: unknown) {
  const count = selectedActiveIds(selectedItems).length;
  return {
    title: count === 1 ? _t('Deactivate bank') : _t('Deactivate banks'),
    message:
      count === 1
        ? _t('The bank stays on file but cannot be chosen on company bank accounts.')
        : _t('Selected banks stay on file but cannot be chosen on company bank accounts.'),
    confirmText: _t('Deactivate'),
    cancelText: _t('Cancel'),
    destructive: true,
  };
}

async function runBankStateChange(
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
  await runBankStateChange('Activate', selectedInactiveIds(selectedItems));
}

async function onDeactivateSelected(selectedItems: unknown): Promise<void> {
  if (bulkBusy.value) return;
  await runBankStateChange('Deactivate', selectedActiveIds(selectedItems));
}
</script>
