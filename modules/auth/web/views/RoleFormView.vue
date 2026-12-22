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
    <template #default="{ formData }">
      <div ref="sheetEl" data-anchor="choy.form.sheet" class="min-h-full">
        <!-- Sheet chrome (outside ChoySection); action-bar title stays DisplayName. -->
        <div data-testid="role-form-identity">
          <ChoyFormSheetHeader>
            <template #title>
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
            <ChoyCol :span="3">
              <ChoyBooleanField :store="store" prop="IsActive" widget="switch" />
            </ChoyCol>
            <ChoyCol :span="8">
              <ChoyVarcharField :store="store" prop="Description" />
            </ChoyCol>
          </ChoyGrid>
        </ChoySection>

        <ChoySection>
          <ChoyTabs
            v-model="activeTab"
            :class="treeWorkspaceActive() ? 'role-form-tabs--workspace' : undefined"
          >
            <ChoyTab :label="_t('Users')" value="users">
              <ChoyManyToManyField
                :store="store"
                prop="Users"
                hide-label
                :search-list="UserListView"
                :search-view-title="_t('Select User')"
              >
                <ChoyVarcharField :store="store" prop="Users.Username" />
                <ChoyVarcharField :store="store" prop="Users.FullName" />
              </ChoyManyToManyField>
            </ChoyTab>
            <ChoyTab :label="_t('Inherited Roles')" value="inherited_roles">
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
            <ChoyFormAuditTab :store="store" data-testid="role-form-audit-tab" />
          </ChoyTabs>
          <div
            v-if="treeWorkspaceActive()"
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
import { computed, defineAsyncComponent, defineComponent, h, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Role from '@/auth/service/models/role';
import { roleActions } from './role_actions';

import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import {
  ChoyBooleanField,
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
} from '@/web';
import type { FormSubmitHandler } from '@/web/web/components/view/formViewTypes';
import type { ChoyViewMode as ViewMode } from '@/web';
import { createTranslate } from '@/web/web/i18n';
import { resolveRoleUiAccessBanner } from '@/auth/web/views/role_ui_access_banner';
import { registerFieldPath, unregisterFieldPath } from '@/web/web/query/utils/registry/field';
import RoleDataRulesField from './RoleDataRulesField.vue';
import RoleUiAccessField from './RoleUiAccessField.vue';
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
  try {
    treeWorkspaceObserver?.disconnect();
    treeWorkspaceObserver = null;
    unbindTreeWorkspaceScroll();
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', scheduleTreeWorkspaceHeight);
    }
  } finally {
    if (registeredHeavyTabStoreId) {
      unregisterHeavyTabCompanions(registeredHeavyTabStoreId);
      registeredHeavyTabStoreId = '';
    }
  }
});

/** Existing-record browse of IsSystem: pending until known (fail closed for system locks). */
const systemLookup = ref<'pending' | 'ready'>('pending');
const loadedIsSystem = ref(false);
const formControllerMode = ref<ViewMode | undefined>(undefined);
let browseSeq = 0;

function onFormModeChange(payload: { mode: ViewMode }) {
  formControllerMode.value = payload.mode;
}

const existingRecordId = computed(() => {
  const id = String(props.recordId || route.params.id || '').trim();
  if (!id || id === 'new') return '';
  return id;
});

async function refreshSystemFlag() {
  const id = existingRecordId.value;
  const seq = ++browseSeq;
  if (!id) {
    systemLookup.value = 'ready';
    loadedIsSystem.value = false;
    return;
  }
  systemLookup.value = 'pending';
  loadedIsSystem.value = false;
  try {
    const row = (await store.Browse(id, ['Id', 'IsSystem'])) as Partial<Role> | null;
    if (seq !== browseSeq) return;
    loadedIsSystem.value = row?.IsSystem === true;
    systemLookup.value = 'ready';
  } catch {
    if (seq !== browseSeq) return;
    systemLookup.value = 'pending';
    loadedIsSystem.value = false;
  }
}

watch(
  () => [props.recordId, route.params.id, props.viewMode] as const,
  () => {
    void refreshSystemFlag();
  },
  { immediate: true },
);

const effectiveFormMode = computed<ViewMode>(
  () => formControllerMode.value ?? (viewMode as ViewMode | undefined) ?? 'display',
);

/** Lock Code + Delete while editing a stored built-in role (not create/copy drafts). */
const lockSystemRole = computed(() => {
  if (effectiveFormMode.value === 'create') return false;
  if (!existingRecordId.value) return false;
  if (systemLookup.value !== 'ready') return true;
  return loadedIsSystem.value;
});

/**
 * Built-in chip next to Name; only after Browse confirms a stored built-in role.
 * Pending/failed lookup keeps the chip hidden (lock stays fail-closed separately).
 * Create/copy drafts exclude create so they do not inherit source IsSystem chrome.
 */
