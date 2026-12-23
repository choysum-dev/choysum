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
    <!-- Always mount when admin can set password on an existing user (Set vs Change label). -->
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
        {{ setPasswordButtonLabel }}
      </ChoyAction>
    </template>

    <div data-anchor="choy.form.sheet" class="min-h-full">
      <!-- Sheet chrome (outside ChoySection): Header owns row; compact identity in #title. -->
      <div class="user-form-identity" data-testid="user-form-identity">
        <ChoyFormSheetHeader :emphasize-title="false">
          <template #title>
            <div class="user-form-identity__main flex flex-col gap-4 sm:flex-row sm:items-start">
              <div
                v-if="isUserAvatarFieldVisible(collaborationCaps)"
                class="user-form-identity__avatar w-[112px] shrink-0"
                data-testid="user-form-avatar"
              >
                <ChoyImageField
                  :store="store"
                  prop="Avatar"
                  :width="112"
                  :height="112"
                  fit="cover"
                  radius="xl"
                  empty-glyph="user"
                  :drag="false"
                  hide-label
                  hide-help
                />
              </div>
              <div class="user-form-identity__fields min-w-0 w-full max-w-md flex-1">
                <ChoyVarcharField
                  :store="store"
                  prop="Username"
                  :rules="requiredRules"
                  orientation="horizontal"
                  hide-help
                  :show-word-limit="false"
                />
                <ChoyVarcharField
                  :store="store"
                  prop="Email"
                  orientation="horizontal"
                  hide-help
                  :show-word-limit="false"
                />
                <ChoyVarcharField
                  :store="store"
                  prop="Phone"
                  orientation="horizontal"
                  hide-help
                  :show-word-limit="false"
                />
                <ChoyBooleanField
                  :store="store"
                  prop="IsActive"
                  widget="switch"
                  orientation="horizontal"
                  hide-help
                />
              </div>
            </div>
          </template>
          <template v-if="effectiveRecordId && canManageUserAccess" #stats>
            <ChoyStatBox data-testid="user-form-identity-stats">
              <ChoyStatInfo
                :store="store"
                prop="Sessions"
                :label="_t('Login Sessions')"
                :icon="Monitor"
                data-testid="user-form-stat-sessions"
                @click="openSessionsList"
              />
              <ChoyStatInfo
                :store="store"
                prop="Tokens"
                :label="_t('Access Tokens')"
                :icon="Hash"
                data-testid="user-form-stat-tokens"
                @click="openTokensList"
              />
            </ChoyStatBox>
          </template>
        </ChoyFormSheetHeader>
      </div>

      <ChoySection>
        <ChoyTabs v-model="userDetailTab">
          <ChoyTab v-if="canManageUserAccess" :label="_t('Access')" value="access">
            <div class="flex flex-col gap-4">
              <div class="space-y-1.5">
                <div class="text-sm font-medium text-foreground">{{ _t('Companies') }}</div>
                <ChoyGrid>
                  <ChoyCol>
                    <ChoyManyToOneIdField :store="store" prop="CompanyId" />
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
                </ChoyGrid>
              </div>
              <div class="space-y-1.5">
                <div class="text-sm font-medium text-foreground">{{ _t('Roles') }}</div>
                <ChoyManyToManyField
                  :store="store"
                  prop="Roles"
                  hide-label
                  :search-list="RoleListView"
                  :search-view-title="_t('Select Role')"
                >
                  <ChoyVarcharField :store="store" prop="Roles.DisplayName" />
                  <ChoyVarcharField :store="store" prop="Roles.Code" />
                </ChoyManyToManyField>
              </div>
              <ChoyGrid>
                <ChoyCol>
                  <ChoyDatetimeField :store="store" prop="LastLogin" readonly />
                </ChoyCol>
              </ChoyGrid>
            </div>
          </ChoyTab>

          <ChoyTab :label="_t('Preferences')" value="preferences">
            <div class="flex flex-col gap-4">
              <div class="space-y-1.5">
                <div class="text-sm font-medium text-foreground">{{ _t('Profile') }}</div>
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
                </ChoyGrid>
              </div>
              <div class="space-y-1.5">
                <div class="text-sm font-medium text-foreground">{{ _t('Locale') }}</div>
                <ChoyGrid>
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
                </ChoyGrid>
              </div>
              <div class="space-y-1.5">
                <div class="text-sm font-medium text-foreground">{{ _t('Appearance') }}</div>
                <ChoyGrid>
                  <ChoyCol>
                    <ChoySelectionField :store="store" prop="Theme" />
                  </ChoyCol>
                  <ChoyCol>
                    <ChoySelectionField :store="store" prop="Density" />
                  </ChoyCol>
                </ChoyGrid>
              </div>
            </div>
          </ChoyTab>

          <ChoyFormAuditTab :store="store" data-testid="user-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>

      <!-- Register O2M for Identity stats (length); no inline tables — lists open via stat click. -->
      <div v-if="canManageUserAccess" class="sr-only" aria-hidden="true">
        <ChoyVirtualField :store="store" prop="Sessions" />
        <ChoyVirtualField :store="store" prop="Tokens" />
      </div>
    </div>

    <template #footer>
      <ChoyComments :store="store" prop="Comments" />
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, defineComponent, h, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Hash, Monitor } from 'lucide-vue-next';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import { userActions, userSetPasswordAction } from './user_actions';
import { usePermission } from '@/auth/web/composables/usePermission';
import { useAuthStore } from '@/auth/web/stores/auth';

