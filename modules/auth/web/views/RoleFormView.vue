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
      <div data-anchor="choy.form.sheet" class="min-h-full">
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
              <div class="rfv-advanced mt-1 space-y-2">
                <ChoyCollapsible
                  class="rounded-md border border-border px-3 py-1"
                  :title="_t('Record Rules')"
                  :open="advancedPanels === 'record_rules'"
                  @update:open="(open: boolean) => onAdvancedOpen('record_rules', open)"
                >
                  <div
                    class="mb-2.5 rounded-md border border-info/40 bg-info/10 px-3 py-2 text-sm"
                    role="alert"
                  >
                    <p class="font-medium text-foreground">{{ _t('This form only edits rules for this role') }}</p>
                    <p class="mt-1 text-foreground/80">
                      {{
                        _t(
                          'OneToMany rows are always bound to the current role. All-users or cross-role Record/Field/Method/UI rules belong under Access Control → Access Rules, not here. Empty Application/Model means global scope (all models), which is not the same as all-users audience.'
                        )
                      }}
                    </p>
                  </div>
                  <p class="mb-2 text-sm leading-relaxed text-foreground/70">
                    {{
                      _t(
                        'Without a matching grant, records are invisible or not writable (deny by default).'
                      )
                    }}
                  </p>
                  <ChoyOneToManyField :store="store" prop="RecordRules" hide-label :default-record="defaultRecordRule">
                    <ChoySelectionField :store="store" prop="RecordRules.Kind" />
                    <ChoyManyToOneIdField
                      :store="store"
                      prop="RecordRules.MetaApplicationId"
                      :empty-display="_t('Global')"
                    />
                    <ChoyManyToOneIdField
                      :store="store"
                      prop="RecordRules.MetaModelId"
                      :empty-display="_t('Global')"
                    />
                    <ChoyJsonField :store="store" prop="RecordRules.Condition" :allow-array="true" />
                    <ChoyBooleanField :store="store" prop="RecordRules.PermRead" />
                    <ChoyBooleanField :store="store" prop="RecordRules.PermWrite" />
                    <ChoyBooleanField :store="store" prop="RecordRules.PermCreate" />
                    <ChoyBooleanField :store="store" prop="RecordRules.PermDelete" />
                  </ChoyOneToManyField>
                </ChoyCollapsible>

                <ChoyCollapsible
                  class="rounded-md border border-border px-3 py-1"
                  :title="_t('Field Rules')"
                  :open="advancedPanels === 'field_rules'"
                  @update:open="(open: boolean) => onAdvancedOpen('field_rules', open)"
                >
                  <p class="mb-2 text-sm leading-relaxed text-foreground/70">
                    {{
                      _t(
                        'Field visibility under deny by default. Leave Application/Model/Field empty for wider (global) scopes.'
                      )
                    }}
                  </p>
                  <ChoyOneToManyField :store="store" prop="FieldRules" hide-label>
                    <ChoyManyToOneIdField
                      :store="store"
                      prop="FieldRules.MetaApplicationId"
                      :empty-display="_t('Global')"
                    />
                    <ChoyManyToOneIdField
                      :store="store"
                      prop="FieldRules.MetaModelId"
                      :empty-display="_t('Global')"
                    />
                    <ChoyManyToOneIdField
                      :store="store"
                      prop="FieldRules.MetaFieldId"
                      :empty-display="_t('Global')"
                    />
                    <ChoySelectionField :store="store" prop="FieldRules.PermRead" />
                    <ChoySelectionField :store="store" prop="FieldRules.PermWrite" />
                  </ChoyOneToManyField>
                </ChoyCollapsible>

                <ChoyCollapsible
                  class="rounded-md border border-border px-3 py-1"
                  :title="_t('Method Access')"
                  :open="advancedPanels === 'method_accesses'"
                  @update:open="(open: boolean) => onAdvancedOpen('method_accesses', open)"
                >
                  <p class="mb-2 text-sm leading-relaxed text-foreground/70">
                    {{
                      _t(
                        'RPC allow/deny under deny by default. New rows default to allow; use deny as an explicit brake.'
                      )
                    }}
                  </p>
                  <ChoyOneToManyField :store="store" prop="MethodAccesses" hide-label :default-record="defaultMethodAccess">
                    <ChoyManyToOneIdField
                      :store="store"
                      prop="MethodAccesses.MetaApplicationId"
                      :empty-display="_t('Global')"
                    />
                    <ChoyManyToOneIdField
                      :store="store"
                      prop="MethodAccesses.MetaModelId"
                      :empty-display="_t('Global')"
                    />
                    <ChoyManyToOneIdField
                      :store="store"
                      prop="MethodAccesses.MetaServiceId"
                      :empty-display="_t('Global')"
                    />
                    <ChoySelectionField :store="store" prop="MethodAccesses.Mode" />
                  </ChoyOneToManyField>
                </ChoyCollapsible>

                <ChoyCollapsible
                  class="rounded-md border border-border px-3 py-1"
                  :title="_t('UI Resource Details (manual bypass)')"
                  :open="advancedPanels === 'ui_resources'"
                  @update:open="(open: boolean) => onAdvancedOpen('ui_resources', open)"
                >
                  <p class="mb-2 text-sm leading-relaxed text-foreground/70">
                    {{ _t('Secondary to the UI Resource Access tree above. Prefer the tree for day-to-day grants.') }}
                  </p>
                  <ChoyOneToManyField :store="store" prop="UiResources" hide-label>
                    <ChoySelectionField :store="store" prop="UiResources.Mode" />
                    <ChoyManyToOneIdField
                      :store="store"
                      prop="UiResources.MetaApplicationId"
                      :empty-display="_t('Global')"
                    />
                    <ChoyManyToOneIdField :store="store" prop="UiResources.MetaUiResourceId" />
                  </ChoyOneToManyField>
                </ChoyCollapsible>
              </div>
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
                      'This role has no UI tree grants, but record/field/method or UI Resource Detail rules are present and can still grant access. Open Data rules to review, or check menus here for day-to-day UI visibility.'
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
                    'Check menus and actions this role can open. Checking a resource also allows the related service calls listed under Requires. Use Data rules for record/field access, or UI Resource Details only as a manual override.'
                  )
                }}
              </p>
              <p class="mb-2 text-sm leading-relaxed text-foreground/70">
                {{ _t('Click a node label to inspect Requires → derived RPCs (checkbox still controls the grant).') }}
              </p>
              <ChoyManyToManyIdsTreeField
                :store="store"
                prop="AccessUiResourceIds"
                :label="_t('Accessible UI Resources')"
                :lazy="false"
                :max-depth="0"
                children-field="Childs"
                :root-condition="{
                  And: [
                    ['Type', '=', 'MENU'],
                    ['ParentId', 'is', null],
                  ],
                }"
                :fields="['Type', 'Requires']"
                :default-expand-all="false"
                :check-strictly="false"
              >
                <template #node="{ row, label }">
                  <button
                    type="button"
                    class="rfv-ui-resource-node inline-flex items-center gap-1.5 cursor-pointer rounded px-1 m-0 border-0 bg-transparent font-[inherit] text-inherit leading-[inherit] text-start"
                    :class="{ 'is-inspected bg-primary/10 text-primary': isInspectedUiResourceRow(inspectedUiResourceId, row) }"
                    @click.stop="inspectUiResource(row)"
                  >
                    <component
                      :is="resolveUiResourceTypeIcon(row?.Type)"
                      class="size-3.5 shrink-0 text-foreground/60"
                      aria-hidden="true"
                    />
                    <span class="rfv-ui-resource-node__label">{{ resolveUiResourceLabel(row, label) }}</span>
                  </button>
                </template>
              </ChoyManyToManyIdsTreeField>
              <div
                v-if="inspectedUiResource"
                class="rfv-ui-requires mt-3 rounded-md border border-border bg-background px-3 py-2.5"
              >
                <div class="rfv-ui-requires__title mb-1.5 text-[13px] font-semibold">
                  {{ _t('Requires → derived Method RPCs') }}
                  <span class="rfv-ui-requires__resource ms-2 font-medium text-foreground">{{
                    inspectedUiResourceLabel
                  }}</span>
                </div>
                <p class="mb-2 text-sm leading-relaxed text-foreground/70">
                  {{
                    _t(
                      'When this resource is granted, these service calls are allowed unless a Method Access deny blocks them. Record and field rules are not derived from the UI tree.'
                    )
                  }}
                </p>
                <ul
                  v-if="inspectedRequires.length > 0"
                  class="rfv-ui-requires__list m-0 list-disc ps-[18px] text-[13px] leading-relaxed"
                >
                  <li v-for="req in inspectedRequires" :key="req">
                    <code>{{ req }}</code>
                  </li>
                </ul>
                <p v-else class="rfv-ui-requires__empty m-0 text-[13px] text-foreground/70">
                  {{ _t('No Requires on this resource — granting it does not derive Method access.') }}
                </p>
              </div>
            </ChoyTab>
          </ChoyTabs>
        </ChoySection>
      </div>
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, defineComponent, h, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Role from '@/auth/service/models/role';
import { roleActions } from './role_actions';