const showBuiltInBadge = computed(
  () =>
    systemLookup.value === 'ready' &&
    loadedIsSystem.value &&
    effectiveFormMode.value !== 'create',
);

function canRoleFormAction(actionId: string | undefined): boolean {
  if (!canAction(actionId)) return false;
  if (actionId === roleActions.delete && lockSystemRole.value) return false;
  return true;
}

const activeTab = ref('users');
/** Keep the data-rules pane after the first visit so leaf selection survives tab switches. */
const dataRulesPaneMounted = ref(false);
/** Keep the UI-access pane after the first visit so menu selection survives tab switches. */
const uiAccessPaneMounted = ref(false);
/** Mount a heavy tab the first time it becomes active. */
function rememberHeavyTab(tab: string): void {
  if (tab === 'advanced') dataRulesPaneMounted.value = true;
  if (tab === 'ui_permissions') uiAccessPaneMounted.value = true;
}
const sheetEl = ref<HTMLElement | null>(null);
const TREE_WORKSPACE_TABS = new Set(['advanced', 'ui_permissions']);
let treeWorkspaceObserver: ResizeObserver | null = null;
let treeWorkspaceScroller: HTMLElement | null = null;
let treeWorkspaceSyncing = false;
let clampTreeWorkspaceScroll: number | null = null;
let clampTreeWorkspaceScroller: HTMLElement | null = null;

/** True when Service Permissions or UI Permissions is the open notebook tab. */
function treeWorkspaceActive(): boolean {
  return TREE_WORKSPACE_TABS.has(activeTab.value);
}

/** Data-rules and UI-access tree layouts under the Role form sheet. */
function treeLayouts(): HTMLElement[] {
  const sheet = sheetEl.value;
  if (!sheet) return [];
  return [
    ...([...sheet.querySelectorAll('.role-data-rules-field__layout')] as HTMLElement[]),
    ...([...sheet.querySelectorAll('.role-ui-access-field__layout')] as HTMLElement[]),
  ];
}

/** Visible Role tree layout; force-mounted inactive panes stay display:none. */
function visibleTreeLayout(): HTMLElement | null {
  return treeLayouts().find((el) => el.getClientRects().length > 0) || null;
}

/** Clear pixel heights so Users / Inherited Roles keep content-sized form scroll. */
function clearTreeLayoutHeights(): void {
  for (const layout of treeLayouts()) {
    layout.style.height = '';
  }
}

/** Drop the extra scroll range used to park identity above the tree workspace. */
function clearTreeWorkspaceSpacer(): void {
  const spacer = sheetEl.value?.querySelector(
    '[data-testid="role-tree-workspace-spacer"]',
  ) as HTMLElement | null;
  if (spacer) spacer.style.height = '';
}

/**
 * Landing keeps identity visible and sizes the tree to leftover space.
 * Scrolling grows the tree and shrinks the spacer so tabs can stick and the
 * tree fills the remaining scrollport.
 */
