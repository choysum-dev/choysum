<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="DisplayName"
    :action-ids="tokenFormActionIds"
    v-on="$attrs"
  >
    <template #default>
      <div data-anchor="choy.form.sheet" class="min-h-full">
        <!-- Sheet chrome (outside ChoySection); action-bar title stays DisplayName. -->
        <div class="token-form-identity" data-testid="token-form-identity">
          <ChoyFormSheetHeader>
            <template #title>
              <ChoyVarcharField
                :store="store"
                prop="DisplayName"
                hide-label
                hide-help
                :show-word-limit="false"
                readonly
                data-testid="token-form-display-name"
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
              <ChoySelectionField :store="store" prop="TokenType" />
            </ChoyCol>
            <ChoyCol>
              <ChoyBooleanField :store="store" prop="Revoked" widget="switch" />
            </ChoyCol>
          </ChoyGrid>
        </ChoySection>

        <ChoySection :title="_t('Details')">
          <ChoyGrid>
            <ChoyCol :span="6">
              <ChoyVarcharField :store="store" prop="TokenId" orientation="vertical" />
            </ChoyCol>
            <ChoyCol :span="6">
              <ChoyDatetimeField :store="store" prop="ExpiresAt" />
            </ChoyCol>
            <ChoyCol :span="12">
              <ChoyVarcharField :store="store" prop="RevocationReason" />
            </ChoyCol>
          </ChoyGrid>
        </ChoySection>

        <ChoySection :title="_t('Sessions')">
          <ChoyOneToManyField
            :store="store"
            prop="Sessions"
            hide-label
            :readonly="true"
            data-testid="token-form-sessions"
          >
            <ChoyVarcharField :store="store" prop="Sessions.DisplayName" />
            <ChoyVarcharField :store="store" prop="Sessions.Status" />
            <ChoyVarcharField :store="store" prop="Sessions.IpAddress" />
            <ChoyDatetimeField :store="store" prop="Sessions.LastActivityAt" />
          </ChoyOneToManyField>
        </ChoySection>

        <ChoySection :title="_t('System')">
          <ChoyGrid>
            <ChoyCol>
              <ChoyDatetimeField :store="store" prop="RevokedAt" />
            </ChoyCol>
            <ChoyCol>
              <ChoyDatetimeField :store="store" prop="CreatedAt" />
            </ChoyCol>
            <ChoyCol>
              <ChoyDatetimeField :store="store" prop="UpdatedAt" />
            </ChoyCol>
          </ChoyGrid>
        </ChoySection>
      </div>
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import { tokenFormActionIds } from './token_actions';

import type Token from '@/auth/service/models/token';

import UserListView from '@/auth/web/views/UserListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneField,
  ChoyOneToManyField,
  ChoySection,
  ChoySelectionField,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';

defineOptions({ name: 'TokenFormView', inheritAttrs: true });
const { _t } = createTranslate('auth', { scope: 'web/views/TokenFormView' });

const props = defineProps<{
  store?: ModelStore<Token>;
  recordId?: string;
  viewMode?: ViewMode;
}>();

const store = resolvePageStore(props.store, 'TokenFormView');
const { recordId, viewMode } = props;
</script>
