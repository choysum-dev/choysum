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
      <ChoySection>
        <ChoyGrid>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="JobId" />
          </ChoyCol>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="Status" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="FullMethod" />
          </ChoyCol>
          <ChoyCol>
            <ChoyIntField :store="store" prop="Attempt" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="LeaseOwner" />
          </ChoyCol>
          <ChoyCol>
            <ChoyDatetimeField :store="store" prop="LeaseUntil" mode="datetime" />
          </ChoyCol>
          <ChoyCol>
            <ChoyDatetimeField :store="store" prop="StartedAt" mode="datetime" />
          </ChoyCol>
          <ChoyCol>
            <ChoyDatetimeField :store="store" prop="FinishedAt" mode="datetime" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="payload">
          <ChoyTab :label="_t('Payload')" value="payload">
            <ChoyJsonField :store="store" prop="PayloadJson" />
          </ChoyTab>
          <ChoyTab :label="_t('Result')" value="result">
            <ChoyJsonField :store="store" prop="ResultJson" />
          </ChoyTab>
          <ChoyTab :label="_t('Error')" value="error">
            <ChoyJsonField :store="store" prop="ErrorJson" />
          </ChoyTab>
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type JobExecution from '@/task/service/models/execution';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
import {
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormView,
  ChoyGrid,
  ChoyIntField,
  ChoyJsonField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';

defineOptions({ name: 'JobExecutionFormView', inheritAttrs: true });
const { _t } = createTranslate('task', { scope: 'web/views/JobExecutionFormView' });
const props = defineProps<{
  store?: ModelStore<JobExecution>;
  recordId?: string;
  initialValues?: Partial<JobExecution>;
  viewMode?: ViewMode;
}>();
const store = resolvePageStore(props.store, 'JobExecutionFormView');
const { initialValues, viewMode } = props;
const recordId = computed(() => {
  const fromProp = String(props.recordId || '').trim();
  if (fromProp) return fromProp;
  return String(props.initialValues?.Id || '').trim() || undefined;
});
</script>
