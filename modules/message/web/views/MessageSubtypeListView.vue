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
    :action-ids="{ create: messageSubtypeActions.create, delete: messageSubtypeActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyVarcharField prop="InternalName" :store="store" />
    <ChoyVarcharField prop="Name" :store="store" />
    <ChoyTextField prop="Description" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type MessageSubtype from '@/message/service/models/message_subtype';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyListView,
  ChoySearchView,
  ChoyTableColumn,
  ChoyTextField,
  ChoyVarcharField,
} from '@/web';
import { messageSubtypeActions } from './message_subtype_actions';

defineOptions({ name: 'MessageSubtypeListView', inheritAttrs: true });

const props = defineProps<{ store?: ModelStore<MessageSubtype> }>();
const store = resolvePageStore(props.store, 'MessageSubtypeListView');
const { listRef, expose } = useListViewExpose<MessageSubtype>();
defineExpose(expose);
</script>
