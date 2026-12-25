<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="Username"
    :action-ids="{ create: userActions.create, edit: userActions.edit, copy: userActions.copy, delete: userActions.delete }"
    :can-action="canUserFormAction"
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

    <template #default="{ formData }">
    <div
      ref="sheetEl"
      data-anchor="choy.form.sheet"
      class="min-h-full"
      :data-form-id="bindFormDraft(formData)"
    >
      <p
        v-if="lockTechnicalUser && effectiveRecordId"
        class="mb-3 rounded-md border border-info/40 bg-info/10 px-3 py-2 text-sm"
        role="status"
        data-testid="user-form-technical-principal"
      >
        {{ _t('This is the technical principal. It cannot be edited, copied, deleted, or given a password.') }}
      </p>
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
                  :readonly="lockTechnicalUser"
                />
              </div>
              <div class="user-form-identity__fields min-w-0 w-full flex-1">
                <ChoyGrid gap="lg">
                  <ChoyCol :span="{ base: 12, md: 6, lg: 6 }">
                    <ChoyVarcharField
                      :store="store"
                      prop="Username"
                      :rules="requiredRules"
                      orientation="horizontal"
                      hide-help
                      :show-word-limit="false"
                      :readonly="lockTechnicalUser"
                    />
                    <ChoyVarcharField
                      :store="store"
                      prop="Phone"
                      orientation="horizontal"
                      hide-help
                      :show-word-limit="false"
                      :readonly="lockTechnicalUser"
                    />
                    <ChoyDatetimeField
                      v-if="effectiveRecordId"
                      :store="store"
                      prop="LastLogin"
                      orientation="horizontal"
                      hide-help
                      readonly
                      data-testid="user-form-last-login"
                    />
                  </ChoyCol>
                  <ChoyCol :span="{ base: 12, md: 6, lg: 6 }">
                    <ChoyVarcharField
                      :store="store"
                      prop="Email"
                      orientation="horizontal"
                      hide-help
                      :show-word-limit="false"
                      :readonly="lockTechnicalUser"
                    />
                    <ChoyBooleanField
                      :store="store"
                      prop="IsActive"
                      widget="switch"
                      orientation="horizontal"
                      hide-help
                      :readonly="lockTechnicalUser"
                    />
                  </ChoyCol>
                </ChoyGrid>
              </div>
            </div>
          </template>
          <template v-if="effectiveRecordId && canManageUserAccess" #stats>
            <ChoyStatBox data-testid="user-form-identity-stats">
              <ChoyStatInfo
                :store="store"
                prop="SessionCount"
                :label="_t('Login Sessions')"
                :icon="Monitor"
                data-testid="user-form-stat-sessions"
                @click="openSessionsList"
              />
              <ChoyStatInfo
                :store="store"
                prop="TokenCount"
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
        <ChoyTabs
          v-model="userDetailTab"
          :class="workspaceActive() ? 'user-form-tabs--workspace' : undefined"
        >
          <ChoyTab v-if="canManageUserAccess" :label="_t('Access')" value="access">
            <div class="flex flex-col gap-4">
              <ChoyGrid>
                <ChoyCol>
                  <ChoyManyToOneIdField :store="store" prop="CompanyId" :readonly="lockTechnicalUser" />
                </ChoyCol>
              </ChoyGrid>
              <div v-if="effectiveRecordId" class="flex min-h-0 flex-1 flex-col">
                <UserGrantAccessField :store="store" />
              </div>
            </div>
          </ChoyTab>

          <ChoyTab :label="_t('Preferences')" value="preferences">
            <div class="flex flex-col gap-4">
              <div class="space-y-1.5">
                <div class="text-sm font-medium text-foreground">{{ _t('Profile') }}</div>
                <ChoyGrid>
                  <ChoyCol>
                    <ChoyVarcharField :store="store" prop="FirstName" hide-help :readonly="lockTechnicalUser" />
                  </ChoyCol>
                  <ChoyCol>
                    <ChoyVarcharField :store="store" prop="LastName" hide-help :readonly="lockTechnicalUser" />
                  </ChoyCol>
                  <ChoyCol>
                    <ChoyVarcharField :store="store" prop="FullName" :readonly="lockTechnicalUser" />
                  </ChoyCol>
                </ChoyGrid>
              </div>
              <div class="space-y-1.5">
                <div class="text-sm font-medium text-foreground">{{ _t('Locale') }}</div>
                <ChoyGrid>
                  <ChoyCol>
                    <ChoyManyToOneIdField :store="store" prop="LanguageId" :readonly="lockTechnicalUser" />
                  </ChoyCol>
                  <ChoyCol>
                    <ChoySelectionField
                      :store="store"
                      prop="Timezone"
                      :placeholder="_t('Select a time zone')"
                      :select-props="{ filterable: true, allowCreate: false }"
                      :readonly="lockTechnicalUser"
                    />
                  </ChoyCol>
                </ChoyGrid>
              </div>
              <div class="space-y-1.5">
                <div class="text-sm font-medium text-foreground">{{ _t('Appearance') }}</div>
                <ChoyGrid>
                  <ChoyCol>
                    <ChoySelectionField :store="store" prop="Theme" hide-help :readonly="lockTechnicalUser" />
                  </ChoyCol>
                  <ChoyCol>
                    <ChoySelectionField :store="store" prop="Density" hide-help :readonly="lockTechnicalUser" />
                  </ChoyCol>
                </ChoyGrid>
              </div>
            </div>
          </ChoyTab>

          <ChoyFormAuditTab :store="store" data-testid="user-form-audit-tab" />
        </ChoyTabs>
        <div
          v-if="workspaceActive()"
          data-testid="user-tree-workspace-spacer"
          aria-hidden="true"
        />
      </ChoySection>

      <!-- Register count/flag companions; lists still open via stat click. -->
      <div class="sr-only" aria-hidden="true">
        <ChoyVirtualField v-if="effectiveRecordId" :store="store" prop="HasUsablePassword" />
        <ChoyVirtualField v-if="canManageUserAccess" :store="store" prop="SessionCount" />
        <ChoyVirtualField v-if="canManageUserAccess" :store="store" prop="TokenCount" />
      </div>
    </div>
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useFormTreeWorkspace } from './useFormTreeWorkspace';
import { useRoute, useRouter } from 'vue-router';
import { Hash, Monitor } from 'lucide-vue-next';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import { userActions, userSetPasswordAction } from './user_actions';
import { usePermission } from '@/auth/web/composables/usePermission';
import { useAuthStore } from '@/auth/web/stores/auth';

