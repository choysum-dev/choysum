<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="DisplayName"
    :action-ids="{
      create: methodAccessActions.create,
      edit: methodAccessActions.edit,
      copy: methodAccessActions.copy,
      delete: methodAccessActions.delete,
    }"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full" data-testid="method-access-form-sheet">
      <!-- Sheet chrome: Role + Mode identity (cross-role catalog). -->
      <div data-testid="method-access-form-identity">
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
                  <ChoySelectionField :store="store" prop="Mode" />
                </ChoyCol>
                <ChoyCol>
                  <ChoySelectionField :store="store" prop="Source" />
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
          <p class="font-medium text-foreground">{{ _t('Cross-role method access editor') }}</p>
          <p class="mt-1 text-foreground/80">
            {{
              _t(
                'Role is required. Pick exactly one scope: Service, Model, Application, Logical Model (all host apps sharing that short name), or leave all empty for Global. New rows default to Mode=deny; prefer allow for grants. Source is always manual under UI-Option-A.'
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
            <ChoyManyToOneIdField :store="store" prop="MetaServiceId" />
          </ChoyCol>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="LogicalModelName" />
          </ChoyCol>
          <ChoyCol :span="12">
            <ChoyJsonField :store="store" prop="LogicalMethods" :allow-array="true" />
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
import type RoleMethodAccess from '@/auth/service/models/role_method_access';
import RoleListView from '@/auth/web/views/RoleListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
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
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { methodAccessActions } from './role_method_access_actions';

defineOptions({ name: 'RoleMethodAccessFormView', inheritAttrs: true });
const { _t } = createTranslate('auth', { scope: 'web/views/RoleMethodAccessFormView' });

const props = defineProps<{
  store?: ModelStore<RoleMethodAccess>;
  recordId?: string;
  viewMode?: ViewMode;
}>();

const store = resolvePageStore(props.store, 'RoleMethodAccessFormView');
const { recordId, viewMode } = props;
</script>
