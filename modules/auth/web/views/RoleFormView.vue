<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    ref="formViewRef"
    v-bind="{ store, recordId, viewMode }"
    title-prop="DisplayName"
    :action-ids="{ create: roleActions.create, edit: roleActions.edit, copy: roleActions.copy, delete: roleActions.delete }"
    :can-action="canRoleFormAction"
    :submit-handler="onRoleSubmit"
    v-on="$attrs"
    @mode-change="onFormModeChange"
  >
    <!-- Low-frequency activate/deactivate → title overflow, after Delete. -->
    <template #title-menu="{ formData, recordId: slotRecordId, loading }">
      <ChoyAction
        v-if="!loading && showActivateFor(formData, slotRecordId)"
        data-testid="role-activate"
        :action-id="roleActivateAction"
        :can-action="canAction"
        :busy="activeBusy"
        :aria-busy="activeBusy || undefined"
        @execute="() => void onActivate(slotRecordId)"
      >
        <CircleCheck class="size-4" aria-hidden="true" />
        {{ _t('Activate') }}
      </ChoyAction>
      <ChoyAction
        v-else-if="!loading && showDeactivateFor(formData, slotRecordId)"
        data-testid="role-deactivate"
        :action-id="roleDeactivateAction"
        :can-action="canAction"
        :busy="activeBusy"
        :aria-busy="activeBusy || undefined"
        :confirm="{
          title: _t('Deactivate role'),
          message: _t('The role stays on file but no longer grants permissions and cannot be assigned.'),
          confirmText: _t('Deactivate'),
          cancelText: _t('Cancel'),
          destructive: true,
        }"
        @execute="() => void onDeactivate(slotRecordId)"
      >
        <CircleOff class="size-4" aria-hidden="true" />
        {{ _t('Deactivate') }}
      </ChoyAction>
    </template>

    <template #default="{ formData }">
      <div
        ref="sheetEl"
        data-anchor="choy.form.sheet"
        class="min-h-full"
        :data-form-id="bindFormDraft(formData)"
      >
        <!-- Register IsActive so Form Browse still selects it for the badge and overflow actions. -->
        <div class="sr-only" aria-hidden="true">
          <ChoyVirtualField :store="store" prop="IsActive" />
        </div>
        <!-- Sheet chrome (outside ChoySection); action-bar title stays DisplayName. -->
        <div data-testid="role-form-identity">
          <ChoyFormSheetHeader>
            <template #title>
              <div class="flex min-w-0 flex-wrap items-center gap-2">
                <ChoyVarcharField
                  :store="store"
                  prop="Name"
                  :rules="requiredRules"
                  hide-label
                  hide-help
                  :show-word-limit="false"
                  fit-width
                  :readonly="lockSystemRole"
                  :badge="showBuiltInBadge ? _t('Built-in') : undefined"
                />
                <ChoyBadge
                  class="shrink-0"
                  :variant="badgeIsActive(formData) ? 'secondary' : 'outline'"
                  data-testid="role-form-active-badge"
                >
                  {{ badgeIsActive(formData) ? _t('Active') : _t('Inactive') }}
                </ChoyBadge>
              </div>
            </template>
          </ChoyFormSheetHeader>
        </div>
        <ChoySection>
          <ChoyGrid>
            <ChoyCol :span="4">
              <ChoyVarcharField
                :store="store"
                prop="Code"
                :rules="requiredRules"
                :readonly="lockSystemRole"
                :help="lockSystemRole ? systemRoleHelp : undefined"
              />
            </ChoyCol>
            <ChoyCol :span="8">
              <ChoyVarcharField :store="store" prop="Description" />
            </ChoyCol>
          </ChoyGrid>
        </ChoySection>

        <ChoySection>
          <ChoyTabs
            v-model="activeTab"
            :class="workspaceActive() ? 'role-form-tabs--workspace' : undefined"
          >
            <ChoyTab :label="_t('Users')" value="users">
              <RoleGrantUsersField
                v-if="existingRecordId"
                :store="store"
              />
            </ChoyTab>
            <ChoyTab :label="_t('Inherited Roles')" value="inherited_roles">
              <p class="mb-3 text-sm text-foreground/70">
                {{ _t('Permissions from inherited roles are merged into this role.') }}
              </p>
              <ChoyManyToManyField
                :store="store"
                prop="InheritedRoles"
                hide-label
                :search-list="RoleListView"
                :search-view-title="_t('Select Role')"
              >
                <ChoyVarcharField :store="store" prop="InheritedRoles.Name" />
                <ChoyVarcharField :store="store" prop="InheritedRoles.Code" />
              </ChoyManyToManyField>
            </ChoyTab>
            <ChoyTab :label="_t('UI Permissions')" value="ui_permissions" :force-mount="uiAccessPaneMounted">
              <div
                v-if="uiAccessBannerKind(formData) === 'empty_with_bypass'"
                class="mb-3 rounded-md border border-info/40 bg-info/10 px-3 py-2 text-sm"
                role="status"
                data-testid="role-form-ui-access-bypass-banner"
              >
                <p class="font-medium text-foreground">
                  {{ _t('No UI resource grants; Service permissions may still apply') }}
                </p>
                <p class="mt-1 text-foreground/80">
                  {{
                    _t(
                      'This role has no UI resource grants, but record, field, or method rules are present and can still grant access. Open Service Permissions to review, or select a menu here to turn on UI access switches.'
                    )
                  }}
                </p>
                <button
                  type="button"
                  class="mt-2 inline-flex items-center rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted"
                  data-testid="role-form-ui-access-open-data-rules"
                  @click="openDataRulesTab"
                >
                  {{ _t('Open Service Permissions') }}
                </button>
              </div>
              <div
                v-else-if="uiAccessBannerKind(formData) === 'empty_with_ui_grants'"
                class="mb-3 rounded-md border border-info/40 bg-info/10 px-3 py-2 text-sm"
                role="status"
                data-testid="role-form-ui-access-ui-grants-banner"
              >
                <p class="font-medium text-foreground">
                  {{ _t('No menus checked; UI resource grants may still apply') }}
                </p>
                <p class="mt-1 text-foreground/80">
                  {{
                    _t(
                      'This role has UI resource grants editable on this tree. Select a menu to review switches, or open Access Rules → UI Resources for the cross-role ledger.'
                    )
                  }}
                </p>
                <button
                  type="button"
                  class="mt-2 inline-flex items-center rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted"
                  data-testid="role-form-ui-access-open-ui-grants"
                  @click="openUiResourceGrants"
                >
                  {{ _t('Open UI resource grants') }}
                </button>
              </div>
              <div
                v-else-if="uiAccessBannerKind(formData) === 'empty_with_bypass_and_ui_grants'"
                class="mb-3 rounded-md border border-info/40 bg-info/10 px-3 py-2 text-sm"
                role="status"
                data-testid="role-form-ui-access-bypass-ui-grants-banner"
              >
                <p class="font-medium text-foreground">
                  {{ _t('No menus checked; Service permissions or UI resource grants may still apply') }}
                </p>
                <p class="mt-1 text-foreground/80">
                  {{
                    _t(
                      'This role has service permissions or UI resource grants. Review those grants, or select a menu here to turn on UI access switches.'
                    )
                  }}
                </p>
                <div class="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    class="inline-flex items-center rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted"
                    data-testid="role-form-ui-access-open-data-rules"
                    @click="openDataRulesTab"
                  >
                    {{ _t('Open Service Permissions') }}
                  </button>
                  <button
                    type="button"
                    class="inline-flex items-center rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted"
                    data-testid="role-form-ui-access-open-ui-grants"
                    @click="openUiResourceGrants"
                  >
                    {{ _t('Open UI resource grants') }}
                  </button>
                </div>
              </div>
              <div
                v-else-if="uiAccessBannerKind(formData) === 'empty'"
                class="mb-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm"
                role="status"
                data-testid="role-form-ui-access-empty-banner"
              >
                <p class="font-medium text-foreground">
                  {{ _t('No UI resource grants in this tree') }}
                </p>
                <p class="mt-1 text-foreground/80">
                  {{
                    _t(
                      'Select Global, an application, or a menu and turn on the switches this role should see. Until a grant exists, the UI tree does not grant menu or action visibility.'
                    )
                  }}
                </p>
              </div>
              <template v-if="uiAccessPaneMounted">
                <RoleUiAccessField :store="store" />
                <p
                  class="mt-2 text-sm leading-relaxed text-foreground/70"
                  data-testid="role-ui-access-hint"
                >
                  {{
                    _t(
                      'Explicit deny stays on Access Rules → UI Resources.',
                    )
                  }}
                </p>
              </template>
            </ChoyTab>
            <ChoyTab :label="_t('Service Permissions')" value="advanced" :force-mount="dataRulesPaneMounted">
              <template v-if="dataRulesPaneMounted">
                <RoleDataRulesField :store="store" />
                <p
                  class="mt-2 text-sm leading-relaxed text-foreground/70"
                  data-testid="role-data-rules-deny-hint"
                >
                  {{ _t('Record, field, and method grants are deny-by-default.') }}
                </p>
              </template>
            </ChoyTab>
            <ChoyFormAuditTab :store="store" data-testid="role-form-audit-tab" />
          </ChoyTabs>
          <div
            v-if="workspaceActive()"
            data-testid="role-tree-workspace-spacer"
            aria-hidden="true"
          />
        </ChoySection>
      </div>
    </template>
  </ChoyFormView>
  <ChoyDialog :open="wizardOpen" @update:open="onWizardOpenChange">
    <ChoyDialogContent class="max-w-lg" data-testid="role-authz-save-wizard">
      <ChoyDialogHeader>
        <ChoyDialogTitle>{{ _t('Permissions are incomplete') }}</ChoyDialogTitle>
      </ChoyDialogHeader>
      <div class="space-y-3 text-sm leading-relaxed">
        <p class="text-foreground/80">
          {{ _t('Checked features still depend on the items below.') }}
        </p>
        <div v-for="group in missingUiGroups" :key="group.type || 'other'">
          <p class="font-medium">{{ missingUiGroupTitle(group.type) }}</p>
          <ul class="mt-1 list-disc ps-5">
            <li v-for="item in group.items" :key="item.resourceId">{{ item.name }}</li>
          </ul>
        </div>
        <div v-if="wizardAnalysis?.missingMethods.length">
          <p class="font-medium">{{ _t('Missing methods') }}</p>
          <ul class="mt-1 list-disc ps-5">
            <li v-for="item in wizardAnalysis.missingMethods" :key="item.requireKey">
              <code>{{ item.requireKey }}</code>
            </li>
          </ul>
        </div>
        <div v-if="wizardAnalysis?.methodConflicts.length">
          <p class="font-medium">{{ _t('Methods already denied') }}</p>
          <p class="mt-1 text-foreground/70">
            {{ _t('Completing will not change these denies.') }}
          </p>
          <ul class="mt-1 list-disc ps-5">
            <li v-for="item in wizardAnalysis.methodConflicts" :key="item.requireKey">
              <code>{{ item.requireKey }}</code>
            </li>
          </ul>
        </div>
      </div>
      <ChoyDialogFooter class="mt-3">
        <button
          type="button"
          class="inline-flex items-center rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium hover:bg-muted"
          data-testid="role-authz-save-wizard-skip"
          @click="resolveWizard('save')"
        >
          {{ _t('Save without completing') }}
        </button>
        <button
          type="button"
          class="inline-flex items-center rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90"
          data-testid="role-authz-save-wizard-apply"
          @click="resolveWizard('apply')"
        >
          {{ _t('Complete and save') }}
        </button>
      </ChoyDialogFooter>
    </ChoyDialogContent>
  </ChoyDialog>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, defineComponent, h, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { CircleCheck, CircleOff } from 'lucide-vue-next';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Role from '@/auth/service/models/role';
