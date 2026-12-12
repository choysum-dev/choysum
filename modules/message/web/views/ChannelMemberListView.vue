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
    :action-ids="{ create: channelMemberActions.create, delete: channelMemberActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyDatetimeField prop="CreatedAt" mode="datetime" :store="store" />
    <ChoyManyToOneIdField prop="ChannelId" :store="store" />
    <ChoyManyToOneIdField prop="UserId" :store="store" />
    <ChoySelectionField prop="Role" :store="store" />
    <ChoyManyToOneIdField prop="LastSeenMessageId" :store="store" />
    <ChoyBooleanField prop="Folded" :store="store" />
    <ChoyDatetimeField prop="LastInterestAt" mode="datetime" :store="store" />
    <ChoyManyToOneIdField prop="CompanyId" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type ChannelMember from '@/message/service/models/channel_member';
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
} from '@/web';
import { channelMemberActions } from './channel_member_actions';

defineOptions({ name: 'ChannelMemberListView', inheritAttrs: true });

const props = defineProps<{ store?: ModelStore<ChannelMember> }>();
const store = resolvePageStore(props.store, 'ChannelMemberListView');
const { listRef, expose } = useListViewExpose<ChannelMember>();
defineExpose(expose);
</script>
