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
    :action-ids="{ create: channelActions.create, delete: channelActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyDatetimeField prop="CreatedAt" mode="datetime" :store="store" />
    <ChoyVarcharField prop="DisplayName" :store="store" />
    <ChoyVarcharField prop="Name" :store="store" />
    <ChoySelectionField prop="ChannelType" :store="store" />
    <ChoyBooleanField prop="Active" :store="store" />
    <ChoyVarcharField prop="ChatPairKey" :store="store" />
    <ChoyManyToOneIdField prop="CompanyId" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Channel from '@/message/service/models/channel';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyDatetimeField,
  ChoyListView,
  ChoyManyToOneIdField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { channelActions } from './channel_actions';

defineOptions({ name: 'ChannelListView', inheritAttrs: true });

const props = defineProps<{ store?: ModelStore<Channel> }>();
const store = resolvePageStore(props.store, 'ChannelListView');
const { listRef, expose } = useListViewExpose<Channel>();
defineExpose(expose);
</script>
