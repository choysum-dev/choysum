<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div class="token-chart-view flex h-full min-h-0 min-w-0 flex-1 flex-col">
    <div class="sr-only" aria-hidden="true">
      <ChoyVirtualField :store="store" prop="TokenType" />
      <ChoyVirtualField :store="store" prop="Revoked" />
      <ChoyVirtualField :store="store" prop="UserId.Username" />
      <ChoyVirtualField :store="store" prop="ExpiresAt" />
      <ChoyVirtualField :store="store" prop="CreatedAt" />
    </div>

    <ChoyChartView
      class="min-h-0 flex-1"
      :store="store"
      :show-header="showHeader"
      :show-actions="true"
      :action-ids="{ create: tokenActions.create }"
      :has-action="hasAction"
      :create-label="_t('New')"
      :default-groups="defaultGroups"
      :format-label="formatChartLabel"
      :metrics="chartMetrics"
      :chart-types="['bar', 'line', 'pie']"
      chart-type="bar"
      :stacked="true"
      metric-alias="count"
      @action-error="onActionError"
    >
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
import { computed } from 'vue';
import type Token from '@/auth/service/models/token';
import { usePermission } from '@/auth/web/composables/usePermission';
import { defineModelActions } from '@/core/web/resource';
import type { ModelStore } from '@/web/web/stores/modelStore';
import {
  ChoyChartView,
  ChoyMessage,
  ChoySearchView,
  ChoyViewSwitcher,
  ChoyVirtualField,
  useChoyViewRouteSwitch,
  type ChoyViewSwitcherOption,
} from '@/web';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
import type { GroupBySpec } from '@/web/web/query/types';
import { formatTokenRevokedChartLabel } from './token_chart_labels';

defineOptions({ name: 'TokenChartView' });
const { _t, _lt } = createTranslate('auth', { scope: 'web/views/TokenChartView' });

const props = withDefaults(defineProps<{ store?: ModelStore<Token>; showHeader?: boolean }>(), {
  showHeader: true,
});
const store = resolvePageStore(props.store, 'TokenChartView');
const { showHeader } = props;
const tokenActions = defineModelActions('auth.Token', { entityTitle: _lt('Token') });
const { hasAction } = usePermission();

const { active: activeView, defaultGroups: routeGroups, selectView: onViewSelect } =
  useChoyViewRouteSwitch({ store });

/**
 * Category = TokenType, series = Revoked (nested children via fullGroupHierarchy).
 * Demonstrates stackable multi-series ChartView on real Token data.
 */
const defaultGroups = routeGroups.value as GroupBySpec<Token>[];

const chartMetrics = computed(() => [{ alias: 'count', label: _t('Count') }]);

const viewSwitcherOptions = computed<ChoyViewSwitcherOption[]>(() => [
  { value: 'list', label: _t('List View') },
  { value: 'kanban', label: _t('Kanban View') },
  { value: 'chart', label: _t('Chart View') },
]);

function formatChartLabel(label: string): string {
  return formatTokenRevokedChartLabel(label, {
    revoked: _t('Revoked'),
    notRevoked: _t('Not Revoked'),
  });
}

type ChartActionError = {
  action: 'load' | 'search' | 'load-more' | 'move' | 'create' | 'refresh';
  error: Error;
};

function onActionError({ action, error }: ChartActionError) {
  ChoyMessage.error(_t('Failed to load chart'));
  console.error(`Token chart ${action} failed:`, error);
}
</script>
