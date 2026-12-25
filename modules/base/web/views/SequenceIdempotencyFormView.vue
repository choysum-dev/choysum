<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="DisplayName"
    :action-ids="{
      create: sequenceIdempotencyActions.create,
      edit: sequenceIdempotencyActions.edit,
      copy: sequenceIdempotencyActions.copy,
      delete: sequenceIdempotencyActions.delete,
    }"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="sequence-idempotency-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="sequence-idempotency-form-display-name"
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid :cols="12">
          <ChoyCol :span="4">
            <ChoyManyToOneField :store="store" prop="SequenceId" :search-view="SequenceListView" :search-view-title="_t('Select Sequence')" />
          </ChoyCol>
          <ChoyCol :span="4">
            <ChoyManyToOneField :store="store" prop="CompanyId" :search-view="CompanyListView" :search-view-title="_t('Select Company')" />
          </ChoyCol>
          <ChoyCol :span="4"><ChoyVarcharField :store="store" prop="IdempotencyKey" /></ChoyCol>
          <ChoyCol :span="3"><ChoyIntField :store="store" prop="Count" /></ChoyCol>
          <ChoyCol :span="3"><ChoyBooleanField :store="store" prop="DryRun" /></ChoyCol>
          <ChoyCol :span="3"><ChoyBigintField :store="store" prop="RangeStart" /></ChoyCol>
          <ChoyCol :span="3"><ChoyBigintField :store="store" prop="RangeEnd" /></ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="snapshot">
          <ChoyTab :label="_t('Details')" value="snapshot">
            <ChoyGrid :cols="12">
              <ChoyCol :span="6"><ChoyVarcharField :store="store" prop="CodeSnapshot" /></ChoyCol>
              <ChoyCol :span="6"><ChoyVarcharField :store="store" prop="RequestHash" /></ChoyCol>
              <ChoyCol :span="12"><ChoyJsonField :store="store" prop="FormatSnapshot" /></ChoyCol>
              <ChoyCol :span="4"><ChoyDatetimeField :store="store" prop="ExpiresAt" /></ChoyCol>
            </ChoyGrid>
          </ChoyTab>
          <ChoyFormAuditTab :store="store" data-testid="sequence-idempotency-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type SequenceIdempotency from '@/base/service/models/sequence_idempotency';
import SequenceListView from './SequenceListView.vue';
import CompanyListView from './CompanyListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBigintField,
  ChoyBooleanField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyIntField,
  ChoyJsonField,
  ChoyManyToOneField,
  ChoySection,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { sequenceIdempotencyActions } from './sequence_idempotency_actions';

defineOptions({ name: 'SequenceIdempotencyFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/SequenceIdempotencyFormView' });
const props = withDefaults(
  defineProps<{
    store?: ModelStore<SequenceIdempotency>;
    recordId?: string;
    viewMode?: ViewMode;
}>(),
  {}
);
const store = resolvePageStore(props.store, 'SequenceIdempotencyFormView');
const { recordId, viewMode } = props;
</script>
