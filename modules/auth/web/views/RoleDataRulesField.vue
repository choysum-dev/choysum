<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div class="role-data-rules-field space-y-3" data-testid="role-data-rules-field">
    <div
      class="rounded-md border border-info/40 bg-info/10 px-3 py-2 text-sm"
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

    <ChoyTreeLayout
      class="role-data-rules-field__layout min-h-[28rem] rounded-md border border-border"
      storage-key="auth.Role.data-rules"
    >
      <template #nav>
        <ChoyTree
          mode="select"
          density="nav"
          node-key="__id"
          :data="catalog"
          :props="treeProps"
          :default-expand-all="true"
          :loading="catalogLoading"
          :empty-text="_t('No applications')"
          :aria-label="_t('Data rule catalog')"
          v-model:selected-key="selectedKey"
          @select="onSelect"
        />
      </template>

      <div class="role-data-rules-field__main flex h-full min-h-0 flex-col overflow-auto p-2">
        <p
          v-if="!activeLeaf"
          class="mb-2 text-sm leading-relaxed text-foreground/70"
          data-testid="role-data-rules-pick-kind"
        >
          {{ _t('Select a record, field, or method leaf to edit rules for that scope.') }}
        </p>
        <p v-else class="mb-2 text-sm leading-relaxed text-foreground/70">
          {{ leafHint }}
        </p>

        <div v-show="activeLeaf?.kind === 'record'">
          <ChoyOneToManyField
            :store="store"
            prop="RecordRules"
            hide-label
            :default-record="defaultRecordRule"
            :row-filter="recordRowFilter"
          >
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
        </div>

        <div v-show="activeLeaf?.kind === 'field'">
          <ChoyOneToManyField
            :store="store"
            prop="FieldRules"
            hide-label
            :default-record="defaultFieldRule"
            :row-filter="fieldRowFilter"
          >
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
        </div>

        <div v-show="activeLeaf?.kind === 'method'">
          <ChoyOneToManyField
            :store="store"
            prop="MethodAccesses"
            hide-label
            :default-record="defaultMethodAccess"
            :row-filter="methodRowFilter"
          >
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
        </div>
      </div>
    </ChoyTreeLayout>

    <ChoyCollapsible
      class="rounded-md border border-border px-3 py-1"
      :title="_t('UI Resource Details (manual bypass)')"
      :open="uiDetailsOpen"
      @update:open="(open: boolean) => (uiDetailsOpen = open)"
    >
      <p class="mb-2 text-sm leading-relaxed text-foreground/70">
        {{ _t('Secondary to the UI Resource Access tab. Prefer that tab for day-to-day grants.') }}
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
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Role from '@/auth/service/models/role';
import { createModelStore } from '@/web/web/stores/registry';
import {
  ChoyBooleanField,
  ChoyCollapsible,
  ChoyJsonField,
  ChoyManyToOneIdField,
  ChoyOneToManyField,
  ChoySelectionField,
  ChoyTree,
  ChoyTreeLayout,
} from '@/web';
import { createTranslate } from '@/web/web/i18n';
import {
  buildRoleDataRulesCatalog,
  defaultRoleDataRuleRecord,
  matchesRoleDataRuleRow,
  parseRoleDataRulesLeaf,
  type RoleDataRulesLeaf,
  type RoleDataRulesNode,
} from './role_data_rules_catalog';

defineOptions({ name: 'RoleDataRulesField' });

const { _t } = createTranslate('auth', { scope: 'web/views/RoleDataRulesField' });

const props = defineProps<{
  store: ModelStore<Role>;
}>();

const store = props.store;
const treeProps = { label: '__label', children: 'children', isLeaf: '__leafKnown' } as const;

const catalog = ref<RoleDataRulesNode[]>([]);
const catalogLoading = ref(false);
const selectedKey = ref<string | null>(null);
const selectedNode = ref<RoleDataRulesNode | null>(null);
const uiDetailsOpen = ref(false);

const activeLeaf = computed(() => parseRoleDataRulesLeaf(selectedNode.value));

const leafHint = computed(() => {
  const leaf = activeLeaf.value;
  if (!leaf) return '';
  if (leaf.kind === 'record') {
    return _t('Without a matching grant, records are invisible or not writable (deny by default).');
  }
  if (leaf.kind === 'field') {
    return _t('Field visibility under deny by default. Leave Application/Model/Field empty for wider (global) scopes.');
  }
  return _t('RPC allow/deny under deny by default. New rows default to allow; use deny as an explicit brake.');
});

function catalogLabels() {
  return {
    global: _t('Global'),
    unassigned: _t('Unassigned'),
    record: _t('Record Rules'),
    field: _t('Field Rules'),
    method: _t('Method Access'),
  };
}

async function loadCatalog(): Promise<void> {
  catalogLoading.value = true;
  try {
    const appStore = createModelStore('meta.MetaApplication');
    const modelStore = createModelStore('meta.MetaModel');
    const [apps, models] = await Promise.all([
      appStore.Search([], { fields: ['Id', 'Name'], limit: 5000 } as any),
      modelStore.Search([], { fields: ['Id', 'Name', 'Application', 'Abstract'], limit: 5000 } as any),
    ]);
    catalog.value = buildRoleDataRulesCatalog(
      Array.isArray(apps) ? apps : [],
      Array.isArray(models) ? models : [],
      catalogLabels(),
    );
  } catch (e) {
    console.warn('[RoleDataRulesField] catalog load failed', e);
    catalog.value = buildRoleDataRulesCatalog([], [], catalogLabels());
  } finally {
    catalogLoading.value = false;
  }
}

function onSelect(node: RoleDataRulesNode | null): void {
  selectedNode.value = node;
}

function makeRowFilter(kind: RoleDataRulesLeaf['kind']) {
  const leaf = activeLeaf.value;
  return (row: Record<string, any>) => {
    if (!leaf || leaf.kind !== kind) return false;
    return matchesRoleDataRuleRow(row, leaf);
  };
}

/** New function identity when the leaf changes so O2M tableRows recomputes. */
const recordRowFilter = computed(() => makeRowFilter('record'));
const fieldRowFilter = computed(() => makeRowFilter('field'));
const methodRowFilter = computed(() => makeRowFilter('method'));

function defaultRecordRule(): Record<string, any> {
  return defaultRoleDataRuleRecord(activeLeaf.value, { Kind: 'grant' });
}

function defaultFieldRule(): Record<string, any> {
  return defaultRoleDataRuleRecord(activeLeaf.value);
}

function defaultMethodAccess(): Record<string, any> {
  return defaultRoleDataRuleRecord(activeLeaf.value, { Mode: 'allow' });
}

onMounted(() => {
  void loadCatalog();
});
</script>