import { roleActions, roleActivateAction, roleDeactivateAction } from './role_actions';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import {
  activeRowFields,
  activeRowOverrideFields,
  isActiveValue,
  mergeActiveFormFields,
  resolveActiveCurrentRow,
  shouldPreferBrowseReloadAfterActiveAction,
  type ActiveRowOverride,
} from './active_state_helpers';

import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import {
  ChoyAction,
  ChoyBadge,
  ChoyDialog,
  ChoyDialogContent,
  ChoyDialogFooter,
  ChoyDialogHeader,
  ChoyDialogTitle,
  ChoySection,
  ChoyFormSheetHeader,
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToManyField,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  ChoyVirtualField,
  useFormWorkflowAction,
} from '@/web';
import type { FormSubmitHandler } from '@/web/web/components/view/formViewTypes';
import type { ChoyViewMode as ViewMode } from '@/web';
import { createTranslate } from '@/web/web/i18n';
import { resolveRoleUiAccessBanner } from '@/auth/web/views/role_ui_access_banner';
import { registerFieldPath, unregisterFieldPath } from '@/web/web/query/utils/registry/field';
import RoleDataRulesField from './RoleDataRulesField.vue';
import RoleUiAccessField from './RoleUiAccessField.vue';
import RoleGrantUsersField from './RoleGrantUsersField.vue';
import { useFormTreeWorkspace } from './useFormTreeWorkspace';
import {
  analysisFromSaveAuthzResp,
  analysisNeedsWizard,
  groupMissingUiByType,
  roleSaveAuthzValues,
  type MissingUiResourceType,
  type RoleAuthzSaveAnalysis,
  type SaveRoleAuthzClientResp,
} from './role_authz_save_wizard';
import { formCreateSuccessPath } from '@/web/web/composables/useFormViewSubmit';

