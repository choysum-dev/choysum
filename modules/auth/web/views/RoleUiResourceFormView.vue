<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="DisplayName"
    :action-ids="{
      create: uiResourceGrantActions.create,
      edit: uiResourceGrantActions.edit,
      copy: uiResourceGrantActions.copy,
      delete: uiResourceGrantActions.delete,
    }"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full" data-testid="ui-resource-form-sheet">
      <!-- Sheet chrome (outside ChoySection); action-bar title stays DisplayName. -->
      <div data-testid="ui-resource-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="ui-resource-form-display-name"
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
            <ChoyBooleanField :store="store" prop="Allow" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>

      <ChoySection :title="_t('Details')">
        <div
          class="mb-3 rounded-md border border-info/40 bg-info/10 px-3 py-2 text-sm"
          role="alert"
        >
          <p class="font-medium text-foreground">{{ _t('Cross-role UI resource grant editor') }}</p>
          <p class="mt-1 text-foreground/80">
            {{
              _t(
                'Role is required. Prefer the Role form UI tree for day-to-day grants; use this page for cross-role browse and manual bypass rows. Empty Application and UI Resource means global allow/deny for that role.'
              )
            }}
          </p>
        </div>
        <ChoyGrid>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="MetaApplicationId" />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="MetaUiResourceId" />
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
import type RoleUiResource from '@/auth/service/models/role_ui_resource';
import RoleListView from '@/auth/web/views/RoleListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { uiResourceGrantActions } from './role_ui_resource_actions';

defineOptions({ name: 'RoleUiResourceFormView', inheritAttrs: true });
const { _t } = createTranslate('auth', { scope: 'web/views/RoleUiResourceFormView' });

const props = defineProps<{
  store?: ModelStore<RoleUiResource>;
  recordId?: string;
  viewMode?: ViewMode;
}>();

const store = resolvePageStore(props.store, 'RoleUiResourceFormView');
const { recordId, viewMode } = props;
</script>
