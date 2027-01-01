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
    :action-ids="{ create: sequenceActions.create, delete: sequenceActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyVarcharField :store="store" prop="Name" />
    <ChoyVarcharField :store="store" prop="Code" />
    <ChoyManyToOneField :store="store" prop="CompanyId"><ChoyVarcharField :store="store" prop="CompanyId.Name" /></ChoyManyToOneField>
    <ChoyVarcharField :store="store" prop="Prefix" />
    <ChoyVarcharField :store="store" prop="Suffix" />
    <ChoyIntField :store="store" prop="Padding" />
    <ChoyBigintField :store="store" prop="NextNumber" />
    <ChoyBooleanField :store="store" prop="IsActive" />
    <template #empty>
      <ChoyEmpty
        class="w-full !gap-3 !p-4 md:!p-6"
        :description="_t('No sequences yet. Create a sequence with a code such as DOC so documents can take the next number.')"
      />
    </template>
  </ChoyListView>
</template>

<script setup lang="ts">
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Sequence from '@/base/service/models/sequence';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyBooleanField, ChoyEmpty, ChoyListView, ChoyManyToOneField, ChoyNumberField, ChoySearchView, ChoyTableColumn, ChoyVarcharField, ChoyIntField, ChoyBigintField} from '@/web';
import { sequenceActions } from './sequence_actions';

defineOptions({ name: 'SequenceListView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/SequenceListView' });
const props = defineProps<{ store?: ModelStore<Sequence> }>();
const store = resolvePageStore(props.store, 'SequenceListView');
const { listRef, expose } = useListViewExpose<Sequence>();
defineExpose(expose);
</script>
