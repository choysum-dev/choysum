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
    :action-ids="{ create: stateActions.create, delete: stateActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyVarcharField :store="store" prop="Name" />
    <ChoyVarcharField :store="store" prop="Code" />
    <ChoyManyToOneField :store="store" prop="CountryId"><ChoyVarcharField :store="store" prop="CountryId.Name" /></ChoyManyToOneField>
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type State from '@/base/service/models/state';
import { stateActions } from './state_actions';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyListView,
  ChoyManyToOneField,
  ChoySearchView,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';

defineOptions({ name: 'StateListView', inheritAttrs: true });
const props = defineProps<{ store?: ModelStore<State> }>();
const store = resolvePageStore(props.store, 'StateListView');
const { listRef, expose } = useListViewExpose<State>();
defineExpose(expose);
</script>