import { CircleHelp, GitBranch, Menu, Settings } from 'lucide-vue-next';

import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import { useI18n } from 'vue-i18n';
import {
  ChoyBooleanField,
  ChoyCollapsible,
  ChoySection,
  ChoyFormSheetHeader,
  ChoyCol,
  ChoyFormView,
  ChoyGrid,
  ChoyJsonField,
  ChoyManyToManyField,
  ChoyOneToManyField,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  ChoyManyToOneIdField,
  ChoyManyToManyIdsTreeField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { createTranslate, translateTerm } from '@/web/web/i18n';
import type { TermReference } from '@/core/service/i18n';
import {
  selectInspectedUiResource,
  getInspectedUiResourceId,
  getInspectedUiResourceRequires,
  isInspectedUiResourceRow,
} from '@/auth/web/views/role_ui_requires_explain';
import { resolveRoleUiAccessBanner } from '@/auth/web/views/role_ui_access_banner';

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
const { canAction } = usePermission();
const composer = useI18n({ useScope: 'global' });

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

type UiResourceRow = {
  Title?: string;
  TitleText?: TermReference | null;
  Name?: string;
  Id?: string;
};

function resolveUiResourceLabel(row?: UiResourceRow, label?: string) {
  const fallback = String(label || row?.Title || row?.Name || row?.Id || '');
  return translateTerm(composer, row?.TitleText ?? undefined, fallback);
}

/**
 * Resolve the icon used for a UI resource node.
 */
function resolveUiResourceTypeIcon(type?: string) {
  switch (type) {
    case 'MENU':
      return Menu;
    case 'ROUTE':
      return GitBranch;
    case 'ACTION':
      return Settings;
    default:
      return CircleHelp;
  }
}

const inspectedUiResource = ref<Record<string, any> | null>(null);

const inspectedUiResourceId = computed(() => getInspectedUiResourceId(inspectedUiResource.value));

const inspectedUiResourceLabel = computed(() =>
  resolveUiResourceLabel(inspectedUiResource.value as UiResourceRow | undefined),
);

const inspectedRequires = computed(() => getInspectedUiResourceRequires(inspectedUiResource.value));

function inspectUiResource(row: any) {
  inspectedUiResource.value = selectInspectedUiResource(row);
}

/** New RecordRule rows default to grant (RoleId is always this role via O2M inverse). */
const defaultRecordRule: Record<string, any> = { Kind: 'grant' };

/** New MethodAccess rows default to allow (deny is an explicit brake). */
const defaultMethodAccess: Record<string, any> = { Mode: 'allow' };

const activeTab = ref('users');
const advancedPanels = ref('');

/** Empty-tree / data-rule bypass banner for the UI Resource Access tab. */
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

function onAdvancedOpen(name: string, open: boolean) {
  advancedPanels.value = open ? name : advancedPanels.value === name ? '' : advancedPanels.value;
}

function toggleAdvancedPanel(name: string) {
  advancedPanels.value = advancedPanels.value === name ? '' : name;
}

function openDataRulesTab() {
  activeTab.value = 'advanced';
  advancedPanels.value = '';
}

defineExpose({
  inspectUiResource,
  inspectedUiResource,
  inspectedUiResourceId,
  inspectedUiResourceLabel,
  inspectedRequires,
  activeTab,
  advancedPanels,
  openDataRulesTab,
  toggleAdvancedPanel,
  onAdvancedOpen,
  lockSystemRole,
  showBuiltInBadge,
  resolveUiResourceTypeIcon,
  resolveUiResourceLabel,
  uiAccessBannerKind,
});
</script>
