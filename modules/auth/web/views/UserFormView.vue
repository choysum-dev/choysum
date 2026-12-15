<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="Username"
    :action-ids="{ create: userActions.create, edit: userActions.edit, copy: userActions.copy, delete: userActions.delete }"
    v-on="$attrs"
  >
    <!-- Only mount the statusbar slot when the CTA is needed (avoids empty min-height strip). -->
    <template
      v-if="showSetPasswordSlot"
      #statusbar-buttons="{ formData, recordId: slotRecordId, loading }"
    >
      <ChoyAction
        v-if="!loading"
        data-testid="user-form-set-password"
        :action-id="userSetPasswordAction"
        :can-action="canAction"
        @execute="openSetPasswordDialog(formData, slotRecordId)"
      >
        {{ _t('Set password') }}
      </ChoyAction>
    </template>

    <div data-anchor="choy.form.sheet" class="min-h-full">
      <ChoySection :title="_t('Account')">
        <ChoyGrid>
          <ChoyCol v-if="isUserAvatarFieldVisible(collaborationCaps)" data-testid="user-form-avatar">
            <ChoyImageField :store="store" prop="Avatar" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="Username" :rules="requiredRules" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="Email" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="Phone" />
          </ChoyCol>
          <ChoyCol>
            <ChoyBooleanField :store="store" prop="IsActive" widget="switch" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>

      <ChoySection :title="_t('Profile')">
        <ChoyGrid>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="FirstName" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="LastName" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="FullName" />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="LanguageId" />
          </ChoyCol>
          <ChoyCol>
            <ChoySelectionField
              :store="store"
              prop="Timezone"
              :placeholder="_t('Select a time zone')"
              :select-props="{ filterable: true, allowCreate: false }"
            />
          </ChoyCol>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="Theme" />
          </ChoyCol>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="Density" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>

      <ChoySection :title="_t('Companies')">
        <ChoyGrid>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="CompanyId" />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="ActiveCompanyId" />
          </ChoyCol>
          <ChoyCol :span="12">
            <ChoyManyToManyIdsTagsField
              :store="store"
              prop="CompanyIds"
              :label="_t('Additional Companies')"
              :search-list="CompanyListView"
              :search-view-title="_t('Select Company')"
              :tag-label-field="['Name', 'DisplayName', 'Code', 'Id']"
              @tag-click="onCompanyTagClick as any"
            />
          </ChoyCol>
          <ChoyCol :span="12">
            <ChoyManyToManyIdsTagsField
              :store="store"
              prop="EnabledCompanyIds"
              :label="_t('Enabled Companies')"
              :search-list="CompanyListView"
              :search-view-title="_t('Select Company')"
              :tag-label-field="['Name', 'DisplayName', 'Code', 'Id']"
              @tag-click="onCompanyTagClick as any"
            />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>

      <ChoySection :title="_t('System')">
        <ChoyGrid>
          <ChoyCol>
            <ChoyDatetimeField :store="store" prop="LastLogin" />
          </ChoyCol>
          <ChoyCol>
            <ChoyDatetimeField :store="store" prop="CreatedAt" />
          </ChoyCol>
          <ChoyCol>
            <ChoyDatetimeField :store="store" prop="UpdatedAt" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>

      <ChoySection :title="_t('Related')">
        <ChoyTabs v-model="userDetailTab">
          <ChoyTab :label="_t('Roles')" value="roles">
            <ChoyManyToManyField :store="store" prop="Roles" label="" :search-list="RoleListView" :search-view-title="_t('Select Role')">
              <ChoyVarcharField :store="store" prop="Roles.Name" />
              <ChoyVarcharField :store="store" prop="Roles.Code" />
              <ChoyDatetimeField :store="store" prop="Roles.CreatedAt" />
            </ChoyManyToManyField>
          </ChoyTab>

          <ChoyTab :label="_t('Login Sessions')" value="sessions">
            <ChoyOneToManyField :store="store" prop="Sessions" label="">
              <ChoyVarcharField :store="store" prop="Sessions.Id" />
              <ChoySelectionField :store="store" prop="Sessions.Status" />
              <ChoyDatetimeField :store="store" prop="Sessions.LastActivityAt" />
              <ChoyDatetimeField :store="store" prop="Sessions.CreatedAt" />
            </ChoyOneToManyField>
          </ChoyTab>

          <ChoyTab :label="_t('Access Tokens')" value="tokens">
            <ChoyOneToManyField :store="store" prop="Tokens" label="">
              <ChoyVarcharField :store="store" prop="Tokens.Id" />
              <ChoySelectionField :store="store" prop="Tokens.TokenType" />
              <ChoyDatetimeField :store="store" prop="Tokens.CreatedAt" />
            </ChoyOneToManyField>
          </ChoyTab>
        </ChoyTabs>
      </ChoySection>
    </div>

    <template v-if="props.recordId" #footer>
      <ChoyComments
        :key="props.recordId"
        bind-store
        model="auth.User"
        :res-id="props.recordId"
      />
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, defineComponent, h, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import { userActions, userSetPasswordAction } from './user_actions';
import { usePermission } from '@/auth/web/composables/usePermission';

