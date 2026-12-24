<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div class="role-grant-users-field flex h-full min-h-0 flex-col" data-testid="role-grant-users-field">
    <ChoyTreeLayout
      class="role-grant-users-field__layout h-full min-h-0 overflow-hidden rounded-md border border-border"
      storage-key="auth.Role.grant-users"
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
            <span class="role-grant-users-field__node flex w-full min-w-0 items-center gap-1.5">
              <span class="min-w-0 flex-1 truncate">{{ data?.__label }}</span>
              <span
                v-if="data?.count"
                class="ml-auto inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-muted px-1 text-[10px] tabular-nums text-muted-foreground"
                data-testid="role-grant-users-count"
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
          data-testid="role-grant-users-scope"
        >{{ selectedLabel }}</div>
        <p v-if="selectedKey === GRANT_ALL_COMPANIES_KEY" class="text-sm text-foreground/70">
          {{ _t('Users with a global grant have this role in every company they can access.') }}
        </p>
        <p v-if="errorText" class="text-sm text-destructive" data-testid="role-grant-users-error">{{ errorText }}</p>
        <GrantRelationList
          :rows="visibleRows"
          :columns="userColumns"
          :editable="editable"
          :busy="busy"
          target-model="auth.User"
          :search-list="UserListView"
          :search-title="_t('Select User')"
          :exclude-ids="visibleUserIds"
          @add="addUsers"
          @remove="removeGrant"
        />
      </div>
    </ChoyTreeLayout>
  </div>
</template>

