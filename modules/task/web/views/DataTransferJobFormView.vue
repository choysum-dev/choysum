<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, initialValues, viewMode }"
    view-mode="display"
    title-prop="DisplayName"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="data-transfer-job-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="data-transfer-job-form-display-name"
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="Direction" />
          </ChoyCol>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="Profile" />
          </ChoyCol>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="Policy" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="TargetModel" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="SourceRef" />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneField :store="store" prop="JobId" />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="CompanyId" />
          </ChoyCol>
          <ChoyCol>
            <ChoyIntField :store="store" prop="ProgressDone" />
          </ChoyCol>
          <ChoyCol>
            <ChoyIntField :store="store" prop="ProgressTotal" />
          </ChoyCol>
          <ChoyCol>
            <ChoyBooleanField :store="store" prop="DryRun" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="spec">
          <ChoyTab :label="_t('Spec')" value="spec">
            <ChoyJsonField :store="store" prop="SpecSnapshotJson" />
          </ChoyTab>
          <ChoyTab :label="_t('Report')" value="report">
            <ChoyGrid>
              <ChoyCol>
                <ChoyVarcharField :store="store" prop="ReportRef" />
              </ChoyCol>
              <ChoyCol :span="12">
                <ChoyJsonField :store="store" prop="ReportJson" />
              </ChoyCol>
            </ChoyGrid>
          </ChoyTab>
          <ChoyFormAuditTab :store="store" data-testid="data-transfer-job-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type DataTransferJob from '@/task/service/models/data_transfer_job';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyIntField,
  ChoyJsonField,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';

defineOptions({ name: 'DataTransferJobFormView', inheritAttrs: true });
const { _t } = createTranslate('task', { scope: 'web/views/DataTransferJobFormView' });
const props = defineProps<{
  store?: ModelStore<DataTransferJob>;
  recordId?: string;
  initialValues?: Partial<DataTransferJob>;
  viewMode?: ViewMode;
}>();
const store = resolvePageStore(props.store, 'DataTransferJobFormView');
const { initialValues, viewMode } = props;
const recordId = computed(() => {
  const fromProp = String(props.recordId || '').trim();
  if (fromProp) return fromProp;
  return String(props.initialValues?.Id || '').trim() || undefined;
});
</script>
