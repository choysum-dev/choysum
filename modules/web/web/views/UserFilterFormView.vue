<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <!--
    Technical admin Form: Condition/GroupBy are JSON (not the OSearch builder).
    Prefer OSearch Favorites for end-user create/update of search state.
    Settings chrome uses the Saved Filters label for this admin Form.
  -->
  <ChoyFormView
    v-bind="{ store, recordId, initialValues, viewMode }"
    title-prop="Name"
    :action-ids="{
      create: userFilterActions.create,
      edit: userFilterActions.edit,
      copy: userFilterActions.copy,
      delete: userFilterActions.delete,
    }"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="user-filter-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="Name"
              :rules="requiredRules"
              hide-label
              hide-help
              :show-word-limit="false"
              fit-width
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid :cols="12">
          <ChoyCol :span="6">
            <ChoyVarcharField
              :store="store"
              prop="ScopeKey"
              :label="_t('Scope Key')"
              :rules="requiredRules"
            />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyVarcharField
              :store="store"
              prop="Application"
              :label="_t('Application')"
              :rules="requiredRules"
            />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyVarcharField
              :store="store"
              prop="ModelName"
              :label="_t('Model Name')"
              :rules="requiredRules"
            />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyVarcharField
              :store="store"
              prop="UserId"
              :label="_t('User')"
              :help="_t('Empty means shared with all logged-in users. Cannot assign another user.')"
            />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyBooleanField
              :store="store"
              prop="IsDefault"
              :label="_t('Is Default')"
              widget="switch"
            />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="payload">
          <ChoyTab :label="_t('Payload')" value="payload" data-testid="user-filter-form-payload-tab">
            <ChoyGrid :cols="12">
              <ChoyCol :span="12">
                <ChoyJsonField
                  :store="store"
                  prop="Condition"
                  :label="_t('Condition')"
                  :rules="requiredRules"
                  :allow-array="true"
                />
              </ChoyCol>
              <ChoyCol :span="12">
                <ChoyJsonField
                  :store="store"
                  prop="GroupBy"
                  :label="_t('Group By')"
                  :allow-array="true"
                />
              </ChoyCol>
            </ChoyGrid>
          </ChoyTab>
          <ChoyFormAuditTab :store="store" data-testid="user-filter-form-audit-tab" />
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
  ChoyBooleanField,
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyJsonField,
  ChoySection,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';
import { userFilterActions } from './user_filter_actions';

defineOptions({ name: 'UserFilterFormView', inheritAttrs: true });
const { _t } = createTranslate('web', { scope: 'web/views/UserFilterFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);

const props = defineProps<{
    store?: ModelStore<any>;
    recordId?: string;
    initialValues?: Record<string, unknown>;
    viewMode?: ViewMode;
}>();

const store = resolvePageStore(props.store, 'UserFilterFormView');
const { recordId, initialValues, viewMode } = props;
</script>
