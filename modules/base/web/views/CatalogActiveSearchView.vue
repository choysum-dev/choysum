<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoySearchView
    :store="store"
    :default-filters="filters"
    :initial-emit="true"
    @query-update="onQueryUpdate as any"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { ChoySearchView } from '@/web';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type { QueryUpdatePayload } from '@/web/web/query/types';
import { catalogActiveOnlyDefaultFilter } from './catalogSearchDefaults';

defineOptions({ name: 'CatalogActiveSearchView' });
const props = defineProps<{ store: ModelStore<any> }>();
const { store } = props;
const filters = computed(() => [catalogActiveOnlyDefaultFilter()]);
const emit = defineEmits<{ (e: 'query-update', payload: QueryUpdatePayload<any>): void }>();

function onQueryUpdate(payload: QueryUpdatePayload<any>) {
  emit('query-update', payload);
}
</script>
