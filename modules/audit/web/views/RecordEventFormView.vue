<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode, showHeader, createTo: props.createTo }"
    view-mode="display"
    v-on="$attrs"
  >
    <ChoySection :title="_t('Record Event')">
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
          <ChoyCharField :store="store" prop="ResId" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="FieldName" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="Action" />
        </ChoyCol>
        <ChoyCol>
          <ChoyManyToOneRefField :store="store" prop="ActorId" @value-click="onActorValueClick" />
        </ChoyCol>
        <ChoyCol>
          <ChoyManyToOneRefField :store="store" prop="CompanyId" @value-click="onCompanyValueClick" />
        </ChoyCol>
        <ChoyCol>
          <ChoyCharField :store="store" prop="ChangeSetId" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="RequestId" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="TraceId" />
        </ChoyCol>
        <ChoyCol :span="12">
          <ChoyJsonField :store="store" prop="OldValue" />
        </ChoyCol>
        <ChoyCol :span="12">
          <ChoyJsonField :store="store" prop="NewValue" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>
  </ChoyFormView>
</template>

<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';
import { useRouter } from 'vue-router';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type RecordEvent from '@/audit/service/models/record_event';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
import { openRelatedRecord } from '@/web/web/navigation/openRelatedRecord';
import type { ValueClickPayload } from '@/web/web/components/field/manyToOneTypes';
import {
  ChoyCharField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormView,
  ChoyGrid,
  ChoyJsonField,
  ChoyManyToOneRefField,
  ChoySection,
  ChoySelectionField,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';

defineOptions({ name: 'RecordEventFormView', inheritAttrs: true });
const { _t } = createTranslate('audit', { scope: 'web/views/RecordEventFormView' });

const props = withDefaults(
  defineProps<{
    store?: ModelStore<RecordEvent>;
    recordId?: string;
    viewMode?: ViewMode;
    showHeader?: boolean;
    createTo?: string | RouteLocationRaw | false;
  }>(),
  {
    showHeader: true,
  },
);

const store = resolvePageStore(props.store, 'RecordEventFormView');
const { recordId, viewMode, showHeader } = props;
const router = useRouter();

/** Open the actor user from the read-only record-event form. */
function onActorValueClick(payload: ValueClickPayload) {
  const id = String(payload?.id || '').trim();
  if (!id) return;
  if (typeof router.hasRoute === 'function' && !router.hasRoute('UserDetail')) return;
  openRelatedRecord({ router, to: { name: 'UserDetail', params: { id } } });
}

/** Open the company from the read-only record-event form. */
function onCompanyValueClick(payload: ValueClickPayload) {
  const id = String(payload?.id || '').trim();
  if (!id) return;
  if (typeof router.hasRoute === 'function' && !router.hasRoute('CompanyDetail')) return;
  openRelatedRecord({ router, to: { name: 'CompanyDetail', params: { id } } });
}
</script>
