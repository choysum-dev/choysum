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
    :action-ids="{ create: uomActions.create, delete: uomActions.delete }"
  >
    <!-- Domain bulk workflow → after Delete in the selection toolbar. -->
    <template #selection-actions="{ selectedItems }">
      <ChoyAction
        v-if="canActivate && selectedInactiveIds(selectedItems).length"
        data-testid="uom-list-activate"
        :action-id="uomActivateAction"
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
        data-testid="uom-list-deactivate"
        :action-id="uomDeactivateAction"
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
    <ChoyVarcharField :store="store" prop="Symbol" />
    <ChoyManyToOneField :store="store" prop="CategoryId"
      ><ChoyVarcharField :store="store" prop="CategoryId.Name"
    /></ChoyManyToOneField>
    <ChoyBooleanField :store="store" prop="IsReference" />
    <ChoyDecimalField :store="store" prop="Factor" />
    <ChoyDecimalField :store="store" prop="Rounding" />
    <ChoyBooleanField :store="store" prop="IsActive" />
  </ChoyListView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { CircleCheck, CircleOff } from 'lucide-vue-next';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type UoM from '@/base/service/models/uom';
import { uomActions, uomActivateAction, uomDeactivateAction } from './uom_actions';
import { selectedCatalogIdsForActive } from './catalogFormHelpers';
import { usePermission } from '@/auth/web/composables/usePermission';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import {
  ChoyAction,
  ChoyBooleanField,
  ChoyDecimalField,
  ChoyListView,
  ChoySearchView,
  ChoyTableColumn,
  ChoyVarcharField,
  ChoyManyToOneField,
  useListWorkflowAction,
} from '@/web';

defineOptions({ name: 'UoMListView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/UoMListView' });
const props = defineProps<{ store?: ModelStore<UoM> }>();
const store = resolvePageStore(props.store, 'UoMListView');
const { canAction } = usePermission();
const canActivate = computed(() => canAction(uomActivateAction));
const canDeactivate = computed(() => canAction(uomDeactivateAction));
const { listRef, expose } = useListViewExpose<UoM>();
defineExpose(expose);

const { busy: bulkBusy, run: runBulkWorkflow } = useListWorkflowAction({
  listRef: listRef as any,
  reload: 'apply',
  clearSelection: true,
  errorMessage: err =>
    err instanceof Error ? err.message : String(err || _t('Failed to update unit of measure state')),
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
    title: count === 1 ? _t('Deactivate unit of measure') : _t('Deactivate units of measure'),
    message:
      count === 1
        ? _t('The unit stays on file but cannot be chosen on documents.')
        : _t('Selected units stay on file but cannot be chosen on documents.'),
    confirmText: _t('Deactivate'),
    cancelText: _t('Cancel'),
    destructive: true,
  };
}

async function runUoMStateChange(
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
  await runUoMStateChange('Activate', selectedInactiveIds(selectedItems));
}

async function onDeactivateSelected(selectedItems: unknown): Promise<void> {
  if (bulkBusy.value) return;
  await runUoMStateChange('Deactivate', selectedActiveIds(selectedItems));
}
</script>
