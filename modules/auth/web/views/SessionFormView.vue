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
    <template #default="{ formData }">
      <div data-anchor="choy.form.sheet" class="min-h-full">
        <!-- Sheet chrome (outside ChoySection): Header owns row; fields in #title. -->
        <div class="session-form-identity" data-testid="session-form-identity">
          <ChoyFormSheetHeader :emphasize-title="false">
            <template #title>
              <div class="session-form-identity__fields min-w-0 w-full">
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
                    <ChoyVarcharField :store="store" prop="IpAddress" />
                  </ChoyCol>
                  <ChoyCol>
                    <ChoyDatetimeField :store="store" prop="LastActivityAt" />
                  </ChoyCol>
                </ChoyGrid>
              </div>
            </template>
            <template v-if="effectiveRecordId" #stats>
              <ChoyStatBox data-testid="session-form-identity-stats">
                <ChoyStatInfo
                  :value="userStatLabel(formData)"
                  :label="_t('User')"
                  :icon="User"
                  :empty-value="'—'"
                  :disabled="!relationId(formData?.UserId)"
                  data-testid="session-form-stat-user"
                  @click="openUserRecord(formData)"
                />
                <ChoyStatInfo
                  :value="shortTokenId(formData?.AccessTokenId)"
                  :label="_t('Access Token')"
                  :icon="Hash"
                  :empty-value="'—'"
                  :disabled="!fieldText(formData?.AccessTokenId)"
                  data-testid="session-form-stat-token"
                  @click="openAccessTokenList(formData)"
                />
              </ChoyStatBox>
            </template>
          </ChoyFormSheetHeader>
        </div>

        <ChoySection :title="_t('Details')">
          <ChoyGrid>
            <ChoyCol>
              <ChoyVarcharField :store="store" prop="AccessTokenId" />
            </ChoyCol>
            <ChoyCol>
              <ChoyDatetimeField :store="store" prop="ExpiresAt" />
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
      </div>
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Hash, User } from 'lucide-vue-next';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Session from '@/auth/service/models/session';
import { sessionActions } from './session_actions';

import UserListView from '@/auth/web/views/UserListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { openRelatedCollection } from '@/web/web/navigation/openRelatedCollection';
import { openRelatedRecord } from '@/web/web/navigation/openRelatedRecord';
import {
  accessTokenIdFromSessionForm,
  fieldText,
  relationId,
  shortTokenId,
  userStatLabel,
} from './auth_form_identity_helpers';
import {
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneField,
  ChoySection,
  ChoySelectionField,
  ChoyStatBox,
  ChoyStatInfo,
  ChoyTextField,
  ChoyVarcharField,
} from '@/web';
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

const route = useRoute();
const router = useRouter();

const effectiveRecordId = computed(() =>
  String(props.recordId ?? route.params?.id ?? route.params?.Id ?? '').trim(),
);

function openUserRecord(formData: Record<string, unknown> | undefined): void {
  const id = relationId(formData?.UserId);
  if (!id) return;
  openRelatedRecord({ router, to: { name: 'UserDetail', params: { id } } });
}

function openAccessTokenList(formData: Record<string, unknown> | undefined): void {
  const tokenId = accessTokenIdFromSessionForm(formData);
  if (!tokenId) return;
  openRelatedCollection({
    router,
    model: 'auth.Token',
    forcedCondition: ['TokenId', '=', tokenId] as any,
  });
}
</script>
