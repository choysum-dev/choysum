<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="DisplayName"
    :action-ids="{ edit: editActionId }"
    v-on="$attrs"
    @update-success="onSaved"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="translation-term-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="translation-term-form-display-name"
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid :cols="12">
          <ChoyCol :span="6">
            <ChoyVarcharField :store="store" prop="Module" :readonly="true" hide-help />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyVarcharField :store="store" prop="Lang" :readonly="true" />
          </ChoyCol>
          <ChoyCol :span="12">
            <ChoyVarcharField :store="store" prop="Scope" :readonly="true" />
          </ChoyCol>
          <ChoyCol :span="12">
            <ChoyTextField :store="store" prop="Src" :readonly="true" hide-help />
          </ChoyCol>
          <ChoyCol :span="12">
            <ChoyTextField :store="store" prop="Value" />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyVarcharField :store="store" prop="Kind" :readonly="true" />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyVarcharField :store="store" prop="Source" :readonly="true" />
          </ChoyCol>
          <ChoyCol :span="12">
            <ChoyTextField :store="store" prop="Comments" :readonly="true" hide-help />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="translation-term-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import { computed } from 'vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { useI18nStore } from '@/web/web/stores/i18nStore';
import {
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoySection,
  ChoyTabs,
  ChoyTextField,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';

defineOptions({ name: 'TranslationTermFormView', inheritAttrs: true });

const props = defineProps<{
    store?: ModelStore<any>;
    application: string;
    recordId?: string;
    viewMode?: ViewMode;
  }>();

const editActionId = computed(() => {
  const app = String(props.application || '').trim();
  return app ? `${app}.action.translation_term_edit` : undefined;
});

const store = resolvePageStore(props.store, 'TranslationTermFormView');
const { recordId, viewMode } = props;

async function onSaved() {
  try {
    await useI18nStore().reloadTerminology();
  } catch {
    /* best-effort SPA catalog refresh */
  }
}
</script>
