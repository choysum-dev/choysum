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
    :action-ids="{}"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyManyToOneField :store="store" prop="SequenceId"
      ><ChoyVarcharField :store="store" prop="SequenceId.Name"
    /></ChoyManyToOneField>
    <ChoyVarcharField :store="store" prop="IdempotencyKey" />
    <ChoyIntField :store="store" prop="Count" />
    <ChoyBooleanField :store="store" prop="DryRun" />
    <ChoyBigintField :store="store" prop="RangeStart" />
    <ChoyBigintField :store="store" prop="RangeEnd" />
    <ChoyDatetimeField :store="store" prop="ExpiresAt" />
    <template #empty>
      <ChoyEmpty
        class="w-full !gap-3 !p-4 md:!p-6"
        :description="_t('No issued numbers yet. Numbers appear here after Sequence.Next runs for a document.')"
      />
    </template>
  </ChoyListView>
</template>

<script setup lang="ts">
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type SequenceIdempotency from '@/base/service/models/sequence_idempotency';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyBooleanField, ChoyDatetimeField, ChoyEmpty, ChoyListView, ChoyManyToOneField, ChoyNumberField, ChoySearchView, ChoyTableColumn, ChoyVarcharField, ChoyIntField, ChoyBigintField} from '@/web';

defineOptions({ name: 'SequenceIdempotencyListView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/SequenceIdempotencyListView' });
const props = defineProps<{ store?: ModelStore<SequenceIdempotency> }>();
const store = resolvePageStore(props.store, 'SequenceIdempotencyListView');
const { listRef, expose } = useListViewExpose<SequenceIdempotency>();
defineExpose(expose);
</script>
