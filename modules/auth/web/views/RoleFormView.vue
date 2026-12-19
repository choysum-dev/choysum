<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="DisplayName"
    :action-ids="{ create: roleActions.create, edit: roleActions.edit, copy: roleActions.copy, delete: roleActions.delete }"
    :can-action="canRoleFormAction"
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
          <ChoyTabs v-model="activeTab">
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
            <ChoyTab :label="_t('Included Roles')" value="included_roles">
              <ChoyManyToManyField
                :store="store"
                prop="IncludedRoles"
                hide-label
                :search-list="RoleListView"
                :search-view-title="_t('Select Role')"
              >
                <ChoyVarcharField :store="store" prop="IncludedRoles.Name" />
                <ChoyVarcharField :store="store" prop="IncludedRoles.Code" />
              </ChoyManyToManyField>
            </ChoyTab>
            <ChoyTab :label="_t('Data rules')" value="advanced">
              <p class="mb-3 text-sm leading-relaxed text-foreground/70">
                {{
                  _t(
                    'Configure record, field, and RPC grants under deny-by-default. The UI resource tree does not derive record or field rules; use this tab for data and method access.'
                  )
                }}
              </p>
              <RoleDataRulesField :store="store" />
            </ChoyTab>
            <ChoyTab :label="_t('UI Resource Access')" value="ui_permissions">
              <div
                v-if="uiAccessBannerKind(formData) === 'empty_system'"
                class="mb-3 rounded-md border border-info/40 bg-info/10 px-3 py-2 text-sm"
                role="status"
                data-testid="role-form-ui-access-system-banner"
              >
                <p class="font-medium text-foreground">
                  {{ _t('Built-in role: UI tree is optional') }}
                </p>
                <p class="mt-1 text-foreground/80">
                  {{
                    _t(
                      'This system role typically grants access through Data rules rather than menu checks. Review Data rules if needed, or check menus here for day-to-day UI visibility.'
                    )
                  }}
                </p>
                <button
                  type="button"
                  class="mt-2 inline-flex items-center rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted"
                  data-testid="role-form-ui-access-open-data-rules"
                  @click="openDataRulesTab"
                >
                  {{ _t('Open Data rules') }}
                </button>
              </div>
              <div
                v-else-if="uiAccessBannerKind(formData) === 'empty_with_bypass'"
                class="mb-3 rounded-md border border-info/40 bg-info/10 px-3 py-2 text-sm"
                role="status"
                data-testid="role-form-ui-access-bypass-banner"
              >
                <p class="font-medium text-foreground">
                  {{ _t('No menus checked; Data rules may still apply') }}
                </p>
                <p class="mt-1 text-foreground/80">
                  {{
                    _t(
                      'This role has no UI tree grants, but record, field, or method rules are present and can still grant access. Open Data rules to review, or check menus here for day-to-day UI visibility.'
                    )
                  }}
                </p>
                <button
                  type="button"
                  class="mt-2 inline-flex items-center rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted"
                  data-testid="role-form-ui-access-open-data-rules"
                  @click="openDataRulesTab"
                >
                  {{ _t('Open Data rules') }}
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
                      'This role has no UI tree grants, but UI resource grants are present and can still grant access. Open Access Rules → UI Resources to review, or check menus here for day-to-day UI visibility.'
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
                  {{ _t('No menus checked; Data rules or UI resource grants may still apply') }}
                </p>
                <p class="mt-1 text-foreground/80">
                  {{
                    _t(
                      'This role has no UI tree grants, but data rules or UI resource grants are present and can still grant access. Review those grants, or check menus here for day-to-day UI visibility.'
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
                    {{ _t('Open Data rules') }}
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
                  {{ _t('No menus checked in this tree') }}
                </p>
                <p class="mt-1 text-foreground/80">
                  {{
                    _t(
                      'Check menus and actions this role should see. Until something is checked, the UI tree does not grant menu or action visibility.'
                    )
                  }}
                </p>
              </div>
              <p v-else class="mb-3 text-sm leading-relaxed text-foreground/70">
                {{
                  _t(
                    'Select a menu, then grant that menu and its routes and actions. Granting a resource also allows the related service calls listed under Requires. Use Data rules for record/field access. Global, application, or deny UI grants belong under Access Rules → UI Resources.'
                  )
                }}
              </p>
              <p class="mb-2 text-sm leading-relaxed text-foreground/70">
                {{ _t('Click a grant row to inspect Requires → derived RPCs (the checkbox still controls the grant).') }}
              </p>
              <RoleUiAccessField :store="store" />
            </ChoyTab>
          </ChoyTabs>
        </ChoySection>
      </div>
    </template>
  </ChoyFormView>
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
  ChoySection,
  ChoyFormSheetHeader,
  ChoyCol,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToManyField,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { createTranslate } from '@/web/web/i18n';
import { resolveRoleUiAccessBanner } from '@/auth/web/views/role_ui_access_banner';
import { registerFieldPath, unregisterFieldPath } from '@/web/web/query/utils/registry/field';
import RoleDataRulesField from './RoleDataRulesField.vue';
import RoleUiAccessField from './RoleUiAccessField.vue';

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

/** Keep UiResources on Browse so empty-tree banners can see grants edited off this form. */
const UI_RESOURCES_COMPANION_PATHS = [
  'UiResources.Id',
  'UiResources.Mode',
  'UiResources.MetaApplicationId',
  'UiResources.MetaUiResourceId',
] as const;
let registeredUiResourcesStoreId = '';
/** Drop companion UiResources Browse paths registered for this form store. */
function unregisterUiResourcesCompanions(storeId: string) {
  for (const path of UI_RESOURCES_COMPANION_PATHS) {
    unregisterFieldPath(storeId, path);
  }
}
/** Register companion UiResources paths on the current form store. */
function syncUiResourcesRegistration() {
  const nextStoreId = String((store as { storeId?: string } | undefined)?.storeId || '').trim();
  if (registeredUiResourcesStoreId && registeredUiResourcesStoreId !== nextStoreId) {
    unregisterUiResourcesCompanions(registeredUiResourcesStoreId);
    registeredUiResourcesStoreId = '';
  }
  if (!nextStoreId) return;
  for (const path of UI_RESOURCES_COMPANION_PATHS) {
    registerFieldPath(nextStoreId, path, { companion: true });
  }
  registeredUiResourcesStoreId = nextStoreId;
}
syncUiResourcesRegistration();
watch(
  () => (store as { storeId?: string } | undefined)?.storeId,
  () => {
    syncUiResourcesRegistration();
  },
);
onBeforeUnmount(() => {
  treeWorkspaceObserver?.disconnect();
  treeWorkspaceObserver = null;
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', scheduleTreeWorkspaceHeight);
  }
  if (!registeredUiResourcesStoreId) return;
  unregisterUiResourcesCompanions(registeredUiResourcesStoreId);
  registeredUiResourcesStoreId = '';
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
const sheetEl = ref<HTMLElement | null>(null);
const TREE_WORKSPACE_TABS = new Set(['advanced', 'ui_permissions']);
let treeWorkspaceObserver: ResizeObserver | null = null;
let treeWorkspaceSyncing = false;

/** True when Data rules or UI Resource Access is the open notebook tab. */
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

/** Clear pixel heights so Users / Included Roles keep content-sized form scroll. */
function clearTreeLayoutHeights(): void {
  for (const layout of treeLayouts()) {
    layout.style.height = '';
  }
}

/** Size the open Role tree layout to the remaining form scrollport. */
function syncTreeWorkspaceHeight(): void {
  if (treeWorkspaceSyncing) return;
  treeWorkspaceSyncing = true;
  try {
    if (!treeWorkspaceActive()) {
      clearTreeLayoutHeights();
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
    const next = Math.floor(
      scroller.getBoundingClientRect().bottom -
        layout.getBoundingClientRect().top -
        padBottom -
        borderBottom,
    );
    if (next <= 0) return;
    if (Math.abs((Number.parseFloat(layout.style.height) || 0) - next) < 1) return;
    layout.style.height = `${next}px`;
  } finally {
    treeWorkspaceSyncing = false;
  }
}

/** Measure after the notebook pane is visible. */
function scheduleTreeWorkspaceHeight(): void {
  void nextTick(() => {
    syncTreeWorkspaceHeight();
  });
}

/** Observe sheet and form scroller size changes that move the remaining viewport. */
function bindTreeWorkspaceObserver(): void {
  treeWorkspaceObserver?.disconnect();
  treeWorkspaceObserver = null;
  const Observer = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  const sheet = sheetEl.value;
  const scroller = sheet?.closest('[data-slot="view-scroll"]') as HTMLElement | null;
  if (!Observer || !sheet) return;
  treeWorkspaceObserver = new Observer(() => {
    syncTreeWorkspaceHeight();
  });
  treeWorkspaceObserver.observe(sheet as unknown as Element);
  if (scroller) treeWorkspaceObserver.observe(scroller as unknown as Element);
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

watch(activeTab, () => {
  scheduleTreeWorkspaceHeight();
});

/** Empty-tree / data-rule / UI-grant banner for the UI Resource Access tab. */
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

defineExpose({
  activeTab,
  openDataRulesTab,
  openUiResourceGrants,
  lockSystemRole,
  showBuiltInBadge,
  uiAccessBannerKind,
});
</script>