import type User from '@/auth/service/models/user/user';
import type Company from '@/base/service/models/company';

import type { TagClickPayload as RefTagClickPayload } from '@/web/web/components/field/manyToManyTagsTypes';
import { openRelatedRecord } from '@/web/web/navigation/openRelatedRecord';
import { openRelatedCollection } from '@/web/web/navigation/openRelatedCollection';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyAction,
  ChoyBooleanField,
  ChoyComments,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyImageField,
  ChoyManyToManyField,
  ChoySection,
  ChoySelectionField,
  ChoyStatBox,
  ChoyStatInfo,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  ChoyVirtualField,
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
const { canAction, canRoute } = usePermission();
const authStore = useAuthStore();
const canWriteUser = computed(() => canAction(userSetPasswordAction));
/** Role/session/token chrome stays admin-only; keep it visible until a grant snapshot exists. */
const canManageUserAccess = computed(() => {
  const permissionState = authStore.permissionState as
    | { byCompany?: Record<string, { ui?: { routes?: unknown; menus?: unknown; actions?: unknown } }> }
    | null
    | undefined;
  if (!permissionState) return true;
  const byCompany = permissionState.byCompany;
  const hasGrantSnapshot = !!byCompany && Object.values(byCompany).some((pack) => {
    const ui = pack?.ui;
    if (!ui) return false;
    return [ui.routes, ui.menus, ui.actions].some((bucket) => Array.isArray(bucket) && bucket.length > 0);
  });
  if (!hasGrantSnapshot) return true;
  return canRoute('auth.route.role_list');
});
/** Local mirror of HasUsablePassword for Set vs Change password label. */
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
const userDetailTab = ref('access');
watch(
  canManageUserAccess,
  (allowed) => {
    if (!allowed && userDetailTab.value === 'access') userDetailTab.value = 'preferences';
  },
  { immediate: true },
);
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

/**
 * Show Set/Change password whenever the admin can write and the record has a username.
 * Label depends on HasUsablePassword; missing/unknown flag still shows Set password.
 */
const showSetPasswordSlot = computed(
  () => canWriteUser.value && !!effectiveRecordId.value && !!setPasswordUsername.value,
);

const setPasswordButtonLabel = computed(() =>
  hasUsablePassword.value === true ? _t('Change password') : _t('Set password'),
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
  // Drop previous record's flag/username before Browse so the CTA stays hidden mid-switch.
  hasUsablePassword.value = null;
  setPasswordUsername.value = '';
  try {
    const row = (await (store as any).Browse(id, ['Id', 'Username', 'HasUsablePassword'])) as
      | Partial<User>
      | null
      | undefined;
    if (requestSeq !== passwordLookupSeq) return;
    const flag = (row as { HasUsablePassword?: boolean } | null)?.HasUsablePassword;
    // Strict true/false only — unknown keeps Set-password label.
    hasUsablePassword.value = flag === true ? true : flag === false ? false : null;
    setPasswordUsername.value = String((row as { Username?: string } | null)?.Username ?? '').trim();
  } catch {
    if (requestSeq !== passwordLookupSeq) return;
    // Fail closed for CTA: without a trusted username, hide the button.
    hasUsablePassword.value = null;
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

/** Stat → Session list forced to this user (Odoo-style related collection). */
function openSessionsList() {
  const userId = effectiveRecordId.value;
  if (!userId) return;
  openRelatedCollection({
    router,
    model: 'auth.Session',
    forcedCondition: ['UserId', '=', userId] as any,
  });
}

/** Stat → Token list forced to this user (Odoo-style related collection). */
function openTokensList() {
  const userId = effectiveRecordId.value;
  if (!userId) return;
  openRelatedCollection({
    router,
    model: 'auth.Token',
    forcedCondition: ['UserId', '=', userId] as any,
  });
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

<style scoped>
/*
  Compact identity chrome (Odoo-like): tighter row height than default form
  controls so Username/Email/Phone/IsActive sit close beside the avatar.
*/
.user-form-identity {
  --choy-control-height: 1.5rem;
  --choy-field-stack-gap: 0.125rem;
  --choy-field-label-min: 4rem;
  --choy-field-label-max: 4rem;
  --choy-field-label-control-gap: 0.5rem;
}

.user-form-identity__fields {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
}

.user-form-identity__fields :deep([data-slot='field'].choy-field-base[data-orientation='horizontal']) {
  column-gap: var(--choy-field-label-control-gap);
  row-gap: var(--choy-field-stack-gap);
}

.user-form-identity__fields :deep(.choy-field-base__content) {
  gap: 0;
}

.user-form-identity__fields
  :deep([data-slot='field'].choy-field-base[data-orientation='horizontal'] .choy-field-base__label-row),
.user-form-identity__fields
  :deep([data-slot='field'].choy-field-base[data-orientation='horizontal'] .choy-field-base__display-wrap),
.user-form-identity__fields
  :deep([data-slot='field'].choy-field-base[data-orientation='horizontal'] .choy-field-base__edit-wrap) {
  min-height: var(--choy-control-height);
}
</style>