defineOptions({ name: 'RoleFormView', inheritAttrs: true });
const { _t } = createTranslate('auth', { scope: 'web/views/RoleFormView' });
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
const UserListView = loadPickerView(() => import('./UserListView.vue'));
const RoleListView = loadPickerView(() => import('./RoleListView.vue'));
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const systemRoleHelp = computed(() =>
  _t('Built-in system role; Code and Built-in cannot be changed.'),
);

const props = defineProps<{
  store?: ModelStore<Role>;
  recordId?: string;
  viewMode?: ViewMode;
}>();

const store = resolvePageStore(props.store, 'RoleFormView');
const { recordId, viewMode } = props;
const route = useRoute();
const router = useRouter();
const { canAction } = usePermission();

/**
 * Heavy tabs mount on first visit. Keep these collections on Browse/Save so
 * banners and later pane mounts still see the same Role payload.
 */
const HEAVY_TAB_COMPANION_PATHS = [
  'RecordRules.Id',
  'RecordRules.Kind',
  'RecordRules.Condition',
  'RecordRules.PermRead',
  'RecordRules.PermWrite',
  'RecordRules.PermCreate',
  'RecordRules.PermDelete',
  'RecordRules.MetaApplicationId',
  'RecordRules.MetaModelId',
  'FieldRules.Id',
  'FieldRules.MetaFieldId',
  'FieldRules.MetaFieldId.DisplayName',
  'FieldRules.Op',
  'FieldRules.Allow',
  'FieldRules.MetaApplicationId',
  'FieldRules.MetaModelId',
  'MethodAccesses.Id',
  'MethodAccesses.MetaServiceId',
  'MethodAccesses.MetaServiceId.DisplayName',
  'MethodAccesses.Allow',
  'MethodAccesses.MetaApplicationId',
  'MethodAccesses.MetaModelId',
  'AccessUiResourceIds',
  'UiResources.Id',
  'UiResources.Allow',
  'UiResources.MetaApplicationId',
  'UiResources.MetaUiResourceId',
  'IsBuiltIn',
] as const;
let registeredHeavyTabStoreId = '';
/** Drop companion Browse paths registered for deferred Role form tabs. */
function unregisterHeavyTabCompanions(storeId: string) {
  for (const path of HEAVY_TAB_COMPANION_PATHS) {
    unregisterFieldPath(storeId, path);
  }
}
/** Register deferred-tab companion paths on the current form store. */
function syncHeavyTabCompanionRegistration() {
  const nextStoreId = String((store as { storeId?: string } | undefined)?.storeId || '').trim();
  if (registeredHeavyTabStoreId === nextStoreId) return;
  if (registeredHeavyTabStoreId) {
    unregisterHeavyTabCompanions(registeredHeavyTabStoreId);
    registeredHeavyTabStoreId = '';
  }
  if (!nextStoreId) return;
  for (const path of HEAVY_TAB_COMPANION_PATHS) {
    registerFieldPath(nextStoreId, path, { companion: true });
  }
  registeredHeavyTabStoreId = nextStoreId;
}
syncHeavyTabCompanionRegistration();
watch(
  () => (store as { storeId?: string } | undefined)?.storeId,
  () => {
    syncHeavyTabCompanionRegistration();
  },
);
onBeforeUnmount(() => {
  if (registeredHeavyTabStoreId) {
    unregisterHeavyTabCompanions(registeredHeavyTabStoreId);
    registeredHeavyTabStoreId = '';
  }
});

