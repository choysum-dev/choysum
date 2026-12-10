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
    :action-ids="{ create: notificationActions.create, delete: notificationActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyDatetimeField prop="CreatedAt" mode="datetime" :store="store" />
    <ChoyManyToOneIdField prop="UserId" :store="store" />
    <ChoyBooleanField prop="IsRead" :store="store" />
    <ChoyManyToOneIdField prop="MessageId" :store="store" />
    <ChoyVarcharField prop="Model" :store="store" />
    <ChoyReferenceField prop="ResId" model-prop="Model" :store="store" />
    <ChoyVarcharField prop="BodyPreview" :store="store" />
    <ChoyManyToOneIdField prop="AuthorUid" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Notification from '@/message/service/models/notification';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyDatetimeField,
  ChoyListView,
  ChoyManyToOneIdField,
  ChoyReferenceField,
  ChoySearchView,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { notificationActions } from './notification_actions';

defineOptions({ name: 'NotificationListView', inheritAttrs: true });

const props = defineProps<{ store?: ModelStore<Notification> }>();
const store = resolvePageStore(props.store, 'NotificationListView');
const { listRef, expose } = useListViewExpose<Notification>();
defineExpose(expose);
</script>
