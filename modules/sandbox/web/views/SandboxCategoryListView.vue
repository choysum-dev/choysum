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
    :action-ids="{ create: categoryActions.create, delete: categoryActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyVarcharField :store="store" prop="Name" />
    <ChoyVarcharField :store="store" prop="Code" />
    <ChoyManyToOneField :store="store" prop="ParentId">
      <ChoyVarcharField :store="store" prop="ParentId.Name" :label="_t('Parent')" />
    </ChoyManyToOneField>
    <ChoyBooleanField :store="store" prop="IsActive" widget="checkbox" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type SandboxCategory from '@/sandbox/service/models/sandbox_category';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { categoryActions } from './sandbox_category_actions';
import {
  ChoyBooleanField,
  ChoyListView,
  ChoyManyToOneField,
  ChoySearchView,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { createTranslate } from '@/web/web/i18n';

defineOptions({ name: 'SandboxCategoryListView', inheritAttrs: true });

const { _t } = createTranslate('sandbox', { scope: 'web/views/SandboxCategoryListView' });

const props = defineProps<{
  store?: ModelStore<SandboxCategory>;
}>();
const store = resolvePageStore(props.store, 'SandboxCategoryListView');

const { listRef, expose } = useListViewExpose<SandboxCategory>();
defineExpose(expose);
</script>
