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
          :empty-text="_t('No companies')"
          :aria-label="_t('Grant companies')"
          :default-expanded-keys="treeRootKeys"
          v-model:selected-key="selectedKey"
        >
          <template #default="{ data }">
            <span class="user-grant-access-field__node flex w-full min-w-0 items-center gap-1.5">
              <span class="min-w-0 flex-1 truncate">{{ data?.__label }}</span>
              <span
                v-if="data?.count"
                class="ml-auto inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-muted px-1 text-[10px] tabular-nums text-muted-foreground"
                data-testid="user-grant-access-count"
                data-tree-nav-trailing
              >{{ data.count }}</span>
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
          {{ _t('Global grants apply in every company this user can access.') }}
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
import { computed, defineAsyncComponent, defineComponent, h, inject, onMounted, ref } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import { ChoyTree, ChoyTreeLayout } from '@/web';
import { createModelStore } from '@/web/web/stores/registry';
import { useField } from '@/web/web/composables/useField';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type User from '@/auth/service/models/user/user';
import GrantRelationList, { type GrantRelationRow } from './GrantRelationList.vue';
import {
  GRANT_ALL_COMPANIES_KEY,
  buildGrantCompanyTree,
  grantCompanyTreeHasKey,
  grantCompanyTreeLabel,
  grantCompanyTreeWidthNodes,
  grantRefId,
  type GrantCompanyRow,
} from './grant_company_tree';

defineOptions({ name: 'UserGrantAccessField' });

const ALL_KEY = GRANT_ALL_COMPANIES_KEY;
const GRANT_COMPANION_PATHS = [
  'Grants.Id',
  'Grants.UserId',
  'Grants.RoleId',
  'Grants.GrantCompanyId',
  'Grants.GrantAllCompanies',
] as const;

const props = defineProps<{
  store: ModelStore<User>;
}>();

const { _t } = createTranslate('auth', { scope: 'web/views/UserGrantAccessField' });
const treeProps = { label: '__label', children: 'children' };
const treeRootKeys = [ALL_KEY];
const selectedKey = ref(ALL_KEY);
const busy = ref(false);
const errorText = ref('');
const roles = ref<Array<{ Id: string; Name?: string; Code?: string }>>([]);
const companies = ref<GrantCompanyRow[]>([]);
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

function roleById(roleId: string) {
  return roles.value.find((role) => role.Id === roleId);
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
    const role = roleById(roleId);
    return {
      id: roleId,
      values: { Name: role?.Name || roleId, Code: role?.Code || '' },
    };
  }),
);

function countForNode(nodeId: string): number {
  return grantsForNode(nodeId).length;
}

const treeNodes = computed(() =>
  buildGrantCompanyTree({
    allLabel: _t('All companies'),
    companies: companies.value,
    countFor: countForNode,
  }),
);

const treeWidthNodes = computed(() => grantCompanyTreeWidthNodes(treeNodes.value));
const selectedLabel = computed(() => grantCompanyTreeLabel(treeNodes.value, selectedKey.value));

function setGrants(next: Array<Record<string, any>>): void {
  grantsField.fieldRef().value = next;
}

async function reloadCatalog(): Promise<void> {
  try {
    const roleStore = createModelStore('auth.Role');
    const companyStore = createModelStore('base.Company');
    const roleRows = (await roleStore.Search(['IsActive', '=', true] as any, { fields: ['Id', 'Name', 'Code'], limit: 500 } as any)) as any[];
    roles.value = (roleRows || []).map((r) => ({ Id: String(r.Id), Name: r.Name, Code: r.Code }));
    companies.value = ((await companyStore.Search(['IsActive', '=', true] as any, {
      fields: ['Id', 'Name', 'DisplayName', 'ParentId'],
      limit: 500,
    } as any)) as GrantCompanyRow[]) || [];
    if (!grantCompanyTreeHasKey(treeNodes.value, selectedKey.value)) {
      selectedKey.value = ALL_KEY;
    }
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

onMounted(() => {
  void reloadCatalog();
});

defineExpose({
  selectedKey,
  treeNodes,
  visibleRows,
  addRoles,
  removeVisibleGrant,
  grants,
});
</script>
