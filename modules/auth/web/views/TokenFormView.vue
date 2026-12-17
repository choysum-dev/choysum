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
    @load-success="onFormLoadSuccess"
    @change="onFormChange"
  >
    <template #default="{ formData }">
      <div data-anchor="choy.form.sheet" class="min-h-full">
        <ChoySection :title="_t('Identity')">
          <div
            class="token-form-identity flex flex-col gap-4 sm:flex-row sm:items-start"
            data-testid="token-form-identity"
          >
            <div class="token-form-identity__fields order-2 min-w-0 w-full max-w-md flex-1 sm:order-1">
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
                prop="TokenType"
                orientation="horizontal"
                hide-help
              />
              <ChoyBooleanField
                :store="store"
                prop="Revoked"
                widget="switch"
                orientation="horizontal"
                hide-help
              />
              <ChoyDatetimeField
                :store="store"
                prop="ExpiresAt"
                orientation="horizontal"
                hide-help
              />
            </div>
            <div
              v-if="effectiveRecordId"
              class="token-form-identity__stats order-1 w-full sm:order-2 sm:ms-auto sm:w-auto sm:shrink-0"
              data-testid="token-form-identity-stats"
            >
              <ChoyStatBox>
                <ChoyStatInfo
                  :value="userStatLabel(formData)"
                  :label="_t('User')"
                  :icon="User"
                  :empty-value="'—'"
                  :disabled="!relationId(formData?.UserId)"
                  data-testid="token-form-stat-user"
                  @click="openUserRecord(formData)"
                />
                <ChoyStatInfo
                  :value="sessionCount"
                  :label="_t('Sessions')"
                  :icon="Monitor"
                  :empty-value="'—'"
                  :disabled="!fieldText(formData?.TokenId)"
                  data-testid="token-form-stat-sessions"
                  @click="openSessionsList(formData)"
                />
              </ChoyStatBox>
            </div>
          </div>
        </ChoySection>

        <ChoySection :title="_t('Details')">
          <ChoyGrid>
            <ChoyCol>
              <ChoyVarcharField :store="store" prop="TokenId" />
            </ChoyCol>
            <ChoyCol :span="12">
              <ChoyVarcharField :store="store" prop="RevocationReason" />
            </ChoyCol>
          </ChoyGrid>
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
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Monitor, User } from 'lucide-vue-next';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import { tokenFormActionIds } from './token_actions';

import type Token from '@/auth/service/models/token';

import UserListView from '@/auth/web/views/UserListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { openRelatedCollection } from '@/web/web/navigation/openRelatedCollection';
import { openRelatedRecord } from '@/web/web/navigation/openRelatedRecord';
import { createModelStore } from '@/web/web/stores/registry';
import {
  fieldText,
  relationId,
  tokenJtiFromForm,
  userStatLabel,
} from './auth_form_identity_helpers';
import { accessTokenSessionCountCondition } from './token_form_stats';
import {
  refreshTokenSessionCount,
  resetTokenSessionCountDisplay,
} from './token_session_count_refresh';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneField,
  ChoySection,
  ChoySelectionField,
  ChoyStatBox,
  ChoyStatInfo,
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
const route = useRoute();
const router = useRouter();

const effectiveRecordId = computed(() =>
  String(props.recordId ?? route.params?.id ?? route.params?.Id ?? '').trim(),
);

const sessionCount = ref<number | string>('');
/** JTI the displayed session count last resolved for (avoids blanking on same-token refresh). */
const sessionCountForTokenId = ref('');
let sessionCountSeq = 0;

const sessionCountSeqTracker = {
  bump: () => ++sessionCountSeq,
  isLatest: (seq: number) => seq === sessionCountSeq,
};

function clearSessionCountForRecordSwitch(): void {
  sessionCountSeqTracker.bump();
  resetTokenSessionCountDisplay({ sessionCount, sessionCountForTokenId });
}

watch(effectiveRecordId, clearSessionCountForRecordSwitch);

async function refreshSessionCount(tokenId: string): Promise<void> {
  await refreshTokenSessionCount(
    tokenId,
    { sessionCount, sessionCountForTokenId },
    sessionCountSeqTracker,
    async id => {
      const sessionStore = createModelStore('auth.Session');
      return Number(
        await (sessionStore as any).Count(accessTokenSessionCountCondition(id) as any),
      );
    },
  );
}

function onFormLoadSuccess(payload: { record: Record<string, unknown> | null }): void {
  void refreshSessionCount(fieldText(payload?.record?.TokenId)).catch(() => undefined);
}

function onFormChange(payload: { formData: Record<string, unknown> }): void {
  void refreshSessionCount(fieldText(payload?.formData?.TokenId)).catch(() => undefined);
}

function openUserRecord(formData: Record<string, unknown> | undefined): void {
  const id = relationId(formData?.UserId);
  if (!id) return;
  openRelatedRecord({ router, to: { name: 'UserDetail', params: { id } } });
}

function openSessionsList(formData: Record<string, unknown> | undefined): void {
  const tokenId = tokenJtiFromForm(formData);
  if (!tokenId) return;
  openRelatedCollection({
    router,
    model: 'auth.Session',
    forcedCondition: ['AccessTokenId', '=', tokenId] as any,
  });
}
</script>

<style scoped>
.token-form-identity {
  --choy-control-height: 1.5rem;
  --choy-field-stack-gap: 0.125rem;
  --choy-field-label-min: 5.5rem;
  --choy-field-label-max: 5.5rem;
  --choy-field-label-control-gap: 0.5rem;
}

.token-form-identity__fields {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
}

.token-form-identity__fields :deep([data-slot='field'].choy-field-base[data-orientation='horizontal']) {
  column-gap: var(--choy-field-label-control-gap);
  row-gap: var(--choy-field-stack-gap);
}

.token-form-identity__fields :deep(.choy-field-base__content) {
  gap: 0;
}

.token-form-identity__fields
  :deep([data-slot='field'].choy-field-base[data-orientation='horizontal'] .choy-field-base__label-row),
.token-form-identity__fields
  :deep([data-slot='field'].choy-field-base[data-orientation='horizontal'] .choy-field-base__display-wrap),
.token-form-identity__fields
  :deep([data-slot='field'].choy-field-base[data-orientation='horizontal'] .choy-field-base__edit-wrap) {
  min-height: var(--choy-control-height);
}

.token-form-identity__stats {
  display: flex;
  align-items: flex-start;
}
</style>
