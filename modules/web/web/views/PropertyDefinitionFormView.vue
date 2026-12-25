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
      <div data-testid="property-definition-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="property-definition-form-display-name"
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid :cols="12">
          <ChoyCol :span="6">
            <ChoyVarcharField
              :store="store"
              prop="TargetModel"
              :label="_t('Target Model')"
              :rules="requiredRules"
            />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyVarcharField
              :store="store"
              prop="PropertiesField"
              :label="_t('Properties Field')"
              :rules="requiredRules"
            />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyVarcharField
              :store="store"
              prop="ContainerModel"
              :label="_t('Container Model')"
            />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyVarcharField
              :store="store"
              prop="ContainerId"
              :label="_t('Container Id')"
            />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="definition">
          <ChoyTab :label="_t('Definition')" value="definition" data-testid="property-definition-form-definition-tab">
            <p
              class="mb-3 text-sm text-muted-foreground"
              data-testid="property-definition-form-definition-caption"
            >
              {{ _t('Property items for this scope: each row is a name, type, and label. This list is the schema, not the values stored on a record.') }}
            </p>
            <ChoyPropertiesDefinitionField :store="store" prop="Definition" hide-label />
          </ChoyTab>
          <ChoyFormAuditTab :store="store" data-testid="property-definition-form-audit-tab" />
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
  ChoyPropertiesDefinitionField,
  ChoySection,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';
import { deriveModelOpActionId } from '@/web/web/components/view/resolveViewActionIds';

defineOptions({ name: 'PropertyDefinitionFormView', inheritAttrs: true });
const { _t } = createTranslate('web', { scope: 'web/views/PropertyDefinitionFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);

const props = defineProps<{
    store?: ModelStore<any>;
    application: string;
    recordId?: string;
    initialValues?: Record<string, unknown>;
    viewMode?: ViewMode;
}>();

const store = resolvePageStore(props.store, 'PropertyDefinitionFormView');
const { recordId, initialValues, viewMode } = props;
const actionIds = computed(() => {
  const model = `${String(props.application || '').trim()}.PropertyDefinition`;
  return {
    create: deriveModelOpActionId(model, 'create'),
    edit: deriveModelOpActionId(model, 'edit'),
    copy: deriveModelOpActionId(model, 'copy'),
    delete: deriveModelOpActionId(model, 'delete'),
  };
});
</script>
