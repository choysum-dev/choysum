<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="DisplayName"
    :action-ids="{
      create: fieldRuleActions.create,
      edit: fieldRuleActions.edit,
      copy: fieldRuleActions.copy,
      delete: fieldRuleActions.delete,
    }"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full" data-testid="field-rule-form-sheet">
      <!-- Sheet chrome (outside ChoySection); action-bar title stays DisplayName. -->
      <div data-testid="field-rule-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="field-rule-form-display-name"
            />
          </template>
        </ChoyFormSheetHeader>
      </div>

      <ChoySection>
        <ChoyGrid>
          <ChoyCol>
            <ChoyManyToOneField
              :store="store"
              prop="RoleId"
              :search-view="RoleListView"
              :search-view-title="_t('Select Role')"
            />
          </ChoyCol>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="Op" />
          </ChoyCol>
          <ChoyCol>
            <ChoyBooleanField :store="store" prop="Allow" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>

      <ChoySection>
        <ChoyTabs default-value="details">
          <ChoyTab :label="_t('Details')" value="details">
            <div
              class="mb-3 rounded-md border border-info/40 bg-info/10 px-3 py-2 text-sm"
              role="alert"
            >
              <p class="font-medium text-foreground">{{ _t('Cross-role field rule editor') }}</p>
              <p class="mt-1 text-foreground/80">
                {{
                  _t(
                    'Role is required. Pick exactly one scope: Field (+ Model), Model, Application, or leave all empty for Global.'
                  )
                }}
              </p>
            </div>
            <ChoyGrid>
              <ChoyCol>
                <ChoyManyToOneIdField :store="store" prop="MetaApplicationId" hide-help />
              </ChoyCol>
              <ChoyCol>
                <ChoyManyToOneIdField :store="store" prop="MetaModelId" hide-help />
              </ChoyCol>
              <ChoyCol>
                <ChoyManyToOneIdField :store="store" prop="MetaFieldId" hide-help />
              </ChoyCol>
            </ChoyGrid>
          </ChoyTab>
          <ChoyFormAuditTab :store="store" data-testid="field-rule-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type RoleFieldRule from '@/auth/service/models/role_field_rule';
import RoleListView from '@/auth/web/views/RoleListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { fieldRuleActions } from './role_field_rule_actions';

defineOptions({ name: 'RoleFieldRuleFormView', inheritAttrs: true });
const { _t } = createTranslate('auth', { scope: 'web/views/RoleFieldRuleFormView' });

const props = defineProps<{
  store?: ModelStore<RoleFieldRule>;
  recordId?: string;
  viewMode?: ViewMode;
}>();

const store = resolvePageStore(props.store, 'RoleFieldRuleFormView');
const { recordId, viewMode } = props;
</script>