/** Form draft from ChoyFormView; IsBuiltIn comes from the main Browse companion. */
const formDraft = ref<Record<string, unknown>>({});
const formControllerMode = ref<ViewMode | undefined>(undefined);

function onFormModeChange(payload: { mode: ViewMode }) {
  formControllerMode.value = payload.mode;
}

const existingRecordId = computed(() => {
  const id = String(props.recordId || route.params.id || '').trim();
  if (!id || id === 'new') return '';
  return id;
});

/** Keep Id/IsBuiltIn from the form draft; return Id for a template bind. */
function bindFormDraft(formData: unknown): string {
  const row = formData && typeof formData === 'object' ? (formData as Record<string, unknown>) : {};
  const next = {
    Id: row.Id,
    IsBuiltIn: row.IsBuiltIn,
  };
  const prev = formDraft.value;
  if (prev.Id !== next.Id || prev.IsBuiltIn !== next.IsBuiltIn) {
    formDraft.value = next;
  }
  return String(next.Id ?? '').trim();
}

const draftMatchesRecord = computed(() => {
  const id = existingRecordId.value;
  if (!id) return false;
  const draftId = String(formDraft.value.Id ?? '').trim();
  return !draftId || draftId === id;
});

/** Existing-record IsBuiltIn: pending until the main form draft carries a boolean. */
const systemLookup = computed<'pending' | 'ready'>(() => {
  if (!existingRecordId.value) return 'ready';
  if (!draftMatchesRecord.value) return 'pending';
  const flag = formDraft.value.IsBuiltIn;
  return flag === true || flag === false ? 'ready' : 'pending';
});