<style scoped>
.role-grant-users-field :deep(.choy-tree__label) {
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
import type Role from '@/auth/service/models/role';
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
import { grantDraftKey } from './grant_draft';

defineOptions({ name: 'RoleGrantUsersField' });

const GRANT_COMPANION_PATHS = [
  'UserGrants.Id',
  'UserGrants.UserId',
  'UserGrants.RoleId',
  'UserGrants.GrantCompanyId',
  'UserGrants.GrantAllCompanies',
] as const;

const props = defineProps<{
  store: ModelStore<Role>;
}>();

const { _t } = createTranslate('auth', { scope: 'web/views/RoleGrantUsersField' });
const treeProps = { label: '__label', children: 'children' };
const treeRootKeys = [GRANT_ALL_COMPANIES_KEY];
const selectedKey = ref(GRANT_ALL_COMPANIES_KEY);
const busy = ref(false);
const errorText = ref('');
const companies = ref<GrantCompanyRow[]>([]);
const usersById = ref<Record<string, { Username?: string; FullName?: string }>>({});
const formRoot = inject<{
  draft?: Record<string, any>;
  mode?: string;
} | null>('form-root', null);
const grantsField = useField({ store: props.store, prop: 'UserGrants' });
const grantsArray = grantsField.asMutableArray<Record<string, any>>();
grantsField.registerFields([...GRANT_COMPANION_PATHS]);

const editable = computed(() => {
  const mode = String(formRoot?.mode || 'display');
  return mode === 'edit' || mode === 'create';
});
const roleId = computed(() => String(formRoot?.draft?.Id || '').trim());
const grants = computed(() => grantsArray.getItems());

const pickerLoadError = defineComponent({
  name: 'PickerLoadError',
  setup() {
    return () => h('p', { role: 'alert' }, _t('Unable to load picker. Close and reopen to retry.'));
  },
});
const UserListView = defineAsyncComponent({
  loader: () => import('./UserListView.vue') as Promise<Record<string, unknown>>,
  errorComponent: pickerLoadError,
});

const userColumns = computed(() => [
  { key: 'Username', label: _t('Username') },
  { key: 'FullName', label: _t('Full Name') },
]);

function grantsForNode(nodeId: string) {
  return grants.value.filter((g) =>
    nodeId === GRANT_ALL_COMPANIES_KEY
      ? g.GrantAllCompanies === true
      : g.GrantAllCompanies !== true && grantRefId(g.GrantCompanyId) === nodeId,
  );
}

const treeNodes = computed(() =>
  buildGrantCompanyTree({
    allLabel: _t('All companies'),
    companies: companies.value,
    countFor: (nodeId) => grantsForNode(nodeId).length,
  }),
);
const treeWidthNodes = computed(() => grantCompanyTreeWidthNodes(treeNodes.value));
const selectedLabel = computed(() => grantCompanyTreeLabel(treeNodes.value, selectedKey.value));

const visibleRows = computed<GrantRelationRow[]>(() =>
  grantsForNode(selectedKey.value).map((g) => {
    const userId = grantRefId(g.UserId);
    const user = usersById.value[userId] || {};
    return {
      id: grantDraftKey({ ...g, RoleId: roleId.value }),
      values: {
        Username: user.Username || userId,
        FullName: user.FullName || '',
      },
    };
  }),
);
const visibleUserIds = computed(() =>
  grantsForNode(selectedKey.value).map((g) => grantRefId(g.UserId)).filter(Boolean),
);

function setGrants(next: Array<Record<string, any>>): void {
  grantsField.fieldRef().value = next;
}

async function reloadCatalog(): Promise<void> {
  try {
    const companyStore = createModelStore('base.Company');
    companies.value = ((await companyStore.Search(['IsActive', '=', true] as any, {
      fields: ['Id', 'Name', 'DisplayName', 'ParentId'],
      limit: 500,
    } as any)) as GrantCompanyRow[]) || [];
    if (!grantCompanyTreeHasKey(treeNodes.value, selectedKey.value)) {
      selectedKey.value = GRANT_ALL_COMPANIES_KEY;
    }
  } catch (err) {
    errorText.value = err instanceof Error ? err.message : String(err);
  }
}

async function hydrateUsers(): Promise<void> {
  const ids = Array.from(new Set(grants.value.map((g) => grantRefId(g.UserId)).filter(Boolean)));
  const missing = ids.filter((id) => !usersById.value[id]);
  if (!missing.length) return;
  try {
    const userStore = createModelStore('auth.User');
    const rows = ((await userStore.Search(['Id', 'in', missing] as any, {
      fields: ['Id', 'Username', 'FullName'],
      limit: 5000,
    } as any)) as any[]) || [];
    const next = { ...usersById.value };
    for (const row of rows) {
      next[String(row.Id)] = { Username: row.Username, FullName: row.FullName };
    }
    usersById.value = next;
  } catch (err) {
    errorText.value = err instanceof Error ? err.message : String(err);
  }
}

async function addUsers(records: Array<Record<string, unknown>>): Promise<void> {
  const ownerId = roleId.value;
  if (!ownerId || !editable.value) return;
  const existing = new Set(grantsForNode(selectedKey.value).map((g) => grantRefId(g.UserId)));
  const picked = records
    .map((row) => ({
      Id: grantRefId(row?.Id),
      Username: String(row?.Username || ''),
      FullName: String(row?.FullName || ''),
    }))
    .filter((row) => row.Id && !existing.has(row.Id));
  if (!picked.length) return;
  errorText.value = '';
  const nextUsers = { ...usersById.value };
  const next = [...grants.value];
  for (const user of picked) {
    nextUsers[user.Id] = { Username: user.Username, FullName: user.FullName };
    if (selectedKey.value === GRANT_ALL_COMPANIES_KEY) {
      next.push({ UserId: { Id: user.Id }, RoleId: { Id: ownerId }, GrantAllCompanies: true });
    } else {
      next.push({
        UserId: { Id: user.Id },
        RoleId: { Id: ownerId },
        GrantAllCompanies: false,
        GrantCompanyId: selectedKey.value,
      });
    }
  }
  usersById.value = nextUsers;
  setGrants(next);
}

async function removeGrant(grantId: string): Promise<void> {
  if (!grantId || !editable.value) return;
  errorText.value = '';
  setGrants(grants.value.filter((row) => grantDraftKey({ ...row, RoleId: roleId.value }) !== grantId));
}

watch(
  grants,
  () => {
    void hydrateUsers();
  },
  { deep: true, immediate: true },
);

onMounted(() => {
  void reloadCatalog();
});

defineExpose({
  selectedKey,
  treeNodes,
  addUsers,
  removeGrant,
  grants,
});
</script>
