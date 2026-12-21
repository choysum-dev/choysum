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
    :create-to="createTo"
    :action-ids="actionIds"
    :detail-to="detailToForRow"
  >
    <template v-if="showSettingsSwitcher" #trailing>
      <ChoyViewSwitcher
        :aria-label="_t('View switcher')"
        :active="activeView"
        :options="resolvedViewSwitcherOptions"
        @select="onViewSelect"
      />
    </template>
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyVarcharField
      :store="store"
      prop="Key"
      :label="_t('Key')"
    />
    <ChoyTextField
      :store="store"
      prop="Value"
      :label="_t('Value')"
    />
  </ChoyListView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { ModelStore } from '@/web/web/stores/modelStore';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
import {
  ChoyListView,
  ChoySearchView,
  ChoyTableColumn,
  ChoyTextField,
  ChoyVarcharField,
  ChoyViewSwitcher,
  useChoyViewRouteSwitch,
  type ChoyViewSwitcherOption,
} from '@/web';
import { deriveModelOpActionId } from '@/web/web/components/view/resolveViewActionIds';

defineOptions({ name: 'AppSettingListView', inheritAttrs: true });
const { _t } = createTranslate('web', { scope: 'web/views/AppSettingListView' });

const props = defineProps<{
  store?: ModelStore<any>;
  application: string;
  /**
   * Optional ViewSwitcher options (include option.to for Settings ↔ Parameters).
   * When omitted or fewer than two visible options, the switcher is hidden.
   */
  viewSwitcherOptions?: ChoyViewSwitcherOption[];
}>();

const application = computed(() => String(props.application || '').trim());
const actionIds = computed(() => ({
  create: deriveModelOpActionId(`${application.value}.AppSetting`, 'create'),
  delete: deriveModelOpActionId(`${application.value}.AppSetting`, 'delete'),
}));
const store = resolvePageStore(props.store, 'AppSettingListView');
const createTo = computed(() => {
  const app = application.value;
  return app ? `/web/app-settings/${app}/new` : false;
});

const { active: activeView, selectView: onViewSelect } = useChoyViewRouteSwitch();

const resolvedViewSwitcherOptions = computed(() => props.viewSwitcherOptions || []);
const showSettingsSwitcher = computed(() => resolvedViewSwitcherOptions.value.length > 1);

function detailToForRow(row: Record<string, unknown>) {
  const id = String(row?.Id ?? '').trim();
  const app = application.value;
  if (!id || !app) return null;
  return `/web/app-settings/${app}/${id}`;
}

const { listRef, expose } = useListViewExpose<any>();
defineExpose(expose);
</script>