const loadedIsBuiltIn = computed(() => formDraft.value.IsBuiltIn === true && draftMatchesRecord.value);

const effectiveFormMode = computed<ViewMode>(
  () => formControllerMode.value ?? (viewMode as ViewMode | undefined) ?? 'display',
);

/** Lock Code + Delete while editing a stored built-in role (not create/copy drafts). */
const lockSystemRole = computed(() => {
  if (effectiveFormMode.value === 'create') return false;
  if (!existingRecordId.value) return false;
  if (systemLookup.value !== 'ready') return true;
  return loadedIsBuiltIn.value;
});


/**
 * Built-in chip next to Name; only after the form draft confirms a stored built-in role.
 * Pending lookup keeps the chip hidden (lock stays fail-closed separately).
 * Create/copy drafts exclude create so they do not inherit source IsBuiltIn chrome.
 */
const showBuiltInBadge = computed(
  () =>
    systemLookup.value === 'ready' &&
    loadedIsBuiltIn.value &&
    effectiveFormMode.value !== 'create',
);


function canRoleFormAction(actionId: string | undefined): boolean {
  if (!canAction(actionId)) return false;
  if (actionId === roleActions.delete && lockSystemRole.value) return false;
  return true;
}

/** Existing roles open on Users; create/copy drafts open on UI Permissions. */
const activeTab = ref(
  (viewMode as ViewMode | undefined) === 'create' || !existingRecordId.value
    ? 'ui_permissions'
    : 'users',
);
/** Keep the data-rules pane after the first visit so leaf selection survives tab switches. */
const dataRulesPaneMounted = ref(false);
/** Keep the UI-access pane after the first visit so menu selection survives tab switches. */
const uiAccessPaneMounted = ref(activeTab.value === 'ui_permissions');
/** Mount a heavy tab the first time it becomes active. */
function rememberHeavyTab(tab: string): void {
  if (tab === 'advanced') dataRulesPaneMounted.value = true;
  if (tab === 'ui_permissions') uiAccessPaneMounted.value = true;
}
const sheetEl = ref<HTMLElement | null>(null);
const TREE_WORKSPACE_TABS = new Set(['users', 'advanced', 'ui_permissions']);
const { workspaceActive, scheduleTreeWorkspaceHeight } = useFormTreeWorkspace({
  sheetEl,
  activeTab,
  workspaceTabs: TREE_WORKSPACE_TABS,
  layoutClassNames: [
    'role-grant-users-field__layout',
    'role-data-rules-field__layout',
    'role-ui-access-field__layout',
  ],
  hintTestIds: ['role-data-rules-deny-hint', 'role-ui-access-hint'],
  spacerTestId: 'role-tree-workspace-spacer',
});

