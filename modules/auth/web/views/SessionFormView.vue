<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="DisplayName"
    :action-ids="{ create: sessionActions.create, edit: sessionActions.edit, delete: sessionActions.delete }"
    v-on="$attrs"
  >
    <ChoySection :title="_t('Session')">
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
          <ChoySelectionField :store="store" prop="Status" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="AccessTokenId" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="IpAddress" />
        </ChoyCol>
        <ChoyCol>
          <ChoyDatetimeField :store="store" prop="ExpiresAt" />
        </ChoyCol>
        <ChoyCol>
          <ChoyDatetimeField :store="store" prop="LastActivityAt" />
        </ChoyCol>
        <ChoyCol :span="12">
          <ChoyTextField :store="store" prop="DeviceInfo" orientation="vertical" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>

    <ChoySection :title="_t('System')">
      <ChoyGrid>
        <ChoyCol>
          <ChoyDatetimeField :store="store" prop="CreatedAt" />
        </ChoyCol>
        <ChoyCol>
          <ChoyDatetimeField :store="store" prop="UpdatedAt" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Session from '@/auth/service/models/session';
import { sessionActions } from './session_actions';

import UserListView from '@/auth/web/views/UserListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoySection, ChoyCol, ChoyDatetimeField, ChoyFormView, ChoyGrid, ChoyManyToOneField, ChoySelectionField, ChoyTextField, ChoyVarcharField } from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';

defineOptions({ name: 'SessionFormView', inheritAttrs: true });
const { _t } = createTranslate('auth', { scope: 'web/views/SessionFormView' });

const props = defineProps<{
    store?: ModelStore<Session>;
    recordId?: string;
    viewMode?: ViewMode;
}>();

const store = resolvePageStore(props.store, 'SessionFormView');
const { recordId, viewMode } = props;
</script>
