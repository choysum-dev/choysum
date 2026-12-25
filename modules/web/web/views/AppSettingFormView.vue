<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, initialValues, viewMode }"
    title-prop="DisplayName"
    :action-ids="actionIds"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="app-setting-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="app-setting-form-display-name"
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid :cols="12">
          <ChoyCol :span="6">
            <ChoyVarcharField
              :store="store"
              prop="Key"
              :label="_t('Key')"
              :rules="requiredRules"
              trim-on-blur="both"
            />
          </ChoyCol>
          <ChoyCol :span="12">
            <ChoyTextField
              :store="store"
              prop="Value"
              :label="_t('Value')"
              :nullable="false"
            />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="app-setting-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { ModelStore } from '@/web/web/stores/modelStore';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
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
  type ChoyViewMode as ViewMode,
} from '@/web';
import { deriveModelOpActionId } from '@/web/web/components/view/resolveViewActionIds';

defineOptions({ name: 'AppSettingFormView', inheritAttrs: true });
const { _t } = createTranslate('web', { scope: 'web/views/AppSettingFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);

const props = defineProps<{
    store?: ModelStore<any>;
    application: string;
    recordId?: string;
    initialValues?: Record<string, unknown>;
    viewMode?: ViewMode;
}>();

const store = resolvePageStore(props.store, 'AppSettingFormView');
const { recordId, initialValues, viewMode } = props;
const actionIds = computed(() => {
  const model = `${String(props.application || '').trim()}.AppSetting`;
  return {
    create: deriveModelOpActionId(model, 'create'),
    edit: deriveModelOpActionId(model, 'edit'),
    copy: deriveModelOpActionId(model, 'copy'),
    delete: deriveModelOpActionId(model, 'delete'),
  };
});
</script>