watch(activeTab, (tab) => {
  rememberHeavyTab(String(tab || ''));
  scheduleTreeWorkspaceHeight();
});

/** Empty-tree / service-permission / UI-grant banner for the UI Permissions tab. */
function uiAccessBannerKind(formData: Record<string, unknown> | undefined) {
  // Wait for IsBuiltIn on the main form draft so built-ins never flash empty/bypass.
  if (existingRecordId.value && systemLookup.value === 'pending') return 'none';
  // Copy/create drafts are not stored built-ins even if the source draft still has IsBuiltIn.
  const isStoredSystem =
    loadedIsBuiltIn.value && effectiveFormMode.value !== 'create';
  return resolveRoleUiAccessBanner({
    accessUiResourceIds: formData?.AccessUiResourceIds,
    recordRules: formData?.RecordRules,
    fieldRules: formData?.FieldRules,
    methodAccesses: formData?.MethodAccesses,
    uiResources: formData?.UiResources,
    isSystem: isStoredSystem,
  });
}

function openDataRulesTab() {
  activeTab.value = 'advanced';
}

function openUiResourceGrants() {
  void router.push('/auth/ui-resource-grants');
}

const formViewRef = ref<{
  syncAfterExternalSave?: (id?: string, saved?: Record<string, unknown> | null) => Promise<void>;
  getFormData?: () => Record<string, unknown>;
  reloadDisplay?: () => Promise<void>;
  refresh?: () => Promise<void>;
  getViewMode?: () => string | null | undefined;
} | null>(null);
const rowOverride = ref<ActiveRowOverride | null>(null);
const { busy: activeBusy, run: runActiveWorkflow } = useFormWorkflowAction({
  formRef: formViewRef,
  reload: 'none',
});
const canActivateRole = computed(() => canAction(roleActivateAction));
const canDeactivateRole = computed(() => canAction(roleDeactivateAction));

function rowMatched(fields: Record<string, unknown>): boolean {
  return !!(String(fields.Id || '').trim() || String(fields.Code || '').trim() || String(fields.Name || '').trim());
}

