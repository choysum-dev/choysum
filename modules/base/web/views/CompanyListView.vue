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
    :action-ids="{ create: companyActions.create, delete: companyActions.delete }"
  >
    <!-- Domain bulk workflow → after Delete in the selection toolbar. -->
    <template #selection-actions="{ selectedItems }">
      <ChoyAction
        v-if="canActivateCompany && selectedInactiveIds(selectedItems).length"
        data-testid="company-list-activate"
        :action-id="companyActivateAction"
        :can-action="canAction"
        :busy="bulkBusy"
        :aria-busy="bulkBusy || undefined"
        @execute="() => void onActivateSelected(selectedItems)"
      >
        <CircleCheck class="size-4" aria-hidden="true" />
        {{ _t('Activate') }}
      </ChoyAction>
      <ChoyAction
        v-if="canDeactivateCompany && selectedActiveIds(selectedItems).length"
        data-testid="company-list-deactivate"
        :action-id="companyDeactivateAction"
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
    <ChoyManyToOneField :store="store" prop="CountryId">
      <ChoyVarcharField :store="store" prop="CountryId.Name" :label="_t('Country')" />
    </ChoyManyToOneField>
    <ChoyManyToOneField :store="store" prop="CurrencyId">
      <ChoyVarcharField :store="store" prop="CurrencyId.Code" :label="_t('Currency')" />
    </ChoyManyToOneField>
    <ChoySelectionField :store="store" prop="Timezone" />
    <ChoyManyToOneField :store="store" prop="ParentId">
      <ChoyVarcharField :store="store" prop="ParentId.Name" :label="_t('Name')" />
    </ChoyManyToOneField>
    <ChoyBooleanField :store="store" prop="IsActive" />
  </ChoyListView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { CircleCheck, CircleOff } from 'lucide-vue-next';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Company from '@/base/service/models/company';
import { companyActions, companyActivateAction, companyDeactivateAction } from './company_actions';
import CatalogActiveSearchView from './CatalogActiveSearchView.vue';
import { selectedCompanyIdsForActive } from './companyFormHelpers';
import { usePermission } from '@/auth/web/composables/usePermission';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import {
  ChoyAction,
  ChoyBooleanField,
  ChoyListView,
  ChoyManyToOneField,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
  useListWorkflowAction,
} from '@/web';

defineOptions({ name: 'CompanyListView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/CompanyListView' });

const props = defineProps<{
  store?: ModelStore<Company>;
}>();
const store = resolvePageStore(props.store, 'CompanyListView');
const { canAction } = usePermission();
const canActivateCompany = computed(() => canAction(companyActivateAction));
const canDeactivateCompany = computed(() => canAction(companyDeactivateAction));

const { listRef, expose } = useListViewExpose<Company>();
defineExpose(expose);

const { busy: bulkBusy, run: runBulkWorkflow } = useListWorkflowAction({
  listRef: listRef as any,
  reload: 'apply',
  clearSelection: true,
  errorMessage: err =>
    err instanceof Error ? err.message : String(err || _t('Failed to update company state')),
});

function selectedActiveIds(selectedItems: unknown): string[] {
  return selectedCompanyIdsForActive(selectedItems, true);
}

function selectedInactiveIds(selectedItems: unknown): string[] {
  return selectedCompanyIdsForActive(selectedItems, false);
}

function deactivateConfirm(selectedItems: unknown) {
  const count = selectedActiveIds(selectedItems).length;
  return {
    title: count === 1 ? _t('Deactivate company') : _t('Deactivate companies'),
    message:
      count === 1
        ? _t('The company stays on file but cannot be chosen as a working company.')
        : _t('Selected companies stay on file but cannot be chosen as a working company.'),
    confirmText: _t('Deactivate'),
    cancelText: _t('Cancel'),
    destructive: true,
  };
}

async function runCompanyStateChange(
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
  await runCompanyStateChange('Activate', selectedInactiveIds(selectedItems));
}

async function onDeactivateSelected(selectedItems: unknown): Promise<void> {
  if (bulkBusy.value) return;
  await runCompanyStateChange('Deactivate', selectedActiveIds(selectedItems));
}
</script>
