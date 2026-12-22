<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="DisplayName"
    :action-ids="{
      create: recordRuleActions.create,
      edit: recordRuleActions.edit,
      copy: recordRuleActions.copy,
      delete: recordRuleActions.delete,
    }"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full" data-testid="record-rule-form-sheet">
      <!-- Sheet chrome (outside ChoySection); action-bar title stays DisplayName. -->
      <div data-testid="record-rule-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="record-rule-form-display-name"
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
            <ChoySelectionField :store="store" prop="Kind" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>

      <ChoySection :title="_t('Details')">
        <RoleRecordRuleAudienceHints />
        <ChoyGrid>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="MetaApplicationId" />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="MetaModelId" />
          </ChoyCol>
          <ChoyCol>
            <ChoyBooleanField :store="store" prop="PermRead" />
          </ChoyCol>
          <ChoyCol>
            <ChoyBooleanField :store="store" prop="PermWrite" />
          </ChoyCol>
          <ChoyCol>
            <ChoyBooleanField :store="store" prop="PermCreate" />
          </ChoyCol>
          <ChoyCol>
            <ChoyBooleanField :store="store" prop="PermDelete" />
          </ChoyCol>
          <ChoyCol :span="12">
            <ChoyJsonField :store="store" prop="Condition" :allow-array="true" />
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
import type RoleRecordRule from '@/auth/service/models/role_record_rule';
import { recordRuleActions } from './role_record_rule_actions';

import RoleListView from '@/auth/web/views/RoleListView.vue';
import RoleRecordRuleAudienceHints from '@/auth/web/views/RoleRecordRuleAudienceHints.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyJsonField,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoySelectionField,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';

defineOptions({ name: 'RoleRecordRuleFormView', inheritAttrs: true });
const { _t } = createTranslate('auth', { scope: 'web/views/RoleRecordRuleFormView' });

const props = defineProps<{
  store?: ModelStore<RoleRecordRule>;
  recordId?: string;
  viewMode?: ViewMode;
}>();

const store = resolvePageStore(props.store, 'RoleRecordRuleFormView');
const { recordId, viewMode } = props;
</script>
