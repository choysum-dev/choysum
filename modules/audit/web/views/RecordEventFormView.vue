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
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="record-event-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="record-event-form-display-name"
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="Type" />
          </ChoyCol>
          <ChoyCol>
            <ChoyReferenceField :store="store" prop="ResId" model-prop="Model" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="Model" />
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
      <ChoySection>
        <ChoyTabs default-value="change">
          <ChoyTab :label="_t('Change')" value="change" data-testid="record-event-form-change-tab">
            <ChoyGrid>
              <ChoyCol :span="12">
                <ChoyJsonField :store="store" prop="OldValue" />
              </ChoyCol>
              <ChoyCol :span="12">
                <ChoyJsonField :store="store" prop="NewValue" />
              </ChoyCol>
            </ChoyGrid>
          </ChoyTab>
          <ChoyTab :label="_t('Correlation')" value="correlation" data-testid="record-event-form-correlation-tab">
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
          </ChoyTab>
          <ChoyFormAuditTab :store="store" data-testid="record-event-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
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
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyJsonField,
  ChoyManyToOneIdField,
  ChoyReferenceField,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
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
