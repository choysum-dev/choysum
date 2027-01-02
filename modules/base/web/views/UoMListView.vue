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
    :action-ids="{ create: uomActions.create, delete: uomActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyVarcharField :store="store" prop="Name" />
    <ChoyVarcharField :store="store" prop="Symbol" />
    <ChoyManyToOneField :store="store" prop="CategoryId"
      ><ChoyVarcharField :store="store" prop="CategoryId.Name"
    /></ChoyManyToOneField>
    <ChoyBooleanField :store="store" prop="IsReference" />
    <ChoyDecimalField :store="store" prop="Factor" />
    <ChoyDecimalField :store="store" prop="Rounding" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type UoM from '@/base/service/models/uom';
import { uomActions } from './uom_actions';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyDecimalField,
  ChoyListView,
  ChoySearchView,
  ChoyTableColumn,
  ChoyVarcharField,
  ChoyManyToOneField,
} from '@/web';

defineOptions({ name: 'UoMListView', inheritAttrs: true });
const props = defineProps<{ store?: ModelStore<UoM> }>();
const store = resolvePageStore(props.store, 'UoMListView');
const { listRef, expose } = useListViewExpose<UoM>();
defineExpose(expose);
</script>
