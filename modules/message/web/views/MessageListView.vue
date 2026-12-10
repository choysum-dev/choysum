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
    :action-ids="{ create: messageActions.create, delete: messageActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyDatetimeField prop="CreatedAt" mode="datetime" :store="store" />
    <ChoySelectionField prop="Type" :store="store" />
    <ChoyManyToOneIdField prop="AuthorUid" :store="store" />
    <ChoyVarcharField prop="Model" :store="store" />
    <ChoyReferenceField prop="ResId" model-prop="Model" :store="store" />
    <ChoyTextField prop="Body" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Message from '@/message/service/models/message';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyDatetimeField,
  ChoyListView,
  ChoyManyToOneIdField,
  ChoyReferenceField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyTextField,
  ChoyVarcharField,
} from '@/web';
import { messageActions } from './message_actions';

defineOptions({ name: 'MessageListView', inheritAttrs: true });

const props = defineProps<{ store?: ModelStore<Message> }>();
const store = resolvePageStore(props.store, 'MessageListView');
const { listRef, expose } = useListViewExpose<Message>();
defineExpose(expose);
</script>
