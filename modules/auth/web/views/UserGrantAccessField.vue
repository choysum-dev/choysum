<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div class="user-grant-access-field flex h-full min-h-0 flex-col" data-testid="user-grant-access-field">
    <ChoyTreeLayout
      class="user-grant-access-field__layout h-full min-h-0 overflow-hidden rounded-md border border-border"
      storage-key="auth.User.grant-access"
      auto-width-source="tree"
      :tree-width-nodes="treeWidthNodes"
    >
      <template #nav>
        <ChoyTree
          mode="select"
          density="nav"
          node-key="__id"
          :data="treeNodes"
          :props="treeProps"
          :loading="catalogLoading"
          :empty-text="_t('No companies')"
          :aria-label="_t('Grant companies')"
          :default-expanded-keys="treeRootKeys"
          lazy
          :load="loadTreeChildren"
          v-model:selected-key="selectedKey"
        >
          <template #default="{ data }">
            <span class="user-grant-access-field__node flex w-full min-w-0 items-center gap-1.5">
              <span class="min-w-0 flex-1 truncate">{{ data?.__label }}</span>
              <span
                v-if="countForNode(String(data?.__id || ''))"
                class="ml-auto inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-muted px-1 text-[10px] tabular-nums text-muted-foreground"
                data-testid="user-grant-access-count"
                data-tree-nav-trailing
              >{{ countForNode(String(data?.__id || '')) }}</span>
            </span>
          </template>
        </ChoyTree>
      </template>

      <div class="flex h-full min-h-0 flex-col gap-2 overflow-auto p-2">
        <div
          v-if="selectedLabel"
          class="text-sm font-medium text-foreground"
          data-testid="user-grant-access-scope"
        >{{ selectedLabel }}</div>
        <p v-if="selectedKey === ALL_KEY" class="text-sm text-foreground/70">
          {{ _t('Global grants apply this role in companies the user can already access. They do not add companies.') }}
        </p>
        <p v-if="errorText" class="text-sm text-destructive" data-testid="user-grant-access-error">{{ errorText }}</p>
        <GrantRelationList
          :rows="visibleRows"
          :columns="roleColumns"
          :editable="editable"
          :busy="busy"
          target-model="auth.Role"
          :search-list="RoleListView"
          :search-title="_t('Select Role')"
          @add="addRoles"
          @remove="removeVisibleGrant"
        />
      </div>
    </ChoyTreeLayout>
  </div>
</template>

<style scoped>
.user-grant-access-field :deep(.choy-tree__label) {
  display: flex;
  overflow: hidden;
  text-overflow: clip;
}
</style>

<script setup lang="ts">
import { computed, defineAsyncComponent, defineComponent, h, inject, onMounted, ref, watch } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import { ChoyTree, ChoyTreeLayout } from '@/web';
import { createModelStore } from '@/web/web/stores/registry';
import { useField } from '@/web/web/composables/useField';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type User from '@/auth/service/models/user/user';
import GrantRelationList, { type GrantRelationRow } from './GrantRelationList.vue';
import { GRANT_ALL_COMPANIES_KEY, grantRefId } from './grant_company_tree';
import { useGrantCompanyTree } from './useGrantCompanyTree';

defineOptions({ name: 'UserGrantAccessField' });

const ALL_KEY = GRANT_ALL_COMPANIES_KEY;
const GRANT_COMPANION_PATHS = [
  'Grants.Id',
  'Grants.UserId',
  'Grants.RoleId',
  'Grants.RoleId.Name',
  'Grants.RoleId.Code',
  'Grants.GrantCompanyId',
  'Grants.GrantAllCompanies',
] as const;

const props = defineProps<{
  store: ModelStore<User>;
}>();

const { _t } = createTranslate('auth', { scope: 'web/views/UserGrantAccessField' });
const treeProps = { label: '__label', children: 'children', isLeaf: '__leafKnown' };
const treeRootKeys = [ALL_KEY];
const selectedKey = ref(ALL_KEY);
const busy = ref(false);
const errorText = ref('');
const rolesById = ref<Record<string, { Name?: string; Code?: string }>>({});
const formRoot = inject<{
  draft?: Record<string, any>;
  mode?: string;
} | null>('form-root', null);
const grantsField = useField({ store: props.store, prop: 'Grants' });
const grantsArray = grantsField.asMutableArray<Record<string, any>>();
grantsField.registerFields([...GRANT_COMPANION_PATHS]);

const editable = computed(() => {
  const mode = String(formRoot?.mode || 'display');
  return mode === 'edit' || mode === 'create';
});
const userId = computed(() => String(formRoot?.draft?.Id || '').trim());
const grants = computed(() => grantsArray.getItems());

const pickerLoadError = defineComponent({
  name: 'PickerLoadError',
  setup() {
    return () => h('p', { role: 'alert' }, _t('Unable to load picker. Close and reopen to retry.'));
  },
});
const RoleListView = defineAsyncComponent({
  loader: () => import('./RoleListView.vue') as Promise<Record<string, unknown>>,
  errorComponent: pickerLoadError,
});

const roleColumns = computed(() => [
  { key: 'Name', label: _t('Name') },
  { key: 'Code', label: _t('Code') },
]);

function grantRoleId(row: { RoleId?: unknown }): string {
  return grantRefId(row.RoleId);
}

