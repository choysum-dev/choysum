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
    :can-open-detail="canOpenDetail"
    :action-ids="{ create: tagActions.create, delete: tagActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyVarcharField :store="store" prop="Name" />
    <ChoyManyToOneIdField :store="store" prop="CompanyId" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Tag from '@/document/service/models/tag';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import {
  ChoyListView,
  ChoyManyToOneIdField,
  ChoySearchView,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { tagActions, tagOpenDetailAction } from './tag_actions';

defineOptions({ name: 'TagListView', inheritAttrs: true });

const props = defineProps<{ store?: ModelStore<Tag> }>();
const store = resolvePageStore(props.store, 'TagListView');
const { listRef, expose } = useListViewExpose<Tag>();
defineExpose(expose);
const { canAction } = usePermission();

function canOpenDetail() {
  return canAction(tagOpenDetailAction);
}
</script>
