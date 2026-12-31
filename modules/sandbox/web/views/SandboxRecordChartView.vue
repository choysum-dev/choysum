<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div class="sandbox-record-chart-view flex h-full min-h-0 min-w-0 flex-1 flex-col">
    <div class="sr-only" aria-hidden="true">
      <ChoyVirtualField :store="store" prop="State" />
      <ChoyVirtualField :store="store" prop="IsActive" />
      <ChoyVirtualField :store="store" prop="Title" />
      <ChoyVirtualField :store="store" prop="Code" />
    </div>

    <ChoyChartView
      class="min-h-0 flex-1"
      :store="store"
      :show-header="showHeader"
      :forced-condition="forcedCondition"
      :action-ids="{ create: sandboxRecordActions.create }"
      :create-label="_t('New')"
      :default-groups="defaultGroups"
      :metrics="chartMetrics"
      :chart-types="['bar', 'line', 'pie']"
      chart-type="bar"
      :stacked="true"
      metric-alias="count"
      @action-error="onActionError"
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

      <template #search="{ onQueryUpdate }">
        <ChoySearchView
          class="min-w-0 w-full"
          :store="store"
          :default-groups="defaultGroups"
          @query-update="onQueryUpdate"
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
    </ChoyChartView>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type SandboxRecord from '@/sandbox/service/models/sandbox_record';
import type { ModelStore } from '@/web/web/stores/modelStore';
import {
  ChoyChartView,
  ChoyMessage,
  ChoyModelTree,
  ChoySearchView,
  ChoyViewSwitcher,
  ChoyVirtualField,
  useChoyViewRouteSwitch,
  type ChoyViewSwitcherOption,
} from '@/web';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
import type { GroupBySpec } from '@/web/web/query/types';
import { useSandboxRecordCategoryNav } from '../composables/useSandboxRecordCategoryNav';
import { sandboxRecordActions } from './sandbox_record_actions';

defineOptions({ name: 'SandboxRecordChartView' });
const { _t } = createTranslate('sandbox', { scope: 'web/views/SandboxRecordChartView' });

const props = withDefaults(
  defineProps<{
    store?: ModelStore<SandboxRecord>;
    showHeader?: boolean;
  }>(),
  { showHeader: true },
);
const store = resolvePageStore(props.store, 'SandboxRecordChartView');
const { showHeader } = props;
const categoryTreeRef = ref<{
  collectSubtreeIds?: (id: string) => Promise<string[]>;
  hasKey?: (id: string) => Promise<boolean>;
} | null>(null);
const { selectedKey, forcedCondition, onSelect } = useSandboxRecordCategoryNav(categoryTreeRef);

const { active: activeView, defaultGroups: routeGroups, selectView: onViewSelect } =
  useChoyViewRouteSwitch({ store });
const defaultGroups = routeGroups.value as GroupBySpec<SandboxRecord>[];
const chartMetrics = computed(() => [{ alias: 'count', label: _t('Count') }]);

const viewSwitcherOptions = computed<ChoyViewSwitcherOption[]>(() => [
  { value: 'list', label: _t('List View') },
  { value: 'kanban', label: _t('Kanban View') },
  { value: 'chart', label: _t('Chart View') },
]);

type ChartActionError = {
  action: 'load' | 'search' | 'load-more' | 'move' | 'create' | 'refresh';
  error: Error;
};

/** Surface chart load/search failures. */
function onActionError({ action, error }: ChartActionError) {
  ChoyMessage.error(_t('Failed to load chart'));
  console.error(`Sandbox chart ${action} failed:`, error);
}
</script>