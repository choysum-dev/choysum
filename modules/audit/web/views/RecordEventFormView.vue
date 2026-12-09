<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode, createTo: props.createTo }"
    view-mode="display"
    :settings="formSettings"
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
        <ChoyCol v-if="showFieldName">
          <ChoyVarcharField :store="store" prop="FieldName" />
        </ChoyCol>
        <ChoyCol v-if="showAction">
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
import { computed, ref, watch } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import { useRoute } from 'vue-router';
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
const fallbackTitle = computed(() => _t('Record Event'));

const props = defineProps<{
  store?: ModelStore<RecordEvent>;
  recordId?: string;
  viewMode?: ViewMode;
  createTo?: string | RouteLocationRaw | false;
}>();

const route = useRoute();
const store = resolvePageStore(props.store, 'RecordEventFormView');
const { recordId, viewMode } = props;

/**
 * ModelStore has no form draft. Browse the row for page title + Type-gated fields.
 * Prefer a human DisplayName snapshot; ignore values that are only ResId.
 */
const pageTitle = ref(fallbackTitle.value);
const eventType = ref('');
let titleLoadSeq = 0;

watch(
  () => [props.recordId, route.params.id] as const,
  async ([propId, routeId]) => {
    const id = String(propId || routeId || '').trim();
    const seq = ++titleLoadSeq;
    if (!id) {
      pageTitle.value = fallbackTitle.value;
      eventType.value = '';
      return;
    }
    try {
      const row = (await (store as any).Browse?.(id, ['DisplayName', 'ResId', 'Type'])) as
        | { DisplayName?: unknown; ResId?: unknown; Type?: unknown }
        | null
        | undefined;
      if (seq !== titleLoadSeq) return;
      const dn = String(row?.DisplayName ?? '').trim();
      const resId = String(row?.ResId ?? '').trim();
      pageTitle.value = dn && dn !== resId ? dn : fallbackTitle.value;
      eventType.value = String(row?.Type ?? '').trim();
    } catch {
      if (seq !== titleLoadSeq) return;
      pageTitle.value = fallbackTitle.value;
      eventType.value = '';
    }
  },
  { immediate: true },
);

const showFieldName = computed(() => eventType.value === 'update');
const showAction = computed(() => eventType.value === 'action');
const formSettings = computed(() => ({ pageTitle: pageTitle.value }));
</script>
