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
    :action-ids="{ create: uomCategoryActions.create, delete: uomCategoryActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyVarcharField :store="store" prop="Name" />
    <ChoyVarcharField :store="store" prop="Code" />
    <ChoyBooleanField :store="store" prop="IsActive" />
  </ChoyListView>
</template>

<script setup lang="ts">
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type UoMCategory from '@/base/service/models/uom_category';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyBooleanField, ChoyListView, ChoySearchView, ChoyTableColumn, ChoyVarcharField} from '@/web';
import { uomCategoryActions } from './uom_category_actions';

defineOptions({ name: 'UoMCategoryListView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/UoMCategoryListView' });
const props = defineProps<{ store?: ModelStore<UoMCategory> }>();
const store = resolvePageStore(props.store, 'UoMCategoryListView');
const { listRef, expose } = useListViewExpose<UoMCategory>();
defineExpose(expose);
</script>
