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
    :action-ids="{ create: cityActions.create, delete: cityActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyVarcharField :store="store" prop="Name" />
    <ChoyVarcharField :store="store" prop="Code" />
    <ChoyManyToOneField :store="store" prop="CountryId"><ChoyVarcharField :store="store" prop="CountryId.Name" /></ChoyManyToOneField>
    <ChoyManyToOneField :store="store" prop="StateId"
      ><ChoyVarcharField :store="store" prop="StateId.Name"
    /></ChoyManyToOneField>
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type City from '@/base/service/models/city';
import { cityActions } from './city_actions';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyListView,
  ChoyManyToOneField,
  ChoySearchView,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';

defineOptions({ name: 'CityListView', inheritAttrs: true });
const props = defineProps<{ store?: ModelStore<City> }>();
const store = resolvePageStore(props.store, 'CityListView');
const { listRef, expose } = useListViewExpose<City>();
defineExpose(expose);
</script>
