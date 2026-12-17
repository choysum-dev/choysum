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
        <ChoySection :title="_t('Identity')">
          <div
            class="session-form-identity flex flex-col gap-4 sm:flex-row sm:items-start"
            data-testid="session-form-identity"
          >
            <div class="session-form-identity__fields order-2 min-w-0 w-full max-w-md flex-1 sm:order-1">
              <ChoyManyToOneField
                :store="store"
                prop="UserId"
                :search-view="UserListView"
                :search-view-title="_t('Select User')"
                orientation="horizontal"
                hide-help
              />
              <ChoySelectionField
                :store="store"
                prop="Status"
                orientation="horizontal"
                hide-help
              />
              <ChoyVarcharField
                :store="store"
                prop="IpAddress"
                orientation="horizontal"
                hide-help
                :show-word-limit="false"
              />
              <ChoyDatetimeField
                :store="store"
                prop="LastActivityAt"
                orientation="horizontal"
                hide-help
              />
            </div>
            <div
              v-if="effectiveRecordId"
              class="session-form-identity__stats order-1 w-full sm:order-2 sm:ms-auto sm:w-auto sm:shrink-0"
              data-testid="session-form-identity-stats"
            >
              <ChoyStatBox>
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
            </div>
          </div>
        </ChoySection>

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
  ChoyCol,
  ChoyDatetimeField,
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

function fieldText(value: unknown): string {
  return value == null ? '' : String(value).trim();
}

function relationId(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (typeof value === 'object') {
    return String((value as { Id?: unknown }).Id ?? '').trim();
  }
  return '';
}

function userStatLabel(formData: Record<string, unknown> | undefined): string {
  const raw = formData?.UserId;
  if (raw != null && typeof raw === 'object') {
    const row = raw as { Username?: unknown; DisplayName?: unknown };
    const label = fieldText(row.Username) || fieldText(row.DisplayName);
    if (label) return label;
  }
  return relationId(raw);
}

function shortTokenId(value: unknown): string {
  const id = fieldText(value);
  if (!id) return '';
  return id.length > 8 ? `${id.slice(0, 8)}…` : id;
}

function openUserRecord(formData: Record<string, unknown> | undefined): void {
  const id = relationId(formData?.UserId);
  if (!id) return;
  openRelatedRecord({ router, to: { name: 'UserDetail', params: { id } } });
}

function openAccessTokenList(formData: Record<string, unknown> | undefined): void {
  const tokenId = fieldText(formData?.AccessTokenId);
  if (!tokenId) return;
  openRelatedCollection({
    router,
    model: 'auth.Token',
    forcedCondition: ['TokenId', '=', tokenId] as any,
  });
}
</script>

<style scoped>
.session-form-identity {
  --choy-control-height: 1.5rem;
  --choy-field-stack-gap: 0.125rem;
  --choy-field-label-min: 5.5rem;
  --choy-field-label-max: 5.5rem;
  --choy-field-label-control-gap: 0.5rem;
}

.session-form-identity__fields {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
}

.session-form-identity__fields :deep([data-slot='field'].choy-field-base[data-orientation='horizontal']) {
  column-gap: var(--choy-field-label-control-gap);
  row-gap: var(--choy-field-stack-gap);
}

.session-form-identity__fields :deep(.choy-field-base__content) {
  gap: 0;
}

.session-form-identity__fields
  :deep([data-slot='field'].choy-field-base[data-orientation='horizontal'] .choy-field-base__label-row),
.session-form-identity__fields
  :deep([data-slot='field'].choy-field-base[data-orientation='horizontal'] .choy-field-base__display-wrap),
.session-form-identity__fields
  :deep([data-slot='field'].choy-field-base[data-orientation='horizontal'] .choy-field-base__edit-wrap) {
  min-height: var(--choy-control-height);
}

.session-form-identity__stats {
  display: flex;
  align-items: flex-start;
}
</style>
