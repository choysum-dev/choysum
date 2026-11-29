<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyListView
    ref="listRef"
    class="sandbox-record-list-view"
    v-bind="$attrs"
    :store="store"
    :searchView="ChoySearchView"
    :show-header="showHeader"
    :action-ids="{ create: sandboxRecordActions.create, delete: sandboxRecordActions.delete }"
    :has-action="hasAction"
    detail-path="/sandbox/records/:id"
  >
    <template #trailing>
      <ChoyViewSwitcher
        :aria-label="_t('View switcher')"
        :active="activeView"
        :options="viewSwitcherOptions"
        @select="onViewSelect"
      />
    </template>

    <!-- Global (non-selection) CTA after New; hidden while selection owns the actions cluster. -->
    <template #secondary-actions>
      <ChoyActionButton
        type="button"
        size="default"
        variant="ghost"
        data-testid="sandbox-list-demo-dialog"
        @execute="openDemoDialog"
      >
        {{ _t('Open demo dialog') }}
      </ChoyActionButton>
    </template>

    <!-- Domain bulk workflow → after Delete in the selection toolbar (pairs with Form statusbar). -->
    <template #selection-actions="{ selectedItems }">
      <ChoyActionButton
        v-if="canWriteRecord && selectedIdsFor('draft', selectedItems).length"
        data-testid="sandbox-list-mark-open"
        size="default"
        variant="ghost"
        :busy="bulkBusy"
        @execute="() => void markSelected(selectedItems, 'open')"
      >
        <ChevronRight class="size-4" aria-hidden="true" />
        {{ _t('Mark Open') }}
      </ChoyActionButton>
      <ChoyActionButton
        v-if="canWriteRecord && selectedIdsFor('open', selectedItems).length"
        data-testid="sandbox-list-mark-done"
        size="default"
        variant="ghost"
        :busy="bulkBusy"
        @execute="() => void markSelected(selectedItems, 'done')"
      >
        <CircleCheck class="size-4" aria-hidden="true" />
        {{ _t('Mark Done') }}
      </ChoyActionButton>
      <ChoyActionButton
        v-if="canWriteRecord && selectedIdsFor('done', selectedItems).length"
        data-testid="sandbox-list-reset-draft"
        size="default"
        variant="ghost"
        :busy="bulkBusy"
        @execute="() => void markSelected(selectedItems, 'draft')"
      >
        <RotateCcw class="size-4" aria-hidden="true" />
        {{ _t('Reset to Draft') }}
      </ChoyActionButton>
    </template>

    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />

    <ChoyCharField prop="NameChar" :store="store" />
    <ChoyVarcharField prop="Title" :store="store" />
    <ChoyVarcharField prop="Code" :store="store" />
    <ChoySelectionField prop="State" :store="store" />
    <ChoyBooleanField :store="store" prop="IsActive" widget="checkbox" />
    <ChoyIntField prop="Sequence" :store="store" />
    <ChoyManyToOneField :store="store" prop="CategoryId">
      <ChoyVarcharField :store="store" prop="CategoryId.Name" :label="_t('Category')" />
    </ChoyManyToOneField>
    <ChoyDatetimeField prop="UpdatedAt" mode="datetime" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { ChevronRight, CircleCheck, RotateCcw } from 'lucide-vue-next';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type SandboxRecord from '@/sandbox/service/models/sandbox_record';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import { ViewWorkflowPartialError } from '@/web/web/composables/viewWorkflowAction';
import {
  ChoyActionButton,
  ChoyBooleanField,
  ChoyCharField,
  ChoyDatetimeField,
  ChoyIntField,
  ChoyListView,
  ChoyManyToOneField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
  ChoyViewSwitcher,
  openDialog,
  useChoyViewRouteSwitch,
  useListWorkflowAction,
  type ChoyViewSwitcherOption,
} from '@/web';
import { createTranslate } from '@/web/web/i18n';
import SandboxRecordDemoDialog from '../dialogs/SandboxRecordDemoDialog.vue';
import { sandboxRecordActions } from './sandbox_record_actions';
import {
  sandboxWorkflowSourceState,
  selectedSandboxIdsFor,
  type SandboxWorkflowState,
} from './sandbox_record_list_workflow';

defineOptions({ name: 'SandboxRecordListView', inheritAttrs: false });
const { _t } = createTranslate('sandbox', { scope: 'web/views/SandboxRecordListView' });

function openDemoDialog(): void {
  openDialog({ component: SandboxRecordDemoDialog });
}

const props = withDefaults(
  defineProps<{
    store?: ModelStore<SandboxRecord>;
    showHeader?: boolean;
  }>(),
  {
    showHeader: true,
  },
);

const store = resolvePageStore(props.store, 'SandboxRecordListView');
const { active: activeView, selectView: onViewSelect } = useChoyViewRouteSwitch({ store });
const { hasAction } = usePermission();
const canWriteRecord = computed(() => hasAction(sandboxRecordActions.edit));

const viewSwitcherOptions = computed<ChoyViewSwitcherOption[]>(() => [
  { value: 'list', label: _t('List View') },
  { value: 'kanban', label: _t('Kanban View') },
  { value: 'chart', label: _t('Chart View') },
]);

const { listRef, expose } = useListViewExpose<SandboxRecord>();
defineExpose(expose);

const { busy: bulkBusy, run: runBulkWorkflow } = useListWorkflowAction({
  listRef: listRef as any,
  reload: 'apply',
  clearSelection: true,
  errorMessage: err =>
    err instanceof Error ? err.message : String(err || _t('Failed to update state')),
});

function selectedIdsFor(from: SandboxWorkflowState, selectedItems: unknown): string[] {
  return selectedSandboxIdsFor(from, selectedItems);
}

async function markSelected(selectedItems: unknown, next: SandboxWorkflowState): Promise<void> {
  const ids = selectedSandboxIdsFor(sandboxWorkflowSourceState(next), selectedItems);
  if (!ids.length) return;
  await runBulkWorkflow(async () => {
    let succeeded = 0;
    const failures: unknown[] = [];
    for (const id of ids) {
      try {
        // UpdateById does not run @Onchange; mirror Progress like Form statusbar.
        await store.UpdateById(id, { State: next, Progress: next } as Partial<SandboxRecord>);
        succeeded += 1;
      } catch (err) {
        failures.push(err);
      }
    }
    if (!succeeded && failures.length) {
      throw failures[0];
    }
    if (failures.length) {
      throw new ViewWorkflowPartialError(_t('Failed to update some records'));
    }
  });
}
</script>
