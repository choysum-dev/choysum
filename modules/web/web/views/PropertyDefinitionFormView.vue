<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, initialValues, viewMode }"
    :action-ids="actionIds"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="flex min-h-full flex-col gap-8">
      <ChoySection :title="_t('Scope')">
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

      <ChoySection :title="_t('Definition')">
        <ChoyPropertiesDefinitionField :store="store" prop="Definition" hide-label />
      </ChoySection>
      <ChoyFormAuditSection :store="store" />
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
  ChoyFormAuditSection,
  ChoyFormView,
  ChoyGrid,
  ChoyPropertiesDefinitionField,
  ChoySection,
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
