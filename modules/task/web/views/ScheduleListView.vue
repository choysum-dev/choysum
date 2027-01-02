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
    :action-ids="{ create: scheduleActions.create, delete: scheduleActions.delete }"
  >
    <!-- Domain bulk workflow → after Delete in the selection toolbar. -->
    <template #selection-actions="{ selectedItems }">
      <ChoyAction
        v-if="canActivateSchedule && selectedInactiveIds(selectedItems).length"
        data-testid="schedule-list-activate"
        :action-id="scheduleActivateAction"
        :can-action="canAction"
        :busy="bulkBusy"
        :aria-busy="bulkBusy || undefined"
        @execute="() => void onActivateSelected(selectedItems)"
      >
        <CircleCheck class="size-4" aria-hidden="true" />
        {{ _t('Activate') }}
      </ChoyAction>
      <ChoyAction
        v-if="canDeactivateSchedule && selectedActiveIds(selectedItems).length"
        data-testid="schedule-list-deactivate"
        :action-id="scheduleDeactivateAction"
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
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyVarcharField prop="Name" :store="store" />
    <ChoyBooleanField prop="IsActive" :store="store" />
    <ChoyVarcharField prop="TargetApp" :store="store" />
    <ChoyVarcharField prop="FullMethod" :store="store" />
    <ChoyVarcharField prop="CronExpr" :store="store" />
    <ChoySelectionField prop="Timezone" :store="store" />
    <ChoyDatetimeField prop="NextRunAt" mode="datetime" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { CircleCheck, CircleOff } from 'lucide-vue-next';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Schedule from '@/task/service/models/schedule';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import {
  ChoyAction,
  ChoyBooleanField,
  ChoyDatetimeField,
  ChoyListView,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
  useListWorkflowAction,
} from '@/web';
import {
  scheduleActions,
  scheduleActivateAction,
  scheduleDeactivateAction,
} from './schedule_actions';
import { selectedActiveIds as selectedIdsForActive } from './active_state_helpers';

defineOptions({ name: 'ScheduleListView', inheritAttrs: true });
const { _t } = createTranslate('task', { scope: 'web/views/ScheduleListView' });

const props = defineProps<{ store?: ModelStore<Schedule> }>();
const store = resolvePageStore(props.store, 'ScheduleListView');
const { canAction } = usePermission();
const canActivateSchedule = computed(() => canAction(scheduleActivateAction));
const canDeactivateSchedule = computed(() => canAction(scheduleDeactivateAction));

const { listRef, expose } = useListViewExpose<Schedule>();
defineExpose(expose);

const { busy: bulkBusy, run: runBulkWorkflow } = useListWorkflowAction({
  listRef: listRef as any,
  reload: 'apply',
  clearSelection: true,
  errorMessage: err =>
    err instanceof Error ? err.message : String(err || _t('Failed to update schedule state')),
});

function selectedActiveIds(selectedItems: unknown): string[] {
  return selectedIdsForActive(selectedItems, true);
}

function selectedInactiveIds(selectedItems: unknown): string[] {
  return selectedIdsForActive(selectedItems, false);
}

function deactivateConfirm(selectedItems: unknown) {
  const count = selectedActiveIds(selectedItems).length;
  return {
    title: count === 1 ? _t('Deactivate schedule') : _t('Deactivate schedules'),
    message:
      count === 1
        ? _t('The schedule stays on file but is not dispatched.')
        : _t('Selected schedules stay on file but are not dispatched.'),
    confirmText: _t('Deactivate'),
    cancelText: _t('Cancel'),
    destructive: true,
  };
}

async function runScheduleStateChange(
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
  await runScheduleStateChange('Activate', selectedInactiveIds(selectedItems));
}

async function onDeactivateSelected(selectedItems: unknown): Promise<void> {
  if (bulkBusy.value) return;
  await runScheduleStateChange('Deactivate', selectedActiveIds(selectedItems));
}
</script>