import type User from '@/auth/service/models/user/user';

import { openRelatedCollection } from '@/web/web/navigation/openRelatedCollection';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyAction,
  ChoyBooleanField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyImageField,
  ChoySection,
  ChoySelectionField,
  ChoyStatBox,
  ChoyStatInfo,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  ChoyVirtualField,
  ChoyManyToOneIdField,
  openDialog,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { useReactiveCollaborationCaps } from '@/web/web/platform/collaborationCaps';
import { isUserAvatarFieldVisible } from './user_avatar_visibility';
import AdminSetPasswordDialog from '../dialogs/admin-set-password/AdminSetPasswordDialog.vue';
import UserGrantAccessField from './UserGrantAccessField.vue';
import { createModelStore } from '@/web/web/stores/registry';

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
/** Form draft from ChoyFormView; password CTA reads Username / HasUsablePassword from here. */
const formDraft = ref<Record<string, unknown>>({});
/** After a successful set-password, keep Change-password until the next record load. */
const passwordFlagOverride = ref<boolean | null>(null);
const userDetailTab = ref('access');
const sheetEl = ref<HTMLElement | null>(null);
const USER_WORKSPACE_TABS = new Set(['access']);
const { workspaceActive } = useFormTreeWorkspace({
  sheetEl,
  activeTab: userDetailTab,
  workspaceTabs: USER_WORKSPACE_TABS,
  layoutClassNames: ['user-grant-access-field__layout'],
  spacerTestId: 'user-tree-workspace-spacer',
});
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

/** Keep password-chrome fields from the form draft; return Id for a template bind. */
function bindFormDraft(formData: unknown): string {
  const row = formData && typeof formData === 'object' ? (formData as Record<string, unknown>) : {};
  const next = {
    Id: row.Id,
    Username: row.Username,
    HasUsablePassword: row.HasUsablePassword,
  };
  const prev = formDraft.value;
  if (
    prev.Id !== next.Id ||
    prev.Username !== next.Username ||
    prev.HasUsablePassword !== next.HasUsablePassword
  ) {
    formDraft.value = next;
  }
  return String(next.Id ?? '').trim();
}

const createMode = computed(() => {
  const path = String(route.path || '');
  const id = effectiveRecordId.value;
  return props.viewMode === 'create' || (!props.viewMode && (path.endsWith('/new') || !id));
});

const draftMatchesRecord = computed(() => {
  const id = effectiveRecordId.value;
  if (!id || createMode.value) return false;
  const draftId = String(formDraft.value.Id ?? '').trim();
  return !draftId || draftId === id;
});