import type User from '@/auth/service/models/user/user';
import type Company from '@/base/service/models/company';

import type { TagClickPayload as RefTagClickPayload } from '@/web/web/components/field/manyToManyTagsTypes';
import { openRelatedRecord } from '@/web/web/navigation/openRelatedRecord';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyAction,
  ChoyBooleanField,
  ChoyComments,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormView,
  ChoyGrid,
  ChoyImageField,
  ChoyManyToManyField,
  ChoyOneToManyField,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  ChoyManyToOneIdField,
  ChoyManyToManyIdsTagsField,
  openDialog,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { useReactiveCollaborationCaps } from '@/web/web/platform/collaborationCaps';
import { isUserAvatarFieldVisible } from './user_avatar_visibility';
import AdminSetPasswordDialog from '../dialogs/admin-set-password/AdminSetPasswordDialog.vue';

defineOptions({ name: 'UserFormView', inheritAttrs: true });
const { _t } = createTranslate('auth', { scope: 'web/views/UserFormView' });
const collaborationCaps = useReactiveCollaborationCaps();
const { canAction } = usePermission();
const canWriteUser = computed(() => canAction(userSetPasswordAction));
/** Local mirror of HasUsablePassword so we can omit #statusbar-buttons when true. */
const hasUsablePassword = ref<boolean | null>(null);
const setPasswordUsername = ref('');
let passwordLookupSeq = 0;
const pickerLoadError = defineComponent({
  name: 'PickerLoadError',
  setup() {
    return () => h('p', { role: 'alert' }, _t('Unable to load picker. Close and reopen to retry.'));
  },
});
function loadPickerView(loader: () => Promise<unknown>) {
  return defineAsyncComponent({
    loader: loader as () => Promise<Record<string, unknown>>,
    errorComponent: pickerLoadError,
    onError(_error, retry, fail, attempts) {
      if (attempts <= 2) {
        retry();
        return;
      }
      fail();
    },
  });
}
const RoleListView = loadPickerView(() => import('@/auth/web/views/RoleListView.vue'));
const CompanyListView = loadPickerView(() => import('@/base/web/views/CompanyListView.vue'));
const userDetailTab = ref('roles');
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);

const props = defineProps<{
    store?: ModelStore<User>;
    recordId?: string;
    viewMode?: ViewMode;
}>();

const store = resolvePageStore(props.store, 'UserFormView');
const { recordId, viewMode } = props;

const route = useRoute();
const router = useRouter();

/** Page hosts often omit recordId props; align with ChoyFormView chrome (props ?? route). */
const effectiveRecordId = computed(() =>
  String(props.recordId ?? route.params?.id ?? route.params?.Id ?? '').trim(),
);

const showSetPasswordSlot = computed(
  () =>
    canWriteUser.value &&
    hasUsablePassword.value === false &&
    !!effectiveRecordId.value &&
    !!setPasswordUsername.value,
);

async function refreshPasswordProvisionFlag(): Promise<void> {
  const requestSeq = ++passwordLookupSeq;
  const id = effectiveRecordId.value;
  const path = String(route.path || '');
  const createMode =
    props.viewMode === 'create' || (!props.viewMode && (path.endsWith('/new') || !id));
  if (!id || createMode) {
    hasUsablePassword.value = null;
    setPasswordUsername.value = '';
    return;
  }
  try {
    const row = (await (store as any).Browse(id, ['Id', 'Username', 'HasUsablePassword'])) as
      | Partial<User>
      | null
      | undefined;
    if (requestSeq !== passwordLookupSeq) return;
    const flag = (row as { HasUsablePassword?: boolean } | null)?.HasUsablePassword;
    // Strict true/false only — missing field must not open the Set-password CTA.
    hasUsablePassword.value = flag === true ? true : flag === false ? false : null;
    setPasswordUsername.value = String((row as { Username?: string } | null)?.Username ?? '').trim();
  } catch {
    if (requestSeq !== passwordLookupSeq) return;
    hasUsablePassword.value = true;
    setPasswordUsername.value = '';
  }
}

watch(
  () => [effectiveRecordId.value, props.viewMode, route.path] as const,
  () => {
    void refreshPasswordProvisionFlag();
  },
  { immediate: true },
);

/**
 * Open a company record from the accessible-company tag list.
 */
function onCompanyTagClick(payload: RefTagClickPayload<Company>) {
  const id = String(payload?.id || '').trim();
  if (!id) return;
  openRelatedRecord({ router, to: { name: 'CompanyDetail', params: { id } } });
}

function openSetPasswordDialog(
  formData: Record<string, unknown> | undefined,
  slotRecordId: string | undefined,
): void {
  const id = String(slotRecordId || effectiveRecordId.value).trim();
  const username = String(formData?.Username ?? setPasswordUsername.value).trim();
  if (!id || !username) return;
  openDialog({
    component: AdminSetPasswordDialog,
    props: {
      recordId: id,
      username,
      onSuccess: () => {
        if (effectiveRecordId.value === id) hasUsablePassword.value = true;
      },
    },
  });
}
</script>
