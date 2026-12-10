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
    :action-ids="{ create: followerActions.create, delete: followerActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyVarcharField prop="Model" :store="store" />
    <ChoyReferenceField prop="ResId" model-prop="Model" :store="store" />
    <ChoyManyToOneIdField prop="UserId" :store="store" />
    <ChoyManyToOneIdField prop="SubtypeId" :store="store" />
    <ChoyManyToOneIdField prop="CompanyId" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Follower from '@/message/service/models/follower';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyListView,
  ChoyManyToOneIdField,
  ChoyReferenceField,
  ChoySearchView,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { followerActions } from './follower_actions';

defineOptions({ name: 'FollowerListView', inheritAttrs: true });

const props = defineProps<{ store?: ModelStore<Follower> }>();
const store = resolvePageStore(props.store, 'FollowerListView');
const { listRef, expose } = useListViewExpose<Follower>();
defineExpose(expose);
</script>
