<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyListView
    ref="listRef"
    :key="searchRemountKey"
    class="token-list-view"
    v-bind="$attrs"
    :store="store"
    :searchView="ChoySearchView"
    :show-header="showHeader"
    :action-ids="tokenCollectionActionIds"
  >
    <!-- View-mode toggles only; ListView keeps pagination at the trailing edge. -->
    <template v-if="showHeader !== false" #trailing>
      <ChoyViewSwitcher
        :aria-label="_t('View switcher')"
        :active="activeView"
        :options="viewSwitcherOptions"
        @select="onViewSelect"
      />
    </template>

    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />

    <ChoyVarcharField prop="UserId.Username" :store="store" />
    <ChoySelectionField prop="TokenType" :store="store" />
    <ChoyDatetimeField prop="ExpiresAt" mode="datetime" :store="store" />
    <ChoyBooleanField :store="store" prop="Revoked" widget="checkbox" :readonly="true" />
    <ChoyDatetimeField prop="RevokedAt" mode="datetime" :store="store" />
    <ChoyDatetimeField prop="CreatedAt" mode="datetime" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Token from '@/auth/service/models/token';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { tokenCollectionActionIds } from './token_actions';
import { useTokenCollectionSearchDefaults } from './token_search_defaults';
import {
  ChoyBooleanField,
  ChoyDatetimeField,
  ChoyListView,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
  ChoyViewSwitcher,
  useChoyViewRouteSwitch,
  type ChoyViewSwitcherOption,
} from '@/web';

defineOptions({ name: 'TokenListView', inheritAttrs: false });
const { _t } = createTranslate('auth', { scope: 'web/views/TokenListView' });

const props = withDefaults(
  defineProps<{
    store?: ModelStore<Token>;
    showHeader?: boolean;
  }>(),
  { showHeader: true },
);

const store = resolvePageStore(props.store, 'TokenListView');
const { searchRemountKey } = useTokenCollectionSearchDefaults(store, _t);
const { active: activeView, selectView: onViewSelect } = useChoyViewRouteSwitch({ store });
const showHeader = props.showHeader;

const viewSwitcherOptions = computed<ChoyViewSwitcherOption[]>(() => [
  { value: 'list', label: _t('List') },
  { value: 'kanban', label: _t('Board') },
  { value: 'chart', label: _t('Chart') },
]);


const { listRef, expose } = useListViewExpose<Token>();
defineExpose(expose);
</script>
