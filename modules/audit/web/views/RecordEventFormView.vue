<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode, createTo: props.createTo }"
    view-mode="display"
    title-prop="DisplayName"
    v-on="$attrs"
  >
    <ChoySection :title="_t('Event')">
      <ChoyGrid>
        <ChoyCol>
          <ChoyDatetimeField :store="store" prop="CreatedAt" mode="datetime" />
        </ChoyCol>
        <ChoyCol>
          <ChoySelectionField :store="store" prop="Type" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="Model" />
        </ChoyCol>
        <ChoyCol>
          <ChoyReferenceField :store="store" prop="ResId" model-prop="Model" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="FieldName" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="Action" />
        </ChoyCol>
        <ChoyCol>
          <ChoyManyToOneIdField :store="store" prop="ActorId" :empty-display="systemActorLabel" />
        </ChoyCol>
        <ChoyCol>
          <ChoyManyToOneIdField :store="store" prop="CompanyId" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>

    <ChoySection :title="_t('Change')">
      <ChoyGrid>
        <ChoyCol :span="12">
          <ChoyJsonField :store="store" prop="OldValue" />
        </ChoyCol>
        <ChoyCol :span="12">
          <ChoyJsonField :store="store" prop="NewValue" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>

    <ChoySection :title="_t('Correlation')">
      <ChoyGrid>
        <ChoyCol>
          <ChoyCharField :store="store" prop="ChangeSetId" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="RequestId" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="TraceId" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type RecordEvent from '@/audit/service/models/record_event';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
import {
  ChoyCharField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyReferenceField,
  ChoyFormView,
  ChoyGrid,
  ChoyJsonField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoySelectionField,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';

defineOptions({ name: 'RecordEventFormView', inheritAttrs: true });
const { _t } = createTranslate('audit', { scope: 'web/views/RecordEventFormView' });
const systemActorLabel = computed(() => _t('System'));

const props = defineProps<{
  store?: ModelStore<RecordEvent>;
  recordId?: string;
  viewMode?: ViewMode;
  createTo?: string | RouteLocationRaw | false;
}>();

const store = resolvePageStore(props.store, 'RecordEventFormView');
const { recordId, viewMode } = props;
</script>
