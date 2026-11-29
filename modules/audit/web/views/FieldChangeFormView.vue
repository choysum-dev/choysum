<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode, showHeader }"
    view-mode="display"
    v-on="$attrs"
  >
    <ChoySection :title="_t('Field Change')">
      <ChoyGrid>
        <ChoyCol>
          <ChoyDatetimeField :store="store" prop="At" mode="datetime" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="Kind" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="Model" />
        </ChoyCol>
        <ChoyCol>
          <ChoyCharField :store="store" prop="ResId" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="Field" />
        </ChoyCol>
        <ChoyCol>
          <ChoyCharField :store="store" prop="ActorUid" />
        </ChoyCol>
        <ChoyCol>
          <ChoyCharField :store="store" prop="CompanyId" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="RequestId" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="TraceId" />
        </ChoyCol>
        <ChoyCol :span="12">
          <ChoyTextField :store="store" prop="OldValue" />
        </ChoyCol>
        <ChoyCol :span="12">
          <ChoyTextField :store="store" prop="NewValue" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>
  </ChoyFormView>
</template>

<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type FieldChange from '@/audit/service/models/field_change';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
import {
  ChoyCharField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormView,
  ChoyGrid,
  ChoySection,
  ChoyTextField,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';

defineOptions({ name: 'FieldChangeFormView', inheritAttrs: true });
const { _t } = createTranslate('audit', { scope: 'web/views/FieldChangeFormView' });

const props = withDefaults(
  defineProps<{
    store?: ModelStore<FieldChange>;
    recordId?: string;
    viewMode?: ViewMode;
    showHeader?: boolean;
    createAction?: string | RouteLocationRaw;
  }>(),
  {
    showHeader: true,
  },
);

const store = resolvePageStore(props.store, 'FieldChangeFormView');
const { recordId, viewMode, showHeader } = props;
</script>
