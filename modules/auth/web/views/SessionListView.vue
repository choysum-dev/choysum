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
    :show-header="showHeader"
    :action-ids="{ create: sessionActions.create, delete: sessionActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyVarcharField prop="UserId.Username" :store="store" />
    <ChoyVarcharField prop="IpAddress" :store="store" />
    <ChoyVarcharField prop="Status" :store="store" />
    <ChoyDatetimeField prop="LastActivityAt" mode="datetime" :store="store" />
    <ChoyDatetimeField prop="ExpiresAt" mode="datetime" :store="store" />
    <ChoyDatetimeField prop="CreatedAt" mode="datetime" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Session from '@/auth/service/models/session';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyDatetimeField, ChoyListView, ChoySearchView, ChoyTableColumn, ChoyVarcharField } from '@/web';
import { sessionActions } from './session_actions';

defineOptions({ name: 'SessionListView', inheritAttrs: true });
const { _t } = createTranslate('auth', { scope: 'web/views/SessionListView' });



const props = withDefaults(
  defineProps<{
    store?: ModelStore<Session>;
    showHeader?: boolean;
  }>(),
  {
    showHeader: true,
  }
);

const store = resolvePageStore(props.store, 'SessionListView');
const { showHeader } = props;

/**
 * Open the clicked session record in detail view.
 */

const { listRef, expose } = useListViewExpose<Session>();
defineExpose(expose);
</script>
