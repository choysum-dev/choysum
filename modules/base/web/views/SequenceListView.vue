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
    :action-ids="{ create: sequenceActions.create, delete: sequenceActions.delete }"
  >
    <!-- Domain bulk workflow → after Delete in the selection toolbar. -->
    <template #selection-actions="{ selectedItems }">
      <ChoyAction
        v-if="canActivate && selectedInactiveIds(selectedItems).length"
        data-testid="sequence-list-activate"
        :action-id="sequenceActivateAction"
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
        data-testid="sequence-list-deactivate"
        :action-id="sequenceDeactivateAction"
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
    <ChoyManyToOneField :store="store" prop="CompanyId"><ChoyVarcharField :store="store" prop="CompanyId.Name" /></ChoyManyToOneField>
    <ChoyVarcharField :store="store" prop="Prefix" />
    <ChoyVarcharField :store="store" prop="Suffix" />
    <ChoyIntField :store="store" prop="Padding" />
    <ChoyBigintField :store="store" prop="NextNumber" />
    <ChoyBooleanField :store="store" prop="IsActive" />
    <template #empty>
      <ChoyEmpty
        class="w-full !gap-3 !p-4 md:!p-6"
        :description="_t('No sequences yet. Create a sequence with a code such as DOC so documents can take the next number.')"
      />
    </template>
  </ChoyListView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { CircleCheck, CircleOff } from 'lucide-vue-next';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Sequence from '@/base/service/models/sequence';
import { sequenceActions, sequenceActivateAction, sequenceDeactivateAction } from './sequence_actions';
import CatalogActiveSearchView from './CatalogActiveSearchView.vue';
import { selectedCatalogIdsForActive } from './catalogFormHelpers';
import { usePermission } from '@/auth/web/composables/usePermission';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import {
  ChoyAction,
  ChoyBooleanField,
  ChoyEmpty,
  ChoyListView,
  ChoyManyToOneField,
  ChoyTableColumn,
  ChoyVarcharField,
  ChoyIntField,
  ChoyBigintField,
  useListWorkflowAction,
} from '@/web';

defineOptions({ name: 'SequenceListView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/SequenceListView' });
const props = defineProps<{ store?: ModelStore<Sequence> }>();
const store = resolvePageStore(props.store, 'SequenceListView');
const { canAction } = usePermission();
const canActivate = computed(() => canAction(sequenceActivateAction));
const canDeactivate = computed(() => canAction(sequenceDeactivateAction));
const { listRef, expose } = useListViewExpose<Sequence>();
defineExpose(expose);

const { busy: bulkBusy, run: runBulkWorkflow } = useListWorkflowAction({
  listRef: listRef as any,
  reload: 'apply',
  clearSelection: true,
  errorMessage: err =>
    err instanceof Error ? err.message : String(err || _t('Failed to update sequence state')),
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
    title: count === 1 ? _t('Deactivate sequence') : _t('Deactivate sequences'),
    message:
      count === 1
        ? _t('The sequence stays on file but cannot issue new numbers.')
        : _t('Selected sequences stay on file but cannot issue new numbers.'),
    confirmText: _t('Deactivate'),
    cancelText: _t('Cancel'),
    destructive: true,
  };
}

async function runSequenceStateChange(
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
  await runSequenceStateChange('Activate', selectedInactiveIds(selectedItems));
}

async function onDeactivateSelected(selectedItems: unknown): Promise<void> {
  if (bulkBusy.value) return;
  await runSequenceStateChange('Deactivate', selectedActiveIds(selectedItems));
}
</script>