function resolveRowFields(
  formData: Record<string, unknown> | undefined,
  slotRecordId: string | undefined,
): { id: string; fields: Record<string, unknown> } {
  const id = String(slotRecordId || recordId || '').trim();
  const overrideFields = activeRowOverrideFields(rowOverride.value, id);
  if (overrideFields) return { id, fields: overrideFields };
  const fromStore = resolveActiveCurrentRow({
    recordId: id,
    records: (store as any)?.state?.records,
    rows: (store as any)?.state?.result?.rows,
  });
  return {
    id,
    fields: mergeActiveFormFields({ recordId: id, fromStore, formData }),
  };
}

function badgeIsActive(formData: Record<string, unknown> | undefined): boolean {
  const id = String(formData?.Id || recordId || '').trim();
  if (!id) return isActiveValue(formData?.IsActive);
  const { fields } = resolveRowFields(formData, id);
  if (fields.IsActive === undefined) return isActiveValue(formData?.IsActive);
  return isActiveValue(fields.IsActive);
}

function showActivateFor(formData: Record<string, unknown> | undefined, slotRecordId: string | undefined): boolean {
  if (!canActivateRole.value) return false;
  const { id, fields } = resolveRowFields(formData, slotRecordId);
  return !!id && rowMatched(fields) && fields.IsActive === false;
}

function showDeactivateFor(formData: Record<string, unknown> | undefined, slotRecordId: string | undefined): boolean {
  if (!canDeactivateRole.value) return false;
  const { id, fields } = resolveRowFields(formData, slotRecordId);
  return !!id && rowMatched(fields) && fields.IsActive === true;
}

async function reloadRecordViaBrowse(id: string): Promise<void> {
  const rid = String(id || '').trim();
  if (!rid) return;
  if (typeof (store as any)?.Browse !== 'function') return;
  const browsed = await (store as any).Browse(rid, ['Id', 'Code', 'Name', 'IsActive']);
  const fields = activeRowFields(browsed);
  if (fields && (String(fields.Id || '').trim() || String(fields.Code || '').trim() || String(fields.Name || '').trim())) {
    rowOverride.value = { id: rid, fields: { ...fields } };
  } else if (!rowOverride.value || rowOverride.value.id === rid) {
    rowOverride.value = null;
  }
}

/** Prefer silent form reload so the sheet badge and overflow actions match the new active state. */
async function reloadRecord(id: string): Promise<void> {
  const form = formViewRef.value;
  if (shouldPreferBrowseReloadAfterActiveAction(form?.getViewMode?.())) {
    await reloadRecordViaBrowse(id);
    return;
  }
  try {
    if (form?.reloadDisplay) {
      await form.reloadDisplay();
      rowOverride.value = null;
      return;
    }
    if (form?.refresh) {
      await form.refresh();
      rowOverride.value = null;
      return;
    }
  } catch {
    // Fall through to Browse override so the header badge can still flip.
  }
  await reloadRecordViaBrowse(id);
}

async function onActivate(slotRecordId: string | undefined): Promise<void> {
  if (activeBusy.value) return;
  const id = String(slotRecordId || '').trim();
  if (!id) return;
  const activate = (store as any)?.Activate;
  if (typeof activate !== 'function') {
    try {
      ChoyMessage.error(_t('Activate failed'));
    } catch {
      // Toast host may be absent in FE unit tests.
    }
    return;
  }
  await runActiveWorkflow(async () => {
    await activate.call(store, { Ids: [id] });
    await reloadRecord(id);
  });
}