function isGlobalGrant(roleId: string): boolean {
  return grants.value.some((g) => grantRoleId(g) === roleId && g.GrantAllCompanies === true);
}

function companyGrant(roleId: string, companyId: string) {
  return grants.value.find(
    (g) => grantRoleId(g) === roleId && g.GrantAllCompanies !== true && grantRefId(g.GrantCompanyId) === companyId,
  );
}

function grantsForNode(nodeId: string) {
  return grants.value.filter((g) =>
    nodeId === ALL_KEY
      ? g.GrantAllCompanies === true
      : g.GrantAllCompanies !== true && grantRefId(g.GrantCompanyId) === nodeId,
  );
}

const visibleRows = computed<GrantRelationRow[]>(() =>
  grantsForNode(selectedKey.value).map((g) => {
    const roleId = grantRoleId(g);
    const role = rolesById.value[roleId];
    return {
      id: roleId,
      values: { Name: role?.Name || roleId, Code: role?.Code || '' },
    };
  }),
);

function countForNode(nodeId: string): number {
  return grantsForNode(nodeId).length;
}

const { catalog, catalogLoading, loadCatalog, loadTreeChildren, treeWidthNodes, selectedLabel } = useGrantCompanyTree({
  selectedKey,
  allLabel: () => _t('All companies'),
  countFor: countForNode,
  onError: (err) => {
    errorText.value = err instanceof Error ? err.message : String(err);
  },
});
const treeNodes = catalog;

function setGrants(next: Array<Record<string, any>>): void {
  grantsField.fieldRef().value = next;
}

/** Cache role titles from picker rows or a hydrate Search. */
function rememberRoles(rows: Array<{ Id?: unknown; Name?: unknown; Code?: unknown }>): void {
  const next = { ...rolesById.value };
  let changed = false;
  for (const row of rows) {
    const id = grantRefId(row?.Id);
    if (!id) continue;
    next[id] = {
      Name: row.Name == null ? next[id]?.Name : String(row.Name),
      Code: row.Code == null ? next[id]?.Code : String(row.Code),
    };
    changed = true;
  }
  if (changed) rolesById.value = next;
}

/** Prefer Name/Code already nested on grant RoleId companions. */
function rememberRolesFromGrants(): void {
  rememberRoles(
    grants.value.map((g) => {
      const role = g?.RoleId;
      if (role && typeof role === 'object') {
        return { Id: grantRefId(role), Name: (role as { Name?: unknown }).Name, Code: (role as { Code?: unknown }).Code };
      }
      return { Id: grantRoleId(g) };
    }),
  );
}

/** Fill Name/Code for roles shown on the selected company node. */
async function hydrateVisibleRoles(): Promise<void> {
  rememberRolesFromGrants();
  const ids = Array.from(new Set(grantsForNode(selectedKey.value).map((g) => grantRoleId(g)).filter(Boolean)));
  const missing = ids.filter((id) => !rolesById.value[id]?.Name);
  if (!missing.length) return;
  try {
    const roleStore = createModelStore('auth.Role');
    const rows = ((await roleStore.Search(['Id', 'in', missing] as any, {
      fields: ['Id', 'Name', 'Code'],
      limit: missing.length,
    } as any)) as any[]) || [];
    rememberRoles(rows);
  } catch (err) {
    errorText.value = err instanceof Error ? err.message : String(err);
  }
}

async function addRoles(records: Array<Record<string, unknown>>): Promise<void> {
  const ownerId = userId.value;
  if (!ownerId || !editable.value) return;
  const roleIds = records.map((row) => grantRefId(row?.Id)).filter(Boolean);
  if (!roleIds.length) return;
  errorText.value = '';
  rememberRoles(records as Array<{ Id?: unknown; Name?: unknown; Code?: unknown }>);
  const next = [...grants.value];
  for (const roleId of roleIds) {
    if (selectedKey.value === ALL_KEY) {
      if (next.some((g) => grantRoleId(g) === roleId && g.GrantAllCompanies === true)) continue;
      next.push({ UserId: { Id: ownerId }, RoleId: { Id: roleId }, GrantAllCompanies: true });
    } else {
      if (next.some((g) => grantRoleId(g) === roleId && g.GrantAllCompanies !== true && grantRefId(g.GrantCompanyId) === selectedKey.value)) {
        continue;
      }
      next.push({
        UserId: { Id: ownerId },
        RoleId: { Id: roleId },
        GrantAllCompanies: false,
        GrantCompanyId: selectedKey.value,
      });
    }
  }
  setGrants(next);
}

async function removeVisibleGrant(roleId: string): Promise<void> {
  if (!userId.value || !roleId || !editable.value) return;
  errorText.value = '';
  const existing =
    selectedKey.value === ALL_KEY
      ? grants.value.find((g) => grantRoleId(g) === roleId && g.GrantAllCompanies === true)
      : companyGrant(roleId, selectedKey.value);
  if (!existing) return;
  setGrants(grants.value.filter((row) => row !== existing));
}

watch(
  [selectedKey, grants],
  () => {
    void hydrateVisibleRoles();
  },
  { deep: true, immediate: true },
);

onMounted(() => {
  void loadCatalog();
});

defineExpose({
  selectedKey,
  treeNodes,
  visibleRows,
  addRoles,
  removeVisibleGrant,
  grants,
  loadTreeChildren,
  catalogLoading,
});
</script>
