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
    :forced-condition="forcedCondition"
    :action-ids="{ create: sandboxRecordActions.create, delete: sandboxRecordActions.delete }"
  >
    <template #nav>
      <ChoyModelTree
        ref="categoryTreeRef"
        model="sandbox.SandboxCategory"
        parent-field="ParentId"
        label-field="Name"
        :lazy="false"
        :default-expand-all="true"
        show-all
        :all-label="_t('All categories')"
        :aria-label="_t('Categories')"
        v-model:selected-key="selectedKey"
        @select="onSelect"
      />
    </template>

    <template v-if="showHeader" #trailing>
      <ChoyViewSwitcher
        :aria-label="_t('View switcher')"
        :active="activeView"
        :options="viewSwitcherOptions"
        @select="onViewSelect"
      />
    </template>

    <!-- Global (non-selection) CTA after New; hidden while selection owns the actions cluster. -->
    <template #secondary-actions>
      <ChoyAction
        type="button"
        data-testid="sandbox-list-demo-dialog"
        @execute="openDemoDialog"
      >
        {{ _t('Open demo dialog') }}
      </ChoyAction>
    </template>

    <!-- Domain bulk workflow → after Delete in the selection toolbar (pairs with Form statusbar). -->
    <template #selection-actions="{ selectedItems }">
      <ChoyAction
        v-if="canWriteRecord && selectedIdsFor('draft', selectedItems).length"
        data-testid="sandbox-list-mark-open"
        :busy="bulkBusy"
        @execute="() => void markSelected(selectedItems, 'open')"
      >
        <ChevronRight class="size-4" aria-hidden="true" />
        {{ _t('Mark Open') }}
      </ChoyAction>
      <ChoyAction
        v-if="canWriteRecord && selectedIdsFor('open', selectedItems).length"
        data-testid="sandbox-list-mark-done"
        :busy="bulkBusy"
        @execute="() => void markSelected(selectedItems, 'done')"
      >
        <CircleCheck class="size-4" aria-hidden="true" />
        {{ _t('Mark Done') }}
      </ChoyAction>
      <ChoyAction
        v-if="canWriteRecord && selectedIdsFor('done', selectedItems).length"
        data-testid="sandbox-list-reset-draft"
        :busy="bulkBusy"
        @execute="() => void markSelected(selectedItems, 'draft')"
      >
        <RotateCcw class="size-4" aria-hidden="true" />
        {{ _t('Reset to Draft') }}
      </ChoyAction>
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
import { computed, ref } from 'vue';
import { ChevronRight, CircleCheck, RotateCcw } from 'lucide-vue-next';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type SandboxRecord from '@/sandbox/service/models/sandbox_record';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import { ViewWorkflowPartialError } from '@/web/web/composables/viewWorkflowAction';
import {
  ChoyAction,
  ChoyBooleanField,
  ChoyCharField,
  ChoyDatetimeField,
  ChoyIntField,
  ChoyListView,
  ChoyManyToOneField,
  ChoyModelTree,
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
import { useSandboxRecordCategoryNav } from '../composables/useSandboxRecordCategoryNav';
import { sandboxRecordActions } from './sandbox_record_actions';
import {
  sandboxWorkflowSourceState,
  selectedSandboxIdsFor,
  type SandboxWorkflowState,
} from './sandbox_record_list_workflow';

defineOptions({ name: 'SandboxRecordListView', inheritAttrs: false });
const { _t } = createTranslate('sandbox', { scope: 'web/views/SandboxRecordListView' });

/** Open the kitchen-sink demo dialog from the list header. */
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
const categoryTreeRef = ref<{
  collectSubtreeIds?: (id: string) => Promise<string[]>;
  hasKey?: (id: string) => Promise<boolean>;
} | null>(null);
const { selectedKey, forcedCondition, onSelect } = useSandboxRecordCategoryNav(categoryTreeRef);
const { active: activeView, selectView: onViewSelect } = useChoyViewRouteSwitch({ store });
const { canAction } = usePermission();
const canWriteRecord = computed(() => canAction(sandboxRecordActions.edit));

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

/** Selected ids whose current State matches the workflow source. */
function selectedIdsFor(from: SandboxWorkflowState, selectedItems: unknown): string[] {
  return selectedSandboxIdsFor(from, selectedItems);
}

/** Bulk-write State and Progress for selected rows that can take the next step. */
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