async function onDeactivate(slotRecordId: string | undefined): Promise<void> {
  if (activeBusy.value) return;
  const id = String(slotRecordId || '').trim();
  if (!id) return;
  const deactivate = (store as any)?.Deactivate;
  if (typeof deactivate !== 'function') {
    try {
      ChoyMessage.error(_t('Deactivate failed'));
    } catch {
      // Toast host may be absent in FE unit tests.
    }
    return;
  }
  await runActiveWorkflow(async () => {
    await deactivate.call(store, { Ids: [id] });
    await reloadRecord(id);
  });
}
const wizardOpen = ref(false);
const wizardAnalysis = ref<RoleAuthzSaveAnalysis | null>(null);
const missingUiGroups = computed(() => groupMissingUiByType(wizardAnalysis.value?.missingUi));
let wizardWait: ((choice: 'apply' | 'save' | 'cancel') => void) | null = null;

function missingUiGroupTitle(type: MissingUiResourceType): string {
  if (type === 'MENU') return _t('Missing menus');
  if (type === 'ROUTE') return _t('Missing routes');
  if (type === 'ACTION') return _t('Missing actions');
  return _t('Missing menus, routes, or actions');
}

function resolveWizard(choice: 'apply' | 'save' | 'cancel') {
  wizardOpen.value = false;
  const wait = wizardWait;
  wizardWait = null;
  wait?.(choice);
}

function onWizardOpenChange(open: boolean) {
  wizardOpen.value = open;
  if (!open && wizardWait) resolveWizard('cancel');
}

function askWizard(analysis: RoleAuthzSaveAnalysis): Promise<'apply' | 'save' | 'cancel'> {
  wizardAnalysis.value = analysis;
  wizardOpen.value = true;
  return new Promise((resolve) => {
    wizardWait = resolve;
  });
}

async function callSaveAuthz(
  draft: Record<string, unknown>,
  gapAction?: 'complete' | 'keep',
): Promise<SaveRoleAuthzClientResp> {
  const id = String(draft?.Id || recordId || route.params.id || '').trim();
  const payload: Record<string, unknown> = {
    Values: roleSaveAuthzValues(draft),
  };
  if (id && id !== 'new') payload.Id = id;
  if (gapAction) payload.GapAction = gapAction;
  return (await (store as any).SaveAuthz(payload)) as SaveRoleAuthzClientResp;
}

async function syncSavedRole(record: Record<string, unknown> | undefined, mode: 'create' | 'edit') {
  const id = String(record?.Id || '').trim();
  if (!id) return record || null;
  await formViewRef.value?.syncAfterExternalSave?.(id, record || null);
  if (mode === 'create') {
    const currentRoute = route;
    const newPath = formCreateSuccessPath(currentRoute.path, id, String(currentRoute.params.id || ''));
    if (newPath && newPath !== currentRoute.path) {
      await router.replace(newPath);
    }
  }
  return record || null;
}

/** Save-time wizard: backend SaveAuthz reports gaps; complete/keep are confirmed here. */
const onRoleSubmit: FormSubmitHandler<Role> = async (ctx) => {
  const draft = ctx.formData as Record<string, any>;
  let resp = await callSaveAuthz(draft);
  if (String(resp?.Status || '') === 'incomplete') {
    const analysis = analysisFromSaveAuthzResp(resp);
    if (analysisNeedsWizard(analysis)) {
      const choice = await askWizard(analysis);
      if (choice === 'cancel') return { handled: true, skipSuccessMessage: true };
      resp = await callSaveAuthz(draft, choice === 'apply' ? 'complete' : 'keep');
    }
  }
  if (String(resp?.Status || '') !== 'saved') {
    throw new Error('Role.SaveAuthz did not save the role');
  }
  const record = await syncSavedRole(resp.Role, ctx.mode);
  return { handled: true, record };
};

defineExpose({
  activeTab,
  openDataRulesTab,
  openUiResourceGrants,
  lockSystemRole,
  showBuiltInBadge,
  uiAccessBannerKind,
});
</script>

<style scoped>
.role-form-tabs--workspace.choy-tabs[data-variant='line'] :deep([data-slot='tabs-list'].choy-tabs__list--line) {
  position: sticky;
  top: 0;
  z-index: 3;
  background-color: var(--color-card);
}
</style>
