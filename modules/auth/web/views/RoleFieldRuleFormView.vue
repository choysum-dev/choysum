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
      <!-- Sheet chrome: Role identity (cross-role catalog). -->
      <div data-testid="field-rule-form-identity">
        <ChoyFormSheetHeader :emphasize-title="false">
          <template #title>
            <div class="min-w-0 w-full">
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
                  <ChoySelectionField :store="store" prop="PermRead" />
                </ChoyCol>
                <ChoyCol>
                  <ChoySelectionField :store="store" prop="PermWrite" />
                </ChoyCol>
              </ChoyGrid>
            </div>
          </template>
        </ChoyFormSheetHeader>
      </div>

      <ChoySection :title="_t('Details')">
        <div
          class="mb-3 rounded-md border border-info/40 bg-info/10 px-3 py-2 text-sm"
          role="alert"
        >
          <p class="font-medium text-foreground">{{ _t('Cross-role field rule editor') }}</p>
          <p class="mt-1 text-foreground/80">
            {{
              _t(
                'Role is required. Pick exactly one scope: Field (+ Model), Model, Application, Logical Model (all host apps / all business fields on that short name), or leave all empty for Global.'
              )
            }}
          </p>
        </div>
        <ChoyGrid>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="MetaApplicationId" />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="MetaModelId" />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="MetaFieldId" />
          </ChoyCol>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="LogicalModelName" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>

      <ChoySection :title="_t('System')">
        <ChoyGrid>
          <ChoyCol>
            <ChoyDatetimeField :store="store" prop="CreatedAt" :readonly="true" />
          </ChoyCol>
          <ChoyCol>
            <ChoyDatetimeField :store="store" prop="UpdatedAt" :readonly="true" />
          </ChoyCol>
        </ChoyGrid>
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
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoySelectionField,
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
