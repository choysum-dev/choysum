<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <!--
    Read-only admin ledger for meta.MetaModuleSourceSnapshot (Settings: Source Snapshots).
    Local scan / registry sync own writes; this List is auth.admin diagnostics.
  -->
  <ChoyListView
    ref="listRef"
    v-bind="$attrs"
    :store="store"
    :searchView="ChoySearchView"
    :detail-to="detailToForRow"
  >
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyVarcharField
      :store="store"
      prop="ModuleName"
      :label="_t('Module Name')"
    />
    <ChoyVarcharField
      :store="store"
      prop="SourceType"
      :label="_t('Source Type')"
    />
    <ChoyVarcharField
      :store="store"
      prop="SourceRef"
      :label="_t('Source Ref')"
    />
    <ChoyBooleanField
      :store="store"
      prop="Available"
      :label="_t('Available')"
    />
    <ChoyVarcharField
      :store="store"
      prop="Version"
      :label="_t('Version')"
    />
    <ChoyDatetimeField
      :store="store"
      prop="LastSyncAt"
      :label="_t('Last Sync At')"
    />
    <ChoyTextField
      :store="store"
      prop="LastErrorMessage"
      :label="_t('Last Error')"
    />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
import {
  ChoyBooleanField,
  ChoyDatetimeField,
  ChoyListView,
  ChoySearchView,
  ChoyTableColumn,
  ChoyTextField,
  ChoyVarcharField,
} from '@/web';

defineOptions({ name: 'MetaModuleSourceSnapshotListView', inheritAttrs: true });
const { _t } = createTranslate('meta', { scope: 'web/views/MetaModuleSourceSnapshotListView' });

const props = defineProps<{
  store?: ModelStore<any>;
}>();

const store = resolvePageStore(props.store, 'MetaModuleSourceSnapshotListView');

function detailToForRow(row: Record<string, unknown>) {
  const id = String(row?.Id ?? '').trim();
  if (!id) return null;
  return { name: 'MetaModuleSourceSnapshotDetail', params: { id } };
}

const { listRef, expose } = useListViewExpose<any>();
defineExpose(expose);
</script>