const setPasswordUsername = computed(() => {
  if (!draftMatchesRecord.value) return '';
  return String(formDraft.value.Username ?? '').trim();
});

/** Strict true/false only — unknown keeps the Set-password label. */
const hasUsablePassword = computed<boolean | null>(() => {
  if (passwordFlagOverride.value !== null) return passwordFlagOverride.value;
  if (!draftMatchesRecord.value) return null;
  const flag = formDraft.value.HasUsablePassword;
  return flag === true ? true : flag === false ? false : null;
});

watch(effectiveRecordId, () => {
  passwordFlagOverride.value = null;
  void loadTechnicalPrincipal();
});

onMounted(() => {
  void loadTechnicalPrincipal();
});

/**
 * Show Set/Change password whenever the admin can write and the record has a username.
 * Label depends on HasUsablePassword; missing/unknown flag still shows Set password.
 */
const showSetPasswordSlot = computed(
  () =>
    canWriteUser.value &&
    !!effectiveRecordId.value &&
    !!setPasswordUsername.value &&
    !lockTechnicalUser.value,
);

const technicalPrincipalId = ref('');
const technicalLookup = ref<'pending' | 'ready' | 'failed'>('pending');

async function loadTechnicalPrincipal(): Promise<void> {
  if (createMode.value) {
    technicalLookup.value = 'ready';
    technicalPrincipalId.value = '';
    return;
  }
  technicalLookup.value = 'pending';
  try {
    type TechnicalPrincipalApi = {
      ResolveTechnicalPrincipal: (req: Record<string, never>) => Promise<{ Id?: string }>;
    };
    const storeApi = store as unknown as Partial<TechnicalPrincipalApi>;
    const api: TechnicalPrincipalApi =
      typeof storeApi.ResolveTechnicalPrincipal === 'function'
        ? (storeApi as TechnicalPrincipalApi)
        : (createModelStore('auth.User') as unknown as TechnicalPrincipalApi);
    const resp = await api.ResolveTechnicalPrincipal({});
    const id = String(resp?.Id || '').trim();
    if (!id) {
      technicalLookup.value = 'failed';
      technicalPrincipalId.value = '';
      return;
    }
    technicalPrincipalId.value = id;
    technicalLookup.value = 'ready';
  } catch {
    technicalLookup.value = 'failed';
    technicalPrincipalId.value = '';
  }
}

/** Fail closed: pending or failed xml_id lookup keeps an existing user form read-only. */
const lockTechnicalUser = computed(() => {
  if (createMode.value) return false;
  if (!effectiveRecordId.value) return false;
  if (technicalLookup.value !== 'ready') return true;
  return technicalPrincipalId.value === effectiveRecordId.value;
});

function canUserFormAction(actionId: string | undefined): boolean {
  if (!canAction(actionId)) return false;
  if (!lockTechnicalUser.value) return true;
  return actionId !== userActions.edit && actionId !== userActions.copy && actionId !== userActions.delete;
}

const setPasswordButtonLabel = computed(() =>
  hasUsablePassword.value === true ? _t('Change password') : _t('Set password'),
);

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
      hasUsablePassword: hasUsablePassword.value === true,
      onSuccess: () => {
        if (effectiveRecordId.value === id) passwordFlagOverride.value = true;
      },
    },
  });
}
</script>

<style scoped>
/*
  Compact identity chrome: tighter row height than default form controls so
  Username/Email/Phone/IsActive/LastLogin sit close beside the avatar.
  ChoyCol owns the shared label track; identity keeps that track horizontal
  even when the half-column is under the form Col stack break.
*/
.user-form-identity {
  --choy-control-height: 1.5rem;
  --choy-field-stack-gap: 0.125rem;
  --choy-field-group-gap: 0.125rem;
  --choy-field-label-control-gap: 0.5rem;
}

.user-form-identity
  :deep(
    .choy-col[data-label-gutter='true']
      > .choy-col__stack:has(> [data-slot='field'])
  ) {
  grid-template-columns:
    minmax(var(--choy-field-label-min), max-content)
    minmax(0, 1fr);
  column-gap: var(--choy-field-label-control-gap);
  row-gap: var(--choy-field-group-gap);
}

.user-form-tabs--workspace.choy-tabs[data-variant='line'] :deep([data-slot='tabs-list'].choy-tabs__list--line) {
  position: sticky;
  top: 0;
  z-index: 3;
  background-color: var(--color-card);
}
</style>
