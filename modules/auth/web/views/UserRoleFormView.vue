<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="DisplayName"
    :action-ids="{
      create: userRoleActions.create,
      edit: userRoleActions.edit,
      copy: userRoleActions.copy,
      delete: userRoleActions.delete,
    }"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full" data-testid="user-role-form-sheet">
      <div data-testid="user-role-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="user-role-form-display-name"
            />
          </template>
        </ChoyFormSheetHeader>
      </div>

      <ChoySection>
        <ChoyGrid>
          <ChoyCol>
            <ChoyManyToOneField
              :store="store"
              prop="UserId"
              :search-view="UserListView"
              :search-view-title="_t('Select User')"
            />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneField
              :store="store"
              prop="RoleId"
              :search-view="RoleListView"
              :search-view-title="_t('Select Role')"
            />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="GrantCompanyId" />
          </ChoyCol>
          <ChoyCol>
            <ChoyBooleanField :store="store" prop="GrantAllCompanies" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>

      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="user-role-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type UserRole from '@/auth/service/models/user_role';
import RoleListView from '@/auth/web/views/RoleListView.vue';
import UserListView from '@/auth/web/views/UserListView.vue';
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
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { userRoleActions } from './user_role_actions';

defineOptions({ name: 'UserRoleFormView', inheritAttrs: true });
const { _t } = createTranslate('auth', { scope: 'web/views/UserRoleFormView' });

const props = defineProps<{
  store?: ModelStore<UserRole>;
  recordId?: string;
  viewMode?: ViewMode;
}>();

const store = resolvePageStore(props.store, 'UserRoleFormView');
const { recordId, viewMode } = props;
</script>