function syncTreeWorkspaceHeight(): void {
  if (treeWorkspaceSyncing) return;
  treeWorkspaceSyncing = true;
  try {
    if (!treeWorkspaceActive()) {
      clearTreeLayoutHeights();
      clearTreeWorkspaceSpacer();
      return;
    }
    const sheet = sheetEl.value;
    const layout = visibleTreeLayout();
    const scroller = sheet?.closest('[data-slot="view-scroll"]') as HTMLElement | null;
    if (!sheet || !layout || !scroller) return;
    const bodyHost = layout.closest('[data-slot="view-body-host"]') as HTMLElement | null;
    const sheetHost = layout.closest('[data-anchor="choy.view.sheet"]') as HTMLElement | null;
    const padBottom = bodyHost ? Number.parseFloat(getComputedStyle(bodyHost).paddingBottom) || 0 : 0;
    const borderBottom = sheetHost
      ? Number.parseFloat(getComputedStyle(sheetHost).borderBottomWidth) || 0
      : 0;
    const hint = (
      [
        ...sheet.querySelectorAll(
          '[data-testid="role-data-rules-deny-hint"], [data-testid="role-ui-access-hint"]',
        ),
      ] as HTMLElement[]
    ).find((el) => el.getClientRects().length > 0);
    let hintReserve = 0;
    if (hint && hint.getClientRects().length > 0) {
      const hintStyle = getComputedStyle(hint);
      hintReserve =
        hint.getBoundingClientRect().height +
        (Number.parseFloat(hintStyle.marginTop) || 0) +
        (Number.parseFloat(hintStyle.marginBottom) || 0);
    }
    const inset = padBottom + borderBottom + hintReserve;
    const scrollerRect = scroller.getBoundingClientRect();
    const layoutOffset =
      layout.getBoundingClientRect().top - scrollerRect.top + scroller.scrollTop;
    const landingHeight = Math.floor(scroller.clientHeight - layoutOffset - inset);
    const tabsList = sheet.querySelector('[data-slot="tabs-list"]') as HTMLElement | null;
    const workspaceLead =
      tabsList && tabsList.getClientRects().length > 0 ? tabsList.offsetHeight : 0;
    const workspaceHeight = Math.floor(scroller.clientHeight - workspaceLead - inset);
    const scrollRange = Math.max(0, Math.floor(layoutOffset - workspaceLead));
    const grown = Math.min(scrollRange, Math.max(0, scroller.scrollTop));
    const next = Math.min(workspaceHeight, landingHeight + grown);
    const spacer = sheet.querySelector(
      '[data-testid="role-tree-workspace-spacer"]',
    ) as HTMLElement | null;
    let spacerHeight = Math.max(0, scrollRange - grown);
    if (spacer) spacer.style.height = `${spacerHeight}px`;
    if (next > 0 && Math.abs((Number.parseFloat(layout.style.height) || 0) - next) >= 1) {
      layout.style.height = `${next}px`;
    }
    if (spacer) {
      const overflow = scroller.scrollHeight - scroller.clientHeight;
      if (overflow > scrollRange + 1) {
        spacerHeight = Math.max(0, spacerHeight - (overflow - scrollRange));
        spacer.style.height = `${spacerHeight}px`;
      }
    }
    // Sticky tabs stop at scrollRange; extra sheet content after the tree
    // (audit) stays reachable by allowing scroll up to the remaining overflow.
    const maxScroll = Math.max(
      scrollRange,
      Math.max(0, scroller.scrollHeight - scroller.clientHeight),
    );
    clampTreeWorkspaceScroll = scroller.scrollTop > maxScroll ? maxScroll : null;
    clampTreeWorkspaceScroller = scroller;
  } finally {
    treeWorkspaceSyncing = false;
  }
  if (clampTreeWorkspaceScroll != null && clampTreeWorkspaceScroller) {
    const nextScroll = clampTreeWorkspaceScroll;
    const scroller = clampTreeWorkspaceScroller;
    clampTreeWorkspaceScroll = null;
    clampTreeWorkspaceScroller = null;
    scroller.scrollTop = nextScroll;
    syncTreeWorkspaceHeight();
  }
}

/** Measure after the notebook pane is visible. */
function scheduleTreeWorkspaceHeight(): void {
  void nextTick(() => {
    syncTreeWorkspaceHeight();
  });
}

function onTreeWorkspaceScroll(): void {
  syncTreeWorkspaceHeight();
}

function unbindTreeWorkspaceScroll(): void {
  treeWorkspaceScroller?.removeEventListener('scroll', onTreeWorkspaceScroll);
  treeWorkspaceScroller = null;
}

/** Observe sheet and form scroller size changes that move the remaining viewport. */
function bindTreeWorkspaceObserver(): void {
  treeWorkspaceObserver?.disconnect();
  treeWorkspaceObserver = null;
  unbindTreeWorkspaceScroll();
  const Observer = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  const sheet = sheetEl.value;
  const scroller = sheet?.closest('[data-slot="view-scroll"]') as HTMLElement | null;
  if (!Observer || !sheet) return;
  treeWorkspaceObserver = new Observer(() => {
    syncTreeWorkspaceHeight();
  });
  treeWorkspaceObserver.observe(sheet as unknown as Element);
  if (scroller) {
    treeWorkspaceObserver.observe(scroller as unknown as Element);
    scroller.addEventListener('scroll', onTreeWorkspaceScroll, { passive: true });
    treeWorkspaceScroller = scroller;
  }
}

onMounted(() => {
  bindTreeWorkspaceObserver();
  scheduleTreeWorkspaceHeight();
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', scheduleTreeWorkspaceHeight);
  }
});

watch(sheetEl, (el) => {
  if (!el) return;
  bindTreeWorkspaceObserver();
  scheduleTreeWorkspaceHeight();
});

watch(activeTab, (tab) => {
  rememberHeavyTab(String(tab || ''));
  const scroller = sheetEl.value?.closest('[data-slot="view-scroll"]') as HTMLElement | null;
  if (scroller) scroller.scrollTop = 0;
  scheduleTreeWorkspaceHeight();
});

/** Empty-tree / service-permission / UI-grant banner for the UI Permissions tab. */
function uiAccessBannerKind(formData: Record<string, unknown> | undefined) {
  // Wait for IsSystem browse on existing records so built-ins never flash empty/bypass.
  if (existingRecordId.value && systemLookup.value === 'pending') return 'none';
  // Copy/create drafts are not stored built-ins even if Browse still holds source IsSystem.
  const isStoredSystem =
    loadedIsSystem.value && effectiveFormMode.value !== 'create';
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
} | null>(null);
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
